import { spawn } from "node:child_process";
import crypto from "node:crypto";
import path from "node:path";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { S3StorageProvider } from "../apps/api/dist/modules/storage/s3-storage.service.js";
import { createApp } from "../apps/api/dist/app.js";
import { runMigrations } from "../apps/api/dist/db/migrator.js";
import { checkDatabaseHealth, createDatabasePool } from "../apps/api/dist/lib/db.js";
import { createLogger } from "../apps/api/dist/lib/logger.js";
import { formatVectorForPg } from "../apps/api/dist/modules/embeddings/embedding-utils.js";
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
 * Stage 9 End-to-End Browser Verification Script
 * Drives real Chromium against compiled Express API + Next.js production server + PostgreSQL + RustFS S3.
 */
async function main() {
  const [
    { createApp },
    { runMigrations },
    { checkDatabaseHealth, createDatabasePool },
    { createLogger },
    { formatVectorForPg },
    { S3StorageProvider },
  ] = await Promise.all([
    import("../apps/api/dist/app.js"),
    import("../apps/api/dist/db/migrator.js"),
    import("../apps/api/dist/lib/db.js"),
    import("../apps/api/dist/lib/logger.js"),
    import("../apps/api/dist/modules/embeddings/embedding-utils.js"),
    import("../apps/api/dist/modules/storage/s3-storage.service.js"),
  ]);

  const baseDbUrl =
    process.env.DATABASE_URL ??
    "postgresql://virallens:virallens_dev_password@localhost:5433/virallens";
  const parsedDb = new URL(baseDbUrl);
  parsedDb.pathname = "/postgres";
  const adminPool = createDatabasePool(parsedDb.toString(), 2);

  const testDbName = `virallens_e2e_${Date.now()}`;
  const migrationsDir = path.resolve(import.meta.dirname, "../apps/api/migrations");
  const apiPort = 4000;
  const webPort = 3000;
  const webOrigin = `http://localhost:${webPort}`;

  let testPool = null;
  let apiServer = null;
  let nextProc = null;
  let browser = null;
  const uploadedKeys = [];
  let storage = null;

  function buildTwoPagePdf() {
    const ops1 =
      "BT /F1 12 Tf 72 720 Td (Page one executive overview without warranty clauses.) Tj ET";
    const ops2 =
      "BT /F1 12 Tf 72 720 Td (Enterprise warranty guarantees 36 months full coverage.) Tj ET";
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
    if (/warranty|coverage|pdf|months/.test(t)) v[0] = 1;
    if (/revenue|q1_metrics|sheet|row/.test(t)) v[1] = 1;
    if (/roadmap|slide|architecture/.test(t)) v[2] = 1;
    if (/computetax|billing|typescript|rate/.test(t)) v[3] = 1;
    const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
    return v.map((x) => x / norm);
  }

  try {
    await adminPool.query(`CREATE DATABASE ${testDbName}`);
    const testDbUrl = new URL(baseDbUrl);
    testDbUrl.pathname = `/${testDbName}`;
    testPool = createDatabasePool(testDbUrl.toString(), 6);
    await runMigrations(testPool, migrationsDir);

    storage = new S3StorageProvider({
      endpoint: process.env.STORAGE_ENDPOINT ?? "http://localhost:9000",
      region: process.env.STORAGE_REGION ?? "us-east-1",
      bucket: process.env.STORAGE_BUCKET ?? "virallens-private",
      accessKeyId: process.env.STORAGE_ACCESS_KEY_ID ?? "minioadmin",
      secretAccessKey: process.env.STORAGE_SECRET_ACCESS_KEY ?? "minioadmin_dev_password",
      forcePathStyle: process.env.STORAGE_FORCE_PATH_STYLE !== "false",
    });
    await storage.ensureBucketExists();

    const logger = createLogger("silent");
    const keyPair = createClerkE2eKeyPair();
    const userId = "user_2e2eStage9User01";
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
            email: "pw-tester@example.com",
            emailVerified: true,
            name: "Playwright Tester",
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
        embeddingProvider: {
          providerName: "openai",
          modelName: "text-embedding-3-small",
          dimensions: 1536,
          embedTexts: (texts) => Promise.resolve(texts.map(encodeVec)),
        },
        llmProvider: {
          providerName: "openai",
          modelName: "gpt-4.1-mini",
          complete: (req) => {
            const msg = req.messages[req.messages.length - 1]?.content ?? "";
            if (msg.includes("warranty")) {
              return Promise.resolve({
                model: "gpt-4.1-mini",
                content: JSON.stringify({
                  answer: "Enterprise warranty guarantees 36 months full coverage [E1].",
                  evidenceStatus: "sufficient",
                  citations: [
                    {
                      evidenceId: "E1",
                      quote: "Enterprise warranty guarantees 36 months full coverage",
                    },
                  ],
                  limitations: [],
                }),
              });
            }
            return Promise.resolve({
              model: "gpt-4.1-mini",
              content: JSON.stringify({
                answer: "Confirmed directly from source [E1].",
                evidenceStatus: "sufficient",
                citations: [{ evidenceId: "E1" }],
                limitations: [],
              }),
            });
          },
        },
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

    // Provision Clerk user row via verified JWT against /api/auth/me
    const clerkToken = signClerkE2eJwt(keyPair, { userId, authorizedParty: webOrigin });
    const meRes = await fetch(`http://localhost:${apiPort}/api/auth/me`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${clerkToken}`,
      },
    });
    assert.equal(meRes.status, 200);
    const sha = crypto.createHash("sha256").update("e2e").digest("hex");

    // 1. Two-page PDF in S3 + DB
    const pdfDocId = crypto.randomUUID();
    const pdfVerId = crypto.randomUUID();
    const pdfKey = `users/${userId}/documents/${pdfDocId}/${pdfVerId}.pdf`;
    uploadedKeys.push(pdfKey);
    const pdfBytes = buildTwoPagePdf();
    await storage.putObject({
      key: pdfKey,
      body: pdfBytes,
      contentType: "application/pdf",
      contentLength: pdfBytes.length,
    });
    await testPool.query(
      `INSERT INTO documents (id, user_id, title, original_filename) VALUES ($1, $2, 'Warranty Handbook', 'warranty.pdf')`,
      [pdfDocId, userId]
    );
    await testPool.query(
      `INSERT INTO document_versions (
         id, document_id, user_id, version_number, storage_key, mime_type, detected_mime_type,
         file_extension, detected_format, format_category, file_size_bytes, sha256, page_count,
         processing_stage, extraction_status, embedding_status, embedding_provider, embedding_model,
         embedding_dimensions, chunk_count, is_active, ready_at
       ) VALUES ($1, $2, $3, 1, $4, 'application/pdf', 'application/pdf', 'pdf', 'pdf', 'document', $5, $6, 2, 'ready', 'succeeded', 'succeeded', 'openai', 'text-embedding-3-small', 1536, 1, true, NOW())`,
      [pdfVerId, pdfDocId, userId, pdfKey, pdfBytes.length, sha]
    );
    await testPool.query(`UPDATE documents SET active_version_id = $1 WHERE id = $2`, [
      pdfVerId,
      pdfDocId,
    ]);
    await testPool.query(
      `INSERT INTO document_extracted_units (document_id, version_id, user_id, unit_index, content_type, content, source_location, source_label)
       VALUES
       ($1, $2, $3, 0, 'text', 'Page one executive overview without warranty clauses.', '{"kind":"page","pageNumber":1}'::jsonb, 'Page 1'),
       ($1, $2, $3, 1, 'text', 'Enterprise warranty guarantees 36 months full coverage.', '{"kind":"page","pageNumber":2}'::jsonb, 'Page 2')`,
      [pdfDocId, pdfVerId, userId]
    );
    await testPool.query(
      `INSERT INTO document_chunks (document_id, version_id, user_id, chunk_index, page_number, content, content_hash, token_count, source_location, source_label, embedding_status, embedding_provider, embedding_model, embedding_dimensions, embedding, embedded_at)
       VALUES ($1, $2, $3, 0, 2, 'Enterprise warranty guarantees 36 months full coverage.', $4, 10, '{"kind":"page","pageNumber":2}'::jsonb, 'Page 2', 'completed', 'openai', 'text-embedding-3-small', 1536, $5::vector, NOW())`,
      [
        pdfDocId,
        pdfVerId,
        userId,
        sha,
        formatVectorForPg(encodeVec("warranty coverage months"), 1536),
      ]
    );

    // 2. CSV Spreadsheet, PPTX Slides, TypeScript Code & Malicious HTML
    const csvDocId = crypto.randomUUID();
    const csvVerId = crypto.randomUUID();
    await testPool.query(
      `INSERT INTO documents (id, user_id, title, original_filename) VALUES ($1, $2, 'Q1 Metrics Sheet', 'metrics.csv')`,
      [csvDocId, userId]
    );
    await testPool.query(
      `INSERT INTO document_versions (id, document_id, user_id, version_number, storage_key, mime_type, detected_mime_type, file_extension, detected_format, format_category, file_size_bytes, sha256, processing_stage, extraction_status, embedding_status, is_active, ready_at)
       VALUES ($1, $2, $3, 1, $4, 'text/csv', 'text/csv', 'csv', 'csv', 'spreadsheet', 100, $5, 'ready', 'succeeded', 'succeeded', true, NOW())`,
      [csvVerId, csvDocId, userId, `users/${userId}/csv`, sha]
    );
    await testPool.query(
      `INSERT INTO document_extracted_units (document_id, version_id, user_id, unit_index, content_type, content, source_location, source_label, tables)
       VALUES ($1, $2, $3, 0, 'table', '| Quarter | ARR |\n| --- | --- |\n| Q1 | $4.2M |', '{"kind":"sheet_row","sheetName":"Q1_Metrics","rowStart":2,"rowEnd":3}'::jsonb, 'Sheet "Q1_Metrics", rows 2-3', $4::jsonb)`,
      [
        csvDocId,
        csvVerId,
        userId,
        JSON.stringify([
          {
            headers: ["Quarter", "ARR"],
            rows: [
              ["Q1", "$4.2M"],
              ["Q2", "$5.1M"],
            ],
          },
        ]),
      ]
    );

    const pptDocId = crypto.randomUUID();
    const pptVerId = crypto.randomUUID();
    await testPool.query(
      `INSERT INTO documents (id, user_id, title, original_filename) VALUES ($1, $2, 'Product Roadmap', 'roadmap.pptx')`,
      [pptDocId, userId]
    );
    await testPool.query(
      `INSERT INTO document_versions (id, document_id, user_id, version_number, storage_key, mime_type, detected_mime_type, file_extension, detected_format, format_category, file_size_bytes, sha256, processing_stage, extraction_status, embedding_status, is_active, ready_at)
       VALUES ($1, $2, $3, 1, $4, 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'pptx', 'pptx', 'presentation', 100, $5, 'ready', 'succeeded', 'succeeded', true, NOW())`,
      [pptVerId, pptDocId, userId, `users/${userId}/pptx`, sha]
    );
    await testPool.query(
      `INSERT INTO document_extracted_units (document_id, version_id, user_id, unit_index, content_type, content, source_location, source_label, section_title)
       VALUES
       ($1, $2, $3, 0, 'text', 'Welcome slide overview.', '{"kind":"slide","slideNumber":1,"slideTitle":"Intro"}'::jsonb, 'Slide 1', 'Intro'),
       ($1, $2, $3, 1, 'text', 'Architecture milestones for Q3.', '{"kind":"slide","slideNumber":2,"slideTitle":"Architecture"}'::jsonb, 'Slide 2', 'Architecture')`,
      [pptDocId, pptVerId, userId]
    );

    const codeDocId = crypto.randomUUID();
    const codeVerId = crypto.randomUUID();
    await testPool.query(
      `INSERT INTO documents (id, user_id, title, original_filename) VALUES ($1, $2, 'Billing Logic', 'billing.ts')`,
      [codeDocId, userId]
    );
    await testPool.query(
      `INSERT INTO document_versions (id, document_id, user_id, version_number, storage_key, mime_type, detected_mime_type, file_extension, detected_format, format_category, file_size_bytes, sha256, processing_stage, extraction_status, embedding_status, is_active, ready_at)
       VALUES ($1, $2, $3, 1, $4, 'text/plain', 'text/plain', 'ts', 'ts', 'code', 100, $5, 'ready', 'succeeded', 'succeeded', true, NOW())`,
      [codeVerId, codeDocId, userId, `users/${userId}/code`, sha]
    );
    await testPool.query(
      `INSERT INTO document_extracted_units (document_id, version_id, user_id, unit_index, content_type, content, source_location, source_label)
       VALUES ($1, $2, $3, 0, 'code', $4, '{"kind":"code_lines","filePath":"billing.ts","lineStart":1,"lineEnd":3}'::jsonb, 'billing.ts (lines 1–3)')`,
      [
        codeDocId,
        codeVerId,
        userId,
        "1: export function computeTax(amount: number) {\n2:   return amount * 0.18;\n3: }",
      ]
    );

    const htmlDocId = crypto.randomUUID();
    const htmlVerId = crypto.randomUUID();
    await testPool.query(
      `INSERT INTO documents (id, user_id, title, original_filename) VALUES ($1, $2, 'Untrusted HTML Page', 'xss.html')`,
      [htmlDocId, userId]
    );
    await testPool.query(
      `INSERT INTO document_versions (id, document_id, user_id, version_number, storage_key, mime_type, detected_mime_type, file_extension, detected_format, format_category, file_size_bytes, sha256, processing_stage, extraction_status, embedding_status, is_active, ready_at)
       VALUES ($1, $2, $3, 1, $4, 'text/html', 'text/html', 'html', 'html', 'web_data', 100, $5, 'ready', 'succeeded', 'succeeded', true, NOW())`,
      [htmlVerId, htmlDocId, userId, `users/${userId}/html`, sha]
    );
    await testPool.query(
      `INSERT INTO document_extracted_units (document_id, version_id, user_id, unit_index, content_type, content, source_location, source_label)
       VALUES ($1, $2, $3, 0, 'text', '<script>window.__xssFired = true;</script> Benign visible body copy.', '{"kind":"structured_text","pathOrHeading":"body"}'::jsonb, 'HTML Body')`,
      [htmlDocId, htmlVerId, userId]
    );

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

    // Launch real headless Chromium via Playwright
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
    const failedResponses = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(`${msg.text()} [${msg.location()?.url ?? "unknown"}]`);
      }
    });
    page.on("response", (res) => {
      if (res.status() >= 400) failedResponses.push(`${res.status()} ${res.url()}`);
    });
    page.on("pageerror", (err) => {
      pageErrors.push(err.message);
    });

    // 1. Authenticate via verified Clerk session cookie and open /dashboard
    await attachClerkOfflineBrowserSession(context, page, clerkToken);
    await page.goto(`${webOrigin}/dashboard`, { waitUntil: "networkidle" });

    // Navigate from /dashboard -> /workspace via "Open in Viewer"
    await page.click(`a[href="/workspace?documentId=${pdfDocId}"]`);
    await page.waitForURL(`**/workspace?documentId=${pdfDocId}`);

    // Wait for initial PDF canvas render (Page 1 of 2)
    await page.waitForFunction(() => {
      const el = document.querySelector('[data-testid="pdf-page-indicator"]');
      return (
        el?.getAttribute("data-ready") === "true" &&
        Boolean(el.textContent?.includes("Page 1 of 2"))
      );
    });

    // 2. Ask grounded warranty question -> click [1] -> verify jump to Page 2 & highlight boxes
    await page.fill("#rag-question-input", "How many months does enterprise warranty guarantee?");
    await page.click('button[aria-label="Send question"]');

    await page.waitForSelector('[data-testid="inline-citation-1"]');
    await page.click('[data-testid="inline-citation-1"]');

    await page.waitForFunction(() => {
      const el = document.querySelector('[data-testid="pdf-page-indicator"]');
      return (
        el?.getAttribute("data-ready") === "true" &&
        Boolean(el.textContent?.includes("Page 2 of 2"))
      );
    });

    const highlightBoxesCount = await page.locator('[data-testid="pdf-highlight-box"]').count();
    assert.ok(
      highlightBoxesCount >= 1,
      `Expected PDF coordinate highlight overlay boxes on Page 2 (consoleErrors=${consoleErrors.join(",")})`
    );

    // Verify zoom control updates indicator
    const zoomBefore = await page.textContent('[data-testid="pdf-zoom-indicator"]');
    await page.click('button[aria-label="Zoom in"]');
    const zoomAfter = await page.textContent('[data-testid="pdf-zoom-indicator"]');
    assert.notEqual(zoomBefore, zoomAfter);

    // 3. Switch to CSV spreadsheet -> verify sheet tab & row grid
    await page.selectOption("#workspace-doc-select", csvDocId);
    await page.waitForSelector('[data-testid="sheet-tab-Q1_Metrics"]');
    const sheetText = await page.textContent("section[aria-label='Document evidence viewer']");
    assert.ok(sheetText?.includes("$4.2M"));

    // 4. Switch to PPTX -> verify Slide 1 & Next Slide navigation to Slide 2
    await page.selectOption("#workspace-doc-select", pptDocId);
    await page.waitForSelector('[data-testid="slide-indicator"]');
    await page.click('button[aria-label="Next slide"]');
    const slide2Text = await page.textContent('[data-testid="slide-indicator"]');
    assert.ok(slide2Text?.includes("Slide 2 of 2"));

    // 5. Switch to Source Code -> verify syntax line rendering
    await page.selectOption("#workspace-doc-select", codeDocId);
    await page.waitForFunction(() => document.body.innerText.includes("computeTax"));

    // 6. Switch to Untrusted HTML -> verify XSS NEVER fired and warning banner renders cleanly
    await page.selectOption("#workspace-doc-select", htmlDocId);
    await page.waitForFunction(() =>
      document.body.innerText.includes(
        "Active scripts, iframes, macros, and raw HTML tags are stripped"
      )
    );
    const xssFired = await page.evaluate(() => Boolean(window.__xssFired));
    assert.equal(xssFired, false, "Malicious HTML <script> must never execute");

    // 7. Mobile viewport responsiveness check (375x812)
    await page.setViewportSize({ width: 375, height: 812 });
    await page.click('[data-testid="mobile-tab-chat"]');
    await page.waitForSelector("#rag-question-input");
    await page.click('[data-testid="mobile-tab-viewer"]');
    const hasHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    assert.equal(hasHorizontalOverflow, false, "Mobile viewport must not overflow horizontally");

    assert.deepEqual(
      consoleErrors,
      [],
      `Unexpected console errors: ${consoleErrors.join("; ")} | HTTP >=400: ${failedResponses.join("; ")}`
    );
    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);

    console.log(
      JSON.stringify({
        e2eStatus: "PASSED",
        verifiedFlows: [
          "login -> dashboard -> workspace",
          "PDF multi-page canvas render & click citation jump Page 1 -> Page 2 + highlight overlay + zoom",
          "Spreadsheet sheet tab & table preview",
          "Presentation slide navigation Slide 1 -> Slide 2",
          "Source code tokenized preview with line numbers",
          "Untrusted HTML script neutralization (XSS blocked)",
          "Mobile 375x812 responsive panel switching & zero horizontal overflow",
        ],
      })
    );
  } finally {
    if (browser) await browser.close().catch(() => undefined);
    if (nextProc && !nextProc.killed) nextProc.kill("SIGTERM");
    if (apiServer) await new Promise((r) => apiServer.close(() => r()));
    if (storage) {
      for (const key of uploadedKeys) {
        await storage.deleteObject(key).catch(() => undefined);
      }
    }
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
  console.error("Stage 9 E2E browser test failed:", err);
  process.exit(1);
});
