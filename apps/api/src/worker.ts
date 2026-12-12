import { parseEnv } from "./config/env.js";
import { ensureDatabaseMigratedOnStart } from "./db/ensure-migrated.js";
import { createDatabasePool, verifyDatabaseConnection } from "./lib/db.js";
import { createLogger } from "./lib/logger.js";
import { DocumentChunkerService } from "./modules/chunking/chunker.service.js";
import { DeletionRepository } from "./modules/deletion/deletion.repo.js";
import { DeletionWorkerService } from "./modules/deletion/deletion-worker.service.js";
import { createEmbeddingProviderFromEnv } from "./modules/embeddings/embedding-provider.factory.js";
import { IndexingRepository } from "./modules/indexing/indexing.repo.js";
import { DocumentIndexingService } from "./modules/indexing/indexing.service.js";
import { AdaptivePoller } from "./modules/ingestion/adaptive-poller.js";
import { IngestionRepository } from "./modules/ingestion/ingestion.repo.js";
import { IngestionWorkerService } from "./modules/ingestion/ingestion-worker.service.js";
import { createNodePdfPageRasterizer } from "./modules/ingestion/ocr/pdf-rasterizer.js";
import { TesseractOcrProvider } from "./modules/ingestion/ocr/tesseract-ocr.provider.js";
import { createDefaultExtractorRegistry } from "./modules/ingestion/registry.js";
import { S3StorageProvider } from "./modules/storage/s3-storage.service.js";

