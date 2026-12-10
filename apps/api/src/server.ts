import { createApp } from "./app.js";
import { parseEnv } from "./config/env.js";
import { checkDatabaseHealth, createDatabasePool } from "./lib/db.js";
import { createLogger } from "./lib/logger.js";

function main(): void {
  const env = parseEnv();
  const logger = createLogger(env.LOG_LEVEL);
  const pool = createDatabasePool(env.DATABASE_URL, env.PG_POOL_MAX);

  const app = createApp({
    corsOrigin: env.CORS_ORIGIN,
    logger,
    checkReadiness: () => checkDatabaseHealth(pool),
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

try {
  main();
} catch (err: unknown) {
  console.error("Failed to start ViralLens API server:", err);
  process.exit(1);
}
