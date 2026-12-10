import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "../config/env.js";
import { createDatabasePool } from "../lib/db.js";
import { createLogger } from "../lib/logger.js";
import { getMigrationStatus, runMigrations } from "./migrator.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_MIGRATIONS_DIR = path.resolve(__dirname, "../../migrations");

async function main(): Promise<void> {
  const command = process.argv[2] ?? "up";
  if (command !== "up" && command !== "status") {
    console.error(`Unknown migration command "${command}". Use "up" or "status".`);
    process.exit(1);
  }

  const env = parseEnv();
  const logger = createLogger(env.LOG_LEVEL);
  const pool = createDatabasePool(env.DATABASE_URL, env.PG_POOL_MAX, logger);

  try {
    if (command === "up") {
      const result = await runMigrations(pool, DEFAULT_MIGRATIONS_DIR, logger);
      console.log(
        JSON.stringify(
          {
            command: "up",
            appliedCount: result.applied.length,
            applied: result.applied,
            alreadyAppliedCount: result.alreadyApplied.length,
          },
          null,
          2
        )
      );
      return;
    }

    const status = await getMigrationStatus(pool, DEFAULT_MIGRATIONS_DIR);
    console.log(
      JSON.stringify(
        {
          command: "status",
          total: status.length,
          applied: status.filter((m) => m.status === "applied").length,
          pending: status.filter((m) => m.status === "pending").length,
          migrations: status,
        },
        null,
        2
      )
    );
  } finally {
    await pool.end();
  }
}

main().catch((err: unknown) => {
  console.error("Migration command failed:", err);
  process.exit(1);
});
