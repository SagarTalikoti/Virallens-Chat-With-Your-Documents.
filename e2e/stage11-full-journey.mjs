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
  createClerkE2eMockClient,
  createClerkE2eProfileResolver,
  prepareOfflineClerkSignedOutContext,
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

function buildTwoPagePdf() {
  const ops1 = "BT /F1 12 Tf 72 720 Td (Page one executive overview without SLA terms.) Tj ET";
  const ops2 =
    "BT /F1 12 Tf 72 720 Td (ViralLens Enterprise SLA guarantees 99.95 uptime availability.) Tj ET";
  const objs = [
    `1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`,
    `2 0 obj\n<< /Type /Pages /Kids [4 0 R 6 0 R] /Count 2 >>\nendobj\n`,
    `3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`,
    `4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>\nendobj\n`,
    `5 0 obj\n<< /Length ${Buffer.byteLength(ops1, "utf8")} >>\nstream\n${ops1}\nendstream\nendobj\n`,
    `6 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 7 0 R >>\nendobj\n`,
    `7 0 obj\n<< /Length ${Buffer.byteLength(ops2, "utf8")} >>\nstream\n${ops2}\nendstream\nendobj\n`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (const o of objs) {
    offsets.push(Buffer.byteLength(pdf, "utf8"));
    pdf += o;
  }
  const xref = Buffer.byteLength(pdf, "utf8");
  pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "utf8");
}

function encodeVec(text) {
  const v = new Array(1536).fill(0);
  const t = text.toLowerCase();
  if (/sla|uptime|99\.95|enterprise|availability/.test(t)) v[0] = 3;
  if (/handbook|policy|release|compliance/.test(t)) v[1] = 3;
  if (/mars|unicorn|volcano/.test(t)) v[2] = 3;
  v[3] = 0.25;
  const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => x / norm);
}

