import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { Pool, PoolClient } from "pg";
import type pino from "pino";

const MIGRATION_ADVISORY_LOCK_KEY = 78421093;

export interface MigrationFile {
  version: string;
  filename: string;
  filepath: string;
  sql: string;
  checksumSha256: string;
}

export interface AppliedMigrationRow {
  version: string;
  filename: string;
  checksum_sha256: string;
  execution_ms: number;
  applied_at: Date;
}

export interface MigrationRunResult {
  applied: Array<{ version: string; filename: string; executionMs: number }>;
  alreadyApplied: string[];
}

export interface MigrationStatusItem {
  version: string;
  filename: string;
  status: "applied" | "pending";
  checksumMatch: boolean | null;
  executionMs: number | null;
  appliedAt: string | null;
}

export async function loadMigrationFiles(migrationsDir: string): Promise<MigrationFile[]> {
  const entries = await fs.readdir(migrationsDir, { withFileTypes: true });
  const sqlFiles = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));

  const seenVersions = new Set<string>();
  const migrations: MigrationFile[] = [];

  for (const filename of sqlFiles) {
    const match = /^(\d{4})_[a-z0-9_]+\.sql$/i.exec(filename);
    if (!match?.[1]) {
      throw new Error(
        `Invalid migration filename "${filename}". Expected format NNNN_description.sql.`
      );
    }
    const version = match[1];
    if (seenVersions.has(version)) {
      throw new Error(`Duplicate migration version "${version}" found in "${filename}".`);
    }
    seenVersions.add(version);

    const filepath = path.join(migrationsDir, filename);
    const sql = await fs.readFile(filepath, "utf8");
    const normalizedSql = sql.replace(/\r\n/g, "\n");
    const checksumSha256 = crypto.createHash("sha256").update(normalizedSql, "utf8").digest("hex");

    migrations.push({
      version,
      filename,
      filepath,
      sql: normalizedSql,
      checksumSha256,
    });
  }

  return migrations;
}

async function ensureMigrationsTable(client: PoolClient): Promise<void> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version text PRIMARY KEY,
      filename text NOT NULL UNIQUE,
      checksum_sha256 text NOT NULL,
      execution_ms integer NOT NULL CHECK (execution_ms >= 0),
      applied_at timestamptz NOT NULL DEFAULT NOW()
    );
  `);
}

async function withAdvisoryLock<T>(pool: Pool, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_ADVISORY_LOCK_KEY]);
    return await fn(client);
  } finally {
    try {
      await client.query("SELECT pg_advisory_unlock($1)", [MIGRATION_ADVISORY_LOCK_KEY]);
    } finally {
      client.release();
    }
  }
}

export async function runMigrations(
  pool: Pool,
  migrationsDir: string,
  logger?: pino.Logger
): Promise<MigrationRunResult> {
  const files = await loadMigrationFiles(migrationsDir);

  return withAdvisoryLock(pool, async (client) => {
    await ensureMigrationsTable(client);
    const existingResult = await client.query<AppliedMigrationRow>(
      "SELECT version, filename, checksum_sha256, execution_ms, applied_at FROM schema_migrations ORDER BY version ASC"
    );
    const appliedByVersion = new Map(existingResult.rows.map((row) => [row.version, row]));

    const applied: Array<{ version: string; filename: string; executionMs: number }> = [];
    const alreadyApplied: string[] = [];

    for (const migration of files) {
      const existing = appliedByVersion.get(migration.version);
      if (existing) {
        if (existing.checksum_sha256 !== migration.checksumSha256) {
          throw new Error(
            `Checksum mismatch for already-applied migration ${migration.filename} (expected ${existing.checksum_sha256}, got ${migration.checksumSha256}). Forward-only policy forbids editing applied migrations.`
          );
        }
        alreadyApplied.push(migration.filename);
        continue;
      }

      const start = Date.now();
      await client.query("BEGIN");
      try {
        await client.query(migration.sql);
        const executionMs = Date.now() - start;
        await client.query(
          `INSERT INTO schema_migrations (version, filename, checksum_sha256, execution_ms)
           VALUES ($1, $2, $3, $4)`,
          [migration.version, migration.filename, migration.checksumSha256, executionMs]
        );
        await client.query("COMMIT");
        applied.push({
          version: migration.version,
          filename: migration.filename,
          executionMs,
        });
        logger?.info(
          { version: migration.version, filename: migration.filename, executionMs },
          "Applied SQL migration"
        );
      } catch (err) {
        await client.query("ROLLBACK");
        logger?.error(
          { err, version: migration.version, filename: migration.filename },
          "SQL migration failed and was rolled back"
        );
        throw err;
      }
    }

    return { applied, alreadyApplied };
  });
}

export async function getMigrationStatus(
  pool: Pool,
  migrationsDir: string
): Promise<MigrationStatusItem[]> {
  const files = await loadMigrationFiles(migrationsDir);
  const client = await pool.connect();
  try {
    const tableCheck = await client.query<{ exists: boolean }>(
      "SELECT to_regclass('public.schema_migrations') IS NOT NULL AS exists"
    );
    const hasTable = tableCheck.rows[0]?.exists === true;
    const appliedByVersion = new Map<string, AppliedMigrationRow>();

    if (hasTable) {
      const rows = await client.query<AppliedMigrationRow>(
        "SELECT version, filename, checksum_sha256, execution_ms, applied_at FROM schema_migrations ORDER BY version ASC"
      );
      for (const row of rows.rows) {
        appliedByVersion.set(row.version, row);
      }
    }

    return files.map((file) => {
      const existing = appliedByVersion.get(file.version);
      if (!existing) {
        return {
          version: file.version,
          filename: file.filename,
          status: "pending",
          checksumMatch: null,
          executionMs: null,
          appliedAt: null,
        };
      }
      return {
        version: file.version,
        filename: file.filename,
        status: "applied",
        checksumMatch: existing.checksum_sha256 === file.checksumSha256,
        executionMs: existing.execution_ms,
        appliedAt: existing.applied_at.toISOString(),
      };
    });
  } finally {
    client.release();
  }
}
