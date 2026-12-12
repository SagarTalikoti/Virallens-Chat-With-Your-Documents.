import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "./config/env.js";
import { ensureDatabaseMigratedOnStart } from "./db/ensure-migrated.js";
import { createDatabasePool, verifyDatabaseConnection } from "./lib/db.js";
import { createLogger } from "./lib/logger.js";
import { ProcessSupervisor } from "./supervisor.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function main(): Promise<void> {
  const env = parseEnv();
  const logger = createLogger(env.LOG_LEVEL);

  const initPool = createDatabasePool(env.DATABASE_URL, 2, logger);
  try {
    await verifyDatabaseConnection(initPool, {
      requirePgvector: !env.RUN_MIGRATIONS_ON_START,
    });
    if (env.RUN_MIGRATIONS_ON_START) {
      await ensureDatabaseMigratedOnStart(initPool, logger);
      await verifyDatabaseConnection(initPool);
    }
  } finally {
    await initPool.end();
  }

  const supervisor = new ProcessSupervisor({
    apiScriptPath: path.join(__dirname, "server.js"),
    workerScriptPath: path.join(__dirname, "worker.js"),
    apiExecArgv: [`--max-old-space-size=${env.API_MAX_OLD_SPACE_MB}`],
    workerExecArgv: [`--max-old-space-size=${env.WORKER_MAX_OLD_SPACE_MB}`],
    logger,
    onFatalExit: (code) => {
      process.exit(code);
    },
  });

  supervisor.start();

  const handleShutdown = (signal: NodeJS.Signals) => {
    void supervisor.stop(signal).then((code) => {
      process.exit(code);
    });
  };

  process.on("SIGTERM", () => handleShutdown("SIGTERM"));
  process.on("SIGINT", () => handleShutdown("SIGINT"));
}

main().catch((err: unknown) => {
  console.error("Failed to start ViralLens combined supervisor:", err);
  process.exit(1);
});
