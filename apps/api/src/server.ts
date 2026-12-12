import { createApp } from "./app.js";
import { parseEnv } from "./config/env.js";
import { ensureDatabaseMigratedOnStart } from "./db/ensure-migrated.js";
import { checkDatabaseHealth, createDatabasePool, verifyDatabaseConnection } from "./lib/db.js";
import { createLogger } from "./lib/logger.js";
import { createEmbeddingProviderFromEnv } from "./modules/embeddings/embedding-provider.factory.js";
import { createLlmProviderFromEnv } from "./modules/llm/llm-provider.factory.js";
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
  logger.info("PostgreSQL connection and pgvector extension verified");

  const storage = new S3StorageProvider({
    endpoint: env.STORAGE_ENDPOINT,
    region: env.STORAGE_REGION,
    bucket: env.STORAGE_BUCKET,
    accessKeyId: env.STORAGE_ACCESS_KEY_ID,
    secretAccessKey: env.STORAGE_SECRET_ACCESS_KEY,
    forcePathStyle: env.STORAGE_FORCE_PATH_STYLE,
  });

  const app = createApp({
    corsOrigin: env.CORS_ORIGIN,
    trustProxy: env.TRUST_PROXY,
    logger,
    checkReadiness: () => checkDatabaseHealth(pool),
    pool,
    auth: {
      clerkPublishableKey: env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY,
      clerkSecretKey: env.CLERK_SECRET_KEY,
      clerkJwtKey: env.CLERK_JWT_KEY,
      clerkWebhookSecret: env.CLERK_WEBHOOK_SECRET,
    },
    documents: {
      storage,
      limits: {
        maxUploadBytes: env.MAX_UPLOAD_MB * 1024 * 1024,
        maxArchiveUncompressedBytes: env.MAX_ARCHIVE_UNCOMPRESSED_MB * 1024 * 1024,
        maxArchiveEntries: env.MAX_ARCHIVE_ENTRIES,
        maxCompressionRatio: env.MAX_ARCHIVE_COMPRESSION_RATIO,
      },
      signedUrlTtlSeconds: env.SIGNED_URL_TTL_SECONDS,
      uploadRateLimitMax: env.UPLOAD_RATE_LIMIT_MAX,
    },
    rag: {
      embeddingProvider: createEmbeddingProviderFromEnv(env),
      llmProvider: createLlmProviderFromEnv(env),
      retrievalConfig: {
        vectorCandidates: env.RAG_VECTOR_CANDIDATES,
        lexicalCandidates: env.RAG_LEXICAL_CANDIDATES,
        finalTopK: env.RAG_FINAL_TOP_K,
        rrfK: env.RAG_RRF_K,
        minVectorSimilarity: env.RAG_MIN_VECTOR_SIMILARITY,
        maxChunksPerDoc: env.RAG_MAX_CHUNKS_PER_DOC,
      },
      ragRateLimitMax: env.RAG_RATE_LIMIT_MAX,
    },
  });

  const server = app.listen(env.API_PORT, () => {
    logger.info({ port: env.API_PORT, env: env.NODE_ENV }, "ViralLens API server listening");
  });

  let shuttingDown = false;
  const shutdown = (signal: NodeJS.Signals) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, "Shutting down API server gracefully");

    server.close((closeErr) => {
      if (closeErr) {
        logger.error({ err: closeErr }, "Error closing HTTP server");
      }
      void pool
        .end()
        .then(() => {
          logger.info("PostgreSQL pool closed");
          process.exit(closeErr ? 1 : 0);
        })
        .catch((poolErr: unknown) => {
          logger.error({ err: poolErr }, "Error closing PostgreSQL pool");
          process.exit(1);
        });
    });

    setTimeout(() => {
      logger.error("Forced shutdown after timeout");
      process.exit(1);
    }, 10_000).unref();
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

main().catch((err: unknown) => {
  console.error("Failed to start ViralLens API server:", err);
  process.exit(1);
});