async function main(): Promise<void> {
  const env = parseEnv();
  const logger = createLogger(env.LOG_LEVEL);
  const pool = createDatabasePool(env.DATABASE_URL, env.PG_POOL_MAX, logger);

  const shouldMigrateOnStart =
    env.RUN_MIGRATIONS_ON_START && process.env.VIRALLENS_SUPERVISED !== "1";
  await verifyDatabaseConnection(pool, { requirePgvector: !shouldMigrateOnStart });
  if (shouldMigrateOnStart) {
    await ensureDatabaseMigratedOnStart(pool, logger);
    await verifyDatabaseConnection(pool);
  }

  const storage = new S3StorageProvider({
    endpoint: env.STORAGE_ENDPOINT,
    region: env.STORAGE_REGION,
    bucket: env.STORAGE_BUCKET,
    accessKeyId: env.STORAGE_ACCESS_KEY_ID,
    secretAccessKey: env.STORAGE_SECRET_ACCESS_KEY,
    forcePathStyle: env.STORAGE_FORCE_PATH_STYLE,
  });

  const ocrProvider = env.OCR_ENABLED
    ? new TesseractOcrProvider({ idleTerminateMs: env.OCR_WORKER_IDLE_MS })
    : null;
  const pdfRasterizer = env.OCR_ENABLED ? createNodePdfPageRasterizer() : null;
  const registry = createDefaultExtractorRegistry({ ocrProvider, pdfRasterizer });
  const repo = new IngestionRepository(pool);
  const indexingRepo = new IndexingRepository(pool);
  const chunker = new DocumentChunkerService({
    targetTokens: env.CHUNK_TARGET_TOKENS,
    maxTokens: env.CHUNK_MAX_TOKENS,
    overlapTokens: env.CHUNK_OVERLAP_TOKENS,
  });
  const embeddingProvider = createEmbeddingProviderFromEnv(env);
  const indexingService = new DocumentIndexingService(
    indexingRepo,
    chunker,
    embeddingProvider,
    logger,
    { embeddingBatchSize: env.EMBEDDING_BATCH_SIZE }
  );
  await indexingService.verifySchemaCompatibility();

  const worker = new IngestionWorkerService(repo, storage, registry, logger, {
    limits: {
      maxFileSizeBytes: env.MAX_UPLOAD_MB * 1024 * 1024,
      maxPdfPages: env.MAX_PDF_PAGES,
      maxSpreadsheetSheets: env.MAX_SPREADSHEET_SHEETS,
      maxPresentationSlides: env.MAX_PRESENTATION_SLIDES,
      maxExtractedChars: env.MAX_EXTRACTED_CHARS,
      maxArchiveUncompressedBytes: env.MAX_ARCHIVE_UNCOMPRESSED_MB * 1024 * 1024,
      maxArchiveEntries: env.MAX_ARCHIVE_ENTRIES,
      maxCompressionRatio: env.MAX_ARCHIVE_COMPRESSION_RATIO,
    },
    indexingRepo,
    indexingService,
    onAfterExtraction: ocrProvider
      ? async () => {
          const rssMb = process.memoryUsage().rss / (1024 * 1024);
          if (env.OCR_WORKER_IDLE_MS === 0 || rssMb >= 220) {
            await ocrProvider.releaseIdle();
          }
        }
      : undefined,
  });

  const deletionRepo = new DeletionRepository(pool);
  const deletionWorker = new DeletionWorkerService(deletionRepo, storage, logger);

  // In supervised single-worker containers, shorter startup recovery catches jobs orphaned by recent OOM restarts
  const startupStaleSeconds = process.env.VIRALLENS_SUPERVISED === "1" ? 45 : 300;
  await Promise.all([
    worker.recoverStaleJobs(startupStaleSeconds),
    deletionWorker.recoverStaleJobs(startupStaleSeconds),
  ]);

  let lastStaleSweepAt = Date.now();
  const STALE_SWEEP_INTERVAL_MS = 60_000;

  logger.info(
    {
      workerId: worker.workerId,
      deletionWorkerId: deletionWorker.workerId,
      pollIntervalMs: env.WORKER_POLL_INTERVAL_MS,
      maxIdlePollMs: env.WORKER_MAX_IDLE_POLL_MS,
      concurrency: env.WORKER_CONCURRENCY,
      ocrEnabled: env.OCR_ENABLED,
      ocrIdleTerminateMs: env.OCR_WORKER_IDLE_MS,
      embeddingProvider: embeddingProvider.providerName,
      embeddingModel: embeddingProvider.modelName,
      embeddingDimensions: embeddingProvider.dimensions,
      supportedFormats: registry.listSupportedFormats().length,
    },
    "ViralLens extraction, indexing, and lifecycle deletion worker running"
  );

  const poller = new AdaptivePoller({
    baseIntervalMs: env.WORKER_POLL_INTERVAL_MS,
    maxIntervalMs: env.WORKER_MAX_IDLE_POLL_MS,
    concurrency: env.WORKER_CONCURRENCY,
    onPoll: async () => {
      const now = Date.now();
      if (now - lastStaleSweepAt >= STALE_SWEEP_INTERVAL_MS) {
        lastStaleSweepAt = now;
        await Promise.all([worker.recoverStaleJobs(180), deletionWorker.recoverStaleJobs(180)]);
      }

      // Process cleanup deletions first so quarantined files are removed promptly
      const deleted = await deletionWorker.processNextJob();
      if (deleted) {
        return true;
      }
      return worker.processNextJob();
    },
    onError: (err) => {
      logger.error({ err }, "Unexpected worker tick error");
    },
  });

  poller.start();

  const onMessage = (msg: unknown) => {
    if (typeof msg === "object" && msg !== null && "type" in msg && msg.type === "wake") {
      poller.wake();
    }
  };
  process.on("message", onMessage);

  let stopping = false;
  const shutdown = (signal: NodeJS.Signals) => {
    if (stopping) return;
    stopping = true;
    process.off("message", onMessage);
    logger.info({ signal }, "Shutting down ViralLens extraction worker gracefully");

    const forceTimer = setTimeout(() => process.exit(1), 15_000);
    forceTimer.unref();

    void poller
      .stop(12_000)
      .then(() => Promise.all([ocrProvider?.terminate?.(), pool.end()]))
      .finally(() => {
        clearTimeout(forceTimer);
        process.exit(0);
      });
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

main().catch((err: unknown) => {
  console.error("Failed to start ViralLens worker:", err);
  process.exit(1);
});
