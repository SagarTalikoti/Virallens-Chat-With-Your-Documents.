import { parseEnv } from "./config/env.js";
import { checkDatabaseHealth, createDatabasePool } from "./lib/db.js";
import { createLogger } from "./lib/logger.js";

async function main(): Promise<void> {
  const env = parseEnv();
  const logger = createLogger(env.LOG_LEVEL);
  const pool = createDatabasePool(env.DATABASE_URL, env.PG_POOL_MAX);

  const health = await checkDatabaseHealth(pool);
  logger.info(
    {
      pollIntervalMs: env.WORKER_POLL_INTERVAL_MS,
      concurrency: env.WORKER_CONCURRENCY,
      dbHealth: health,
    },
    "ViralLens ingestion worker initialized (job loop activates in Stage 6)"
  );

  let stopping = false;
  const interval = setInterval(() => {
    if (!stopping) {
      logger.debug("Worker heartbeat");
    }
  }, env.WORKER_POLL_INTERVAL_MS);

  const shutdown = (signal: NodeJS.Signals) => {
    if (stopping) return;
    stopping = true;
    clearInterval(interval);
    logger.info({ signal }, "Shutting down ViralLens worker gracefully");
    void pool.end().finally(() => process.exit(0));
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

main().catch((err: unknown) => {
  console.error("Failed to start ViralLens worker:", err);
  process.exit(1);
});
