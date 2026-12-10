import { createApp } from "./app.js";
import { parseEnv } from "./config/env.js";
import { checkDatabaseHealth, createDatabasePool, verifyDatabaseConnection } from "./lib/db.js";
import { createLogger } from "./lib/logger.js";

async function main(): Promise<void> {
  const env = parseEnv();
  const logger = createLogger(env.LOG_LEVEL);
  const pool = createDatabasePool(env.DATABASE_URL, env.PG_POOL_MAX, logger);

  await verifyDatabaseConnection(pool);
  logger.info("PostgreSQL connection and pgvector extension verified");

  const app = createApp({
    corsOrigin: env.CORS_ORIGIN,
    logger,
    checkReadiness: () => checkDatabaseHealth(pool),
    pool,
    auth: {
      sessionSecret: env.SESSION_SECRET,
      cookieName: env.SESSION_COOKIE_NAME,
      sessionTtlHours: env.SESSION_TTL_HOURS,
      isProduction: env.NODE_ENV === "production",
      rateLimitWindowMs: env.AUTH_RATE_LIMIT_WINDOW_MS,
      rateLimitMax: env.AUTH_RATE_LIMIT_MAX,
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
