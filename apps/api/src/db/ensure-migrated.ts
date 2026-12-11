import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Pool } from "pg";
import type pino from "pino";
import { runMigrations, type MigrationRunResult } from "./migrator.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_MIGRATIONS_DIR = path.resolve(__dirname, "../../migrations");

/**
 * Runs forward-only SQL migrations under a PostgreSQL advisory lock so concurrent
 * container startups serialize safely and any failed migration aborts boot.
 */
export async function ensureDatabaseMigratedOnStart(
  pool: Pool,
  logger: pino.Logger,
  migrationsDir = DEFAULT_MIGRATIONS_DIR,
  migrateFn: typeof runMigrations = runMigrations
): Promise<MigrationRunResult> {
  logger.info("Running advisory-locked startup database migrations check");
  try {
    const result = await migrateFn(pool, migrationsDir, logger);
    logger.info(
      {
        appliedCount: result.applied.length,
        alreadyAppliedCount: result.alreadyApplied.length,
      },
      "Startup database migration check complete"
    );
    return result;
  } catch (err) {
    logger.fatal({ err }, "Startup database migration failed; aborting boot");
    throw err;
  }
}