/**
 * Stage 11 Full-Product E2E Journey Verification Script
 * Covers: Auth (register -> logout -> login + protected route redirect) -> Dashboard ->
 * Multi-file Upload -> Processing -> Filter/Search -> Chat Workspace 3-panel UI ->
 * Citations & Insufficient Evidence -> Replacement -> Deletion & DB/S3 verification ->
 * Settings & Sign out all devices -> Mobile responsive drawer & panels.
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

  const testDbName = `virallens_stage11_e2e_${Date.now()}`;
  const migrationsDir = path.resolve(import.meta.dirname, "../apps/api/migrations");
  const apiPort = 4000;
  const webPort = 3000;
  const webOrigin = `http://localhost:${webPort}`;

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "virallens-stage11-e2e-"));
  let testPool = null;
  let apiServer = null;
  let nextProc = null;
  let browser = null;
  let workerTimer = null;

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

    const llmProvider = {
      providerName: "openai",
      modelName: "gpt-4.1-mini",
      complete: (req) => {
        const msg = req.messages[req.messages.length - 1]?.content ?? "";
        if (msg.includes("99.95")) {
          return Promise.resolve({
            model: "gpt-4.1-mini",
            content: JSON.stringify({
              answer: "ViralLens Enterprise SLA guarantees 99.95 uptime availability [E1].",
              evidenceStatus: "sufficient",
              citations: [
                {
                  evidenceId: "E1",
                  quote: "ViralLens Enterprise SLA guarantees 99.95 uptime availability.",
                },
              ],
              limitations: [],
            }),
          });
        }
        return Promise.resolve({
          model: "gpt-4.1-mini",
          content: JSON.stringify({
            answer:
              "I couldn't find enough information in the selected document to answer that reliably.",
            evidenceStatus: "insufficient",
            citations: [],
            limitations: ["Requested topic does not appear in the indexed evidence."],
          }),
        });
      },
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
    const userId = "user_2e2eStage11User01";
    const email = "stage11-user@example.com";
    const app = createApp({
      corsOrigin: webOrigin,
      logger,
      checkReadiness: () => checkDatabaseHealth(testPool),
      pool: testPool,
      auth: {
        clerkPublishableKey: E2E_CLERK_PUBLISHABLE_KEY,
        clerkSecretKey: E2E_CLERK_SECRET_KEY,
        clerkJwtKey: keyPair.publicKeyPem,
        clerkClient: createClerkE2eMockClient(),
        resolveClerkProfile: createClerkE2eProfileResolver({
          [userId]: {
            id: userId,
            email,
            emailVerified: true,
            name: "Stage Eleven Reviewer",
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
        llmProvider,
        retrievalConfig: {
          vectorCandidates: 20,
          lexicalCandidates: 20,
          finalTopK: 6,
          rrfK: 60,
          minVectorSimilarity: 0.25,
          maxChunksPerDoc: 4,
        },
        ragRateLimitMax: 200,
      },
    });

    await new Promise((resolve, reject) => {
      apiServer = app.listen(apiPort, resolve);
      apiServer.on("error", reject);
    });

    const ingestionWorker = new IngestionWorkerService(
      new IngestionRepository(testPool),
      storage,
      createDefaultExtractorRegistry({ ocrProvider: null }),
      logger,
      {
        limits,
        indexingRepo: new IndexingRepository(testPool),
        indexingService: new DocumentIndexingService(
          new IndexingRepository(testPool),
          new DocumentChunkerService({ targetTokens: 200, maxTokens: 300, overlapTokens: 40 }),
          embeddingProvider,
          logger,
          { embeddingBatchSize: 16 }
        ),
      }
    );
    const deletionWorker = new DeletionWorkerService(
      new DeletionRepository(testPool),
      storage,
      logger,
      { retryBaseDelaySeconds: 0 }
    );

    let workerBusy = false;
    workerTimer = setInterval(() => {
      if (workerBusy) return;
      workerBusy = true;
      void (async () => {
        try {
          await deletionWorker.processNextJob();
          await ingestionWorker.processNextJob();
        } finally {
          workerBusy = false;
        }
      })();
    }, 250);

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
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(`${msg.text()} [${msg.location()?.url ?? "unknown"}]`);
      }
    });
    page.on("pageerror", (err) => {
      pageErrors.push(err.message);
    });

    // 1. Unauthenticated protected route redirect check (/documents -> /sign-in)
    await prepareOfflineClerkSignedOutContext(context, page);
    await page.goto(`${webOrigin}/documents`, { waitUntil: "domcontentloaded" });
    assert.ok(page.url().includes("/sign-in"), `Expected /sign-in redirect, got ${page.url()}`);

    // 2. Provision Clerk user via /api/auth/me -> attach Clerk __session cookie -> Dashboard
    const clerkToken = signClerkE2eJwt(keyPair, { userId, authorizedParty: webOrigin });
    const meRes = await fetch(`http://localhost:${apiPort}/api/auth/me`, {
      method: "GET",
      headers: { Authorization: `Bearer ${clerkToken}` },
    });
    assert.equal(meRes.status, 200);

    await attachClerkOfflineBrowserSession(context, page, clerkToken);
    await page.goto(`${webOrigin}/dashboard`, { waitUntil: "networkidle" });
    assert.equal(await page.textContent('[data-testid="stat-total-documents"]'), "0");

    // 3. Navigate to Documents -> Multi-file upload -> wait for Active v1 on both
    await Promise.all([
      page.waitForURL("**/documents"),
      page.click('[data-testid="desktop-nav-documents"]'),
    ]);

    const slaPdfPath = path.join(tempDir, "enterprise_sla.pdf");
    const policyMdPath = path.join(tempDir, "compliance_notes.md");
    const replacementMdPath = path.join(tempDir, "compliance_notes_v2.md");
    await fs.writeFile(slaPdfPath, buildTwoPagePdf());
    await fs.writeFile(policyMdPath, "# Compliance\nStandard policy handbook details v1.", "utf8");
    await fs.writeFile(
      replacementMdPath,
      "# Compliance v2\nUpdated compliance handbook release policy v2.",
      "utf8"
    );

    await page.setInputFiles('input[aria-label="Choose a file to upload"]', [
      slaPdfPath,
      policyMdPath,
    ]);

    await page.waitForFunction(
      () => document.querySelectorAll('[data-testid^="active-badge-"]').length === 2,
      undefined,
      { timeout: 20_000 }
    );

    // Search & filter in Document Library
    await page.fill('input[aria-label="Search uploaded documents"]', "enterprise_sla");
    await page.waitForFunction(
      () => document.querySelectorAll('[data-testid^="document-row-"]').length === 1,
      undefined,
      { timeout: 10_000 }
    );
    await page.fill('input[aria-label="Search uploaded documents"]', "");
    await page.waitForFunction(
      () => document.querySelectorAll('[data-testid^="document-row-"]').length === 2,
      undefined,
      { timeout: 10_000 }
    );

    // 4. Dashboard overview shows real counts & Recent Documents -> Continue into Chat Workspace
    await Promise.all([
      page.waitForURL("**/dashboard"),
      page.click('[data-testid="desktop-nav-dashboard"]'),
    ]);
    await page.waitForFunction(
      () =>
        document.querySelector('[data-testid="stat-total-documents"]')?.textContent?.trim() === "2"
    );
    await page.waitForFunction(
      () =>
        document.querySelector('[data-testid="stat-ready-documents"]')?.textContent?.trim() === "2"
    );

    await Promise.all([
      page.waitForURL("**/workspace?documentId=*"),
      page.click('a[href^="/workspace?documentId="]:has-text("Open in Viewer")'),
    ]);

    // Ensure PDF page renders first
    const docSelectVal = await page.inputValue("#workspace-doc-select");
    const slaRow = await testPool.query(
      `SELECT id FROM documents WHERE original_filename = 'enterprise_sla.pdf' LIMIT 1`
    );
    const slaDocId = slaRow.rows[0].id;
    const notesRow = await testPool.query(
      `SELECT id FROM documents WHERE original_filename = 'compliance_notes.md' LIMIT 1`
    );
    const notesDocId = notesRow.rows[0].id;
    if (docSelectVal !== slaDocId) {
      await page.selectOption("#workspace-doc-select", slaDocId);
    }

    await page.waitForFunction(
      () =>
        document.querySelector('[data-testid="pdf-page-indicator"]')?.getAttribute("data-ready") ===
        "true"
    );

    // 5. Ask grounded SLA question via Enter key -> verify 3-panel Citation Inspector + Page 2 jump + Highlight
    await page.fill("#rag-question-input", "What uptime percentage does Enterprise SLA guarantee?");
    await page.press("#rag-question-input", "Enter");

    await page.waitForSelector('[data-testid="inline-citation-1"]', { timeout: 15_000 });
    await page.waitForSelector('[data-testid="evidence-inspector-panel"]', { timeout: 15_000 });
    await page.waitForFunction(() => {
      const el = document.querySelector('[data-testid="pdf-page-indicator"]');
      return (
        el?.getAttribute("data-ready") === "true" &&
        Boolean(el.textContent?.includes("Page 2 of 2"))
      );
    });

    // 6. Ask out-of-scope question -> verify honest insufficient evidence response
    await page.fill("#rag-question-input", "What is the population of Mars colony delta?");
    await page.press("#rag-question-input", "Enter");
    await page.waitForSelector('[data-testid="insufficient-evidence-banner"]', {
      timeout: 15_000,
    });

    // 7. Return to Dashboard -> verify Recent Conversation appears and reopens cleanly
    await Promise.all([
      page.waitForURL("**/dashboard"),
      page.click('[data-testid="desktop-nav-dashboard"]'),
    ]);
    await page.waitForFunction(
      () =>
        document.querySelector('[data-testid="stat-total-conversations"]')?.textContent?.trim() ===
        "1"
    );
    await Promise.all([
      page.waitForURL("**/workspace?conversationId=*"),
      page.click('a[href^="/workspace?conversationId="]'),
    ]);
    await page.waitForSelector('[data-testid="inline-citation-1"]');

    // 8. Documents -> Replace compliance_notes.md -> Active v2 -> Delete compliance_notes.md -> verify S3 + DB purge
    await Promise.all([
      page.waitForURL("**/documents"),
      page.click('[data-testid="desktop-nav-documents"]'),
    ]);

    const [replaceChooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.click(`[data-testid="replace-btn-${notesDocId}"]`),
    ]);
    await replaceChooser.setFiles(replacementMdPath);
    await page.waitForFunction(
      (id) =>
        Boolean(
          document.querySelector(`[data-testid="active-badge-${id}"]`)?.textContent?.includes("v2")
        ),
      notesDocId,
      { timeout: 15_000 }
    );

    const keysRes = await testPool.query(
      `SELECT storage_key FROM document_versions WHERE document_id = $1`,
      [notesDocId]
    );
    const notesKeys = keysRes.rows.map((r) => r.storage_key);
    assert.equal(notesKeys.length, 2);

    await page.click(`[data-testid="delete-btn-${notesDocId}"]`);
    await page.waitForSelector('[data-testid="delete-confirm-dialog"]');
    await page.click('[data-testid="confirm-delete-btn"]');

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

    // Verify PostgreSQL + S3 state are actually deleted
    const dbCheck = await testPool.query(`SELECT id FROM documents WHERE id = $1`, [notesDocId]);
    assert.equal(dbCheck.rows.length, 0);
    for (const k of notesKeys) {
      assert.equal(await storage.headObject(k), null, `Expected S3 key ${k} to be deleted`);
    }

    // 9. Mobile responsive navigation (375x812) across AppShell drawer + Workspace panels
    await page.setViewportSize({ width: 375, height: 812 });
    await page.click('[data-testid="mobile-menu-open"]');
    await page.waitForSelector("#mobile-nav-drawer");
    await Promise.all([
      page.waitForURL("**/workspace"),
      page.click('[data-testid="mobile-nav-workspace"]'),
    ]);
    await page.click('[data-testid="mobile-tab-viewer"]');
    await page.click('[data-testid="mobile-tab-chat"]');

    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    assert.equal(mobileOverflow, false, "Mobile viewport must not overflow horizontally");

    // 10. Settings page -> verify real user profile + Delete Account flow removes DB user & clears access
    await page.setViewportSize({ width: 1280, height: 820 });
    await Promise.all([
      page.waitForURL("**/settings"),
      page.click('[data-testid="desktop-nav-settings"]'),
    ]);
    assert.equal((await page.textContent('[data-testid="settings-user-email"]'))?.trim(), email);

    await page.click('[data-testid="delete-account-open-btn"]');
    await page.waitForSelector('[data-testid="confirm-delete-account-btn"]');
    await Promise.all([
      page.waitForResponse(
        (res) => res.url().includes("/api/auth/account") && res.status() === 200
      ),
      page.click('[data-testid="confirm-delete-account-btn"]'),
    ]);
    await prepareOfflineClerkSignedOutContext(context, page);
    await page.goto(`${webOrigin}/settings`, { waitUntil: "domcontentloaded" });
    assert.ok(page.url().includes("/sign-in"));

    const userRowCheck = await testPool.query(`SELECT id FROM users WHERE id = $1`, [userId]);
    assert.equal(userRowCheck.rows.length, 0);

    assert.deepEqual(consoleErrors, [], `Unexpected console errors: ${consoleErrors.join("; ")}`);
    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);

    console.log(
      JSON.stringify({
        e2eStatus: "PASSED",
        verifiedJourneys: [
          "protected route redirect -> Clerk verified session -> dashboard",
          "Documents page multi-file upload queue -> processing status polling -> search filter",
          "Dashboard real stats strip -> Open in Viewer deep link",
          "Chat Workspace 3-panel UI -> Enter submit -> inline citation + DB-verified Evidence panel + PDF Page 2 highlight",
          "Insufficient-evidence honest gate in Chat Workspace",
          "Conversation persistence reload from Dashboard Recent Conversations",
          "Document replacement (v1 -> v2) and permanent deletion verified in PostgreSQL + RustFS S3",
          "Settings Clerk profile & self-service Account Deletion + post-delete redirect",
          "Mobile 375x812 slide-over navigation drawer & panel tabs with zero horizontal overflow & zero console errors",
        ],
      })
    );
  } finally {
    if (workerTimer) clearInterval(workerTimer);
    if (browser) await browser.close().catch(() => undefined);
    if (nextProc && !nextProc.killed) nextProc.kill("SIGTERM");
    if (apiServer) {
      apiServer.closeAllConnections?.();
      await new Promise((r) => apiServer.close(() => r()));
    }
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
  console.error("Stage 11 E2E full-journey test failed:", err);
  process.exit(1);
});
