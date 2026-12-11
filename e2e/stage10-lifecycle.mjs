import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import {
  E2E_CLERK_PUBLISHABLE_KEY,
  E2E_CLERK_SECRET_KEY,
  attachClerkOfflineBrowserSession,
  createClerkE2eKeyPair,
  createClerkE2eProfileResolver,
  signClerkE2eJwt,
} from "./clerk-e2e-helpers.mjs";

async function waitForHttpReady(url, timeoutMs = 20_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok || res.status === 307 || res.status === 200) {
        return;
      }
    } catch {
      // retry until ready
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

/**
 * Stage 10 End-to-End Browser Lifecycle Verification Script
 * Drives headless Chromium against compiled Express API + background workers + Next.js + PostgreSQL + RustFS S3.
 */
async function main() {
  const [
    { createApp },
    { runMigrations },
    { checkDatabaseHealth, createDatabasePool },
    { createLogger },
    { S3StorageProvider },
    { DocumentChunkerService },
    { IndexingRepository },
    { DocumentIndexingService },
    { IngestionRepository },
    { IngestionWorkerService },
    { createDefaultExtractorRegistry },
    { DeletionRepository },
    { DeletionWorkerService },
  ] = await Promise.all([
    import("../apps/api/dist/app.js"),
    import("../apps/api/dist/db/migrator.js"),
    import("../apps/api/dist/lib/db.js"),
    import("../apps/api/dist/lib/logger.js"),
    import("../apps/api/dist/modules/storage/s3-storage.service.js"),
    import("../apps/api/dist/modules/chunking/chunker.service.js"),
    import("../apps/api/dist/modules/indexing/indexing.repo.js"),
    import("../apps/api/dist/modules/indexing/indexing.service.js"),
    import("../apps/api/dist/modules/ingestion/ingestion.repo.js"),
    import("../apps/api/dist/modules/ingestion/ingestion-worker.service.js"),
    import("../apps/api/dist/modules/ingestion/registry.js"),
    import("../apps/api/dist/modules/deletion/deletion.repo.js"),
    import("../apps/api/dist/modules/deletion/deletion-worker.service.js"),
  ]);

  const baseDbUrl =
    process.env.DATABASE_URL ??
    "postgresql://virallens:virallens_dev_password@localhost:5433/virallens";
  const parsedDb = new URL(baseDbUrl);
  parsedDb.pathname = "/postgres";
  const adminPool = createDatabasePool(parsedDb.toString(), 2);

  const testDbName = `virallens_stage10_e2e_${Date.now()}`;
  const migrationsDir = path.resolve(import.meta.dirname, "../apps/api/migrations");
  const apiPort = 4000;
  const webPort = 3000;
  const webOrigin = `http://localhost:${webPort}`;

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "virallens-stage10-e2e-"));
  let testPool = null;
  let apiServer = null;
  let nextProc = null;
  let browser = null;
  let workerTimer = null;

  function encodeVec() {
    const v = new Array(1536).fill(0);
    v[0] = 1;
    return v;
  }

  try {
    await adminPool.query(`CREATE DATABASE ${testDbName}`);
    const testDbUrl = new URL(baseDbUrl);
    testDbUrl.pathname = `/${testDbName}`;
    testPool = createDatabasePool(testDbUrl.toString(), 6);
    await runMigrations(testPool, migrationsDir);

    const storage = new S3StorageProvider({
      endpoint: process.env.STORAGE_ENDPOINT ?? "http://localhost:9000",
      region: process.env.STORAGE_REGION ?? "us-east-1",
      bucket: process.env.STORAGE_BUCKET ?? "virallens-private",
      accessKeyId: process.env.STORAGE_ACCESS_KEY_ID ?? "minioadmin",
      secretAccessKey: process.env.STORAGE_SECRET_ACCESS_KEY ?? "minioadmin_dev_password",
      forcePathStyle: process.env.STORAGE_FORCE_PATH_STYLE !== "false",
    });
    await storage.ensureBucketExists();

    const logger = createLogger("silent");
    const embeddingProvider = {
      providerName: "openai",
      modelName: "text-embedding-3-small",
      dimensions: 1536,
      embedTexts: (texts) => Promise.resolve(texts.map(encodeVec)),
    };

    const limits = {
      maxFileSizeBytes: 5 * 1024 * 1024,
      maxPdfPages: 50,
      maxSpreadsheetSheets: 20,
      maxPresentationSlides: 50,
      maxExtractedChars: 500_000,
      maxArchiveUncompressedBytes: 10 * 1024 * 1024,
      maxArchiveEntries: 500,
      maxCompressionRatio: 100,
    };

    const keyPair = createClerkE2eKeyPair();
    const userId = "user_2e2eStage10User01";
    const app = createApp({
      corsOrigin: webOrigin,
      logger,
      checkReadiness: () => checkDatabaseHealth(testPool),
      pool: testPool,
      auth: {
        clerkPublishableKey: E2E_CLERK_PUBLISHABLE_KEY,
        clerkSecretKey: E2E_CLERK_SECRET_KEY,
        clerkJwtKey: keyPair.publicKeyPem,
        resolveClerkProfile: createClerkE2eProfileResolver({
          [userId]: {
            id: userId,
            email: "lifecycle-e2e@example.com",
            emailVerified: true,
            name: "Lifecycle E2E User",
          },
        }),
      },
      documents: {
        storage,
        limits: {
          maxUploadBytes: 5 * 1024 * 1024,
          maxArchiveUncompressedBytes: 10 * 1024 * 1024,
          maxArchiveEntries: 500,
          maxCompressionRatio: 100,
        },
        signedUrlTtlSeconds: 120,
        uploadRateLimitMax: 200,
      },
      rag: {
        embeddingProvider,
        llmProvider: {
          providerName: "openai",
          modelName: "gpt-4.1-mini",
          generateAnswer: () =>
            Promise.resolve({
              answer: "Test stub answer.",
              insufficientEvidence: false,
              citedEvidenceIds: [],
              providerName: "openai",
              modelName: "gpt-4.1-mini",
            }),
        },
        ragRateLimitMax: 100,
      },
    });

    await new Promise((resolve, reject) => {
      apiServer = app.listen(apiPort, resolve);
      apiServer.on("error", reject);
    });

    // Live ingestion + deletion worker loop
    const ingestionRepo = new IngestionRepository(testPool);
    const indexingRepo = new IndexingRepository(testPool);
    const indexingService = new DocumentIndexingService(
      indexingRepo,
      new DocumentChunkerService({ targetTokens: 200, maxTokens: 300, overlapTokens: 40 }),
      embeddingProvider,
      logger,
      { embeddingBatchSize: 16 }
    );
    const ingestionWorker = new IngestionWorkerService(
      ingestionRepo,
      storage,
      createDefaultExtractorRegistry({ ocrProvider: null }),
      logger,
      { limits, indexingRepo, indexingService }
    );
    const deletionWorker = new DeletionWorkerService(
      new DeletionRepository(testPool),
      storage,
      logger,
      {
        retryBaseDelaySeconds: 0,
      }
    );

    let workerBusy = false;
    let pauseDeletion = false;
    workerTimer = setInterval(() => {
      if (workerBusy) return;
      workerBusy = true;
      void (async () => {
        try {
          if (!pauseDeletion) {
            await deletionWorker.processNextJob();
          }
          await ingestionWorker.processNextJob();
        } finally {
          workerBusy = false;
        }
      })();
    }, 250);

    // Provision Clerk user via API
    const clerkToken = signClerkE2eJwt(keyPair, { userId, authorizedParty: webOrigin });
    const meRes = await fetch(`http://localhost:${apiPort}/api/auth/me`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${clerkToken}`,
      },
    });
    assert.equal(meRes.status, 200);

    // Boot compiled Next.js server
    nextProc = spawn("node", ["node_modules/next/dist/bin/next", "start", "-p", String(webPort)], {
      cwd: path.resolve(import.meta.dirname, "../apps/web"),
      env: {
        ...process.env,
        PORT: String(webPort),
        API_INTERNAL_URL: `http://localhost:${apiPort}`,
        NEXT_PUBLIC_API_URL: `http://localhost:${apiPort}`,
        NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: E2E_CLERK_PUBLISHABLE_KEY,
        CLERK_SECRET_KEY: E2E_CLERK_SECRET_KEY,
        CLERK_JWT_KEY: keyPair.publicKeyPem,
        NEXT_PUBLIC_CLERK_SIGN_IN_URL: "/sign-in",
        NEXT_PUBLIC_CLERK_SIGN_UP_URL: "/sign-up",
      },
      stdio: "pipe",
    });

    await waitForHttpReady(`${webOrigin}/`, 25_000);

    const chromePath = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
    browser = await chromium.launch({
      executablePath: chromePath,
      headless: true,
    });

    const context = await browser.newContext({
      viewport: { width: 1280, height: 820 },
    });
    const page = await context.newPage();

    const consoleErrors = [];
    const pageErrors = [];
    const httpErrors = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(`${msg.text()} [${msg.location()?.url ?? "unknown"}]`);
      }
    });
    page.on("response", (res) => {
      if (res.status() >= 400) {
        httpErrors.push(`${res.status()} ${res.url()}`);
      }
    });
    page.on("pageerror", (err) => {
      pageErrors.push(err.message);
    });

    function makeEmptyPdf() {
      const objs = [
        `1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`,
        `2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n`,
        `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>\nendobj\n`,
      ];
      let pdf = "%PDF-1.4\n";
      const offsets = [0];
      for (const obj of objs) {
        offsets.push(Buffer.byteLength(pdf, "utf8"));
        pdf += obj;
      }
      const xrefOffset = Buffer.byteLength(pdf, "utf8");
      pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
      for (let i = 1; i < offsets.length; i++) {
        pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
      }
      pdf += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
      return Buffer.from(pdf, "utf8");
    }

    // Write test fixture files
    const v1File = path.join(tempDir, "handbook.txt");
    const badFile = path.join(tempDir, "scanned_unreadable.pdf");
    const v3File = path.join(tempDir, "handbook_v3.md");
    await fs.writeFile(v1File, "Initial active v1 policy: 15 days notice period.", "utf8");
    await fs.writeFile(badFile, makeEmptyPdf());
    await fs.writeFile(
      v3File,
      "# Updated Policy\nUpdated active policy: 30 days notice period.",
      "utf8"
    );

    // 1. Authenticated session -> Dashboard -> Documents
    await attachClerkOfflineBrowserSession(context, page, clerkToken);
    await page.goto(`${webOrigin}/dashboard`, { waitUntil: "networkidle" });
    await Promise.all([
      page.waitForURL("**/documents"),
      page.click('[data-testid="desktop-nav-documents"]'),
    ]);

    // 2. Upload v1 and wait for worker -> Active v1
    await page.setInputFiles('input[aria-label="Choose a file to upload"]', v1File);
    await page.waitForSelector('[data-testid^="active-badge-"]', { timeout: 15_000 });
    const rowEl = await page.waitForSelector('[data-testid^="document-row-"]');
    const rowTestId = await rowEl.getAttribute("data-testid");
    const docId = rowTestId.replace("document-row-", "");
    const activeV1Text = await page.textContent(`[data-testid="active-badge-${docId}"]`);
    assert.ok(activeV1Text?.includes("Active v1"), `Expected Active v1 badge, got ${activeV1Text}`);

    // 3. Replace with corrupted PDF -> passes upload, fails extraction in worker, preserves Active v1
    const [badChooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.click(`[data-testid="replace-btn-${docId}"]`),
    ]);
    await badChooser.setFiles(badFile);
    try {
      await page.waitForFunction(
        (id) => {
          const el = document.querySelector(`[data-testid="replacement-status-${id}"]`);
          return Boolean(
            el &&
            el.textContent?.includes("Replacement v2 failed") &&
            el.textContent?.includes("Active v1 preserved")
          );
        },
        docId,
        { timeout: 15_000 }
      );
    } catch (waitErr) {
      const bodyText = await page.evaluate(() => document.body.innerText).catch(() => "");
      const dbVers = await testPool
        .query(
          `SELECT version_number, processing_stage, extraction_status, is_active, error_message FROM document_versions WHERE document_id = $1 ORDER BY version_number`,
          [docId]
        )
        .catch(() => ({ rows: [] }));
      console.error("Step 3 debug:", {
        httpErrors,
        consoleErrors,
        dbVers: dbVers.rows,
        bodySnippet: bodyText.slice(0, 800),
      });
      throw waitErr;
    }
    const preservedV1 = await page.textContent(`[data-testid="active-badge-${docId}"]`);
    assert.ok(preservedV1?.includes("Active v1"));

    // 4. Replace with valid v3 -> switches atomically to Active v3
    const [goodChooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.click(`[data-testid="replace-btn-${docId}"]`),
    ]);
    await goodChooser.setFiles(v3File);
    await page.waitForFunction(
      (id) => {
        const el = document.querySelector(`[data-testid="active-badge-${id}"]`);
        return Boolean(el && el.textContent?.includes("Active v3"));
      },
      docId,
      { timeout: 15_000 }
    );

    // 5. Open Version History -> confirm all 3 versions shown accurately
    await page.click(`[data-testid="versions-btn-${docId}"]`);
    await page.waitForSelector(`[data-testid="version-history-${docId}"]`);
    const histText = await page.textContent(`[data-testid="version-history-${docId}"]`);
    assert.ok(histText?.includes("v3") && histText?.includes("Active"));
    assert.ok(histText?.includes("v2") && histText?.includes("Failed"));
    assert.ok(histText?.includes("v1") && histText?.includes("Superseded"));

    // 6. Pause deletion worker briefly so we observe queued state, confirm Delete modal, then let worker finish
    pauseDeletion = true;
    await page.click(`[data-testid="delete-btn-${docId}"]`);
    await page.waitForSelector('[data-testid="delete-confirm-dialog"]');
    await page.click('[data-testid="confirm-delete-btn"]');

    await page.waitForSelector('[data-testid="deletion-jobs-section"]');
    await page.waitForFunction(
      (id) => !document.querySelector(`[data-testid="document-row-${id}"]`),
      docId,
      { timeout: 10_000 }
    );

    pauseDeletion = false;
    await page.waitForFunction(
      () =>
        Boolean(
          document
            .querySelector('[data-testid="deletion-jobs-section"]')
            ?.textContent?.includes("Permanently deleted")
        ),
      undefined,
      { timeout: 15_000 }
    );

    // 7. Mobile viewport responsiveness check
    await page.setViewportSize({ width: 375, height: 812 });
    const hasHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    assert.equal(hasHorizontalOverflow, false, "Mobile viewport must not overflow horizontally");

    assert.deepEqual(consoleErrors, [], `Unexpected console errors: ${consoleErrors.join("; ")}`);
    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);

    console.log(
      JSON.stringify({
        e2eStatus: "PASSED",
        verifiedFlows: [
          "upload -> worker ingestion -> Active v1",
          "failed replacement -> Active v1 preserved with clear failure notice",
          "successful replacement -> atomic switch to Active v3",
          "expandable version history (v3 Active, v2 Failed, v1 Superseded)",
          "delete confirmation dialog -> immediate removal -> durable worker cleanup -> Permanently deleted",
          "mobile 375x812 zero horizontal overflow & zero console errors",
        ],
      })
    );
  } finally {
    if (workerTimer) clearInterval(workerTimer);
    if (browser) await browser.close().catch(() => undefined);
    if (nextProc && !nextProc.killed) nextProc.kill("SIGTERM");
    if (apiServer) await new Promise((r) => apiServer.close(() => r()));
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
    if (testPool) await testPool.end().catch(() => undefined);
    await adminPool
      .query(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
        [testDbName]
      )
      .catch(() => undefined);
    await adminPool.query(`DROP DATABASE IF EXISTS ${testDbName}`).catch(() => undefined);
    await adminPool.end().catch(() => undefined);
  }
}

main().catch((err) => {
  console.error("Stage 10 E2E browser test failed:", err);
  process.exit(1);
});
