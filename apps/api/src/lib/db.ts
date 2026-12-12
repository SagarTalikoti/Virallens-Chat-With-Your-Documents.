import { Pool, type PoolClient } from "pg";
import type pino from "pino";

export interface DatabaseHealth {
  postgres: "up" | "down";
  pgvector: "up" | "down";
}

export function createDatabasePool(
  connectionString: string,
  max: number,
  logger?: pino.Logger
): Pool {
  const pool = new Pool({
    connectionString,
    max,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 15_000,
  });

  pool.on("error", (err) => {
    if (logger) {
      logger.error({ err }, "Unexpected PostgreSQL idle client error");
    } else {
      console.error("Unexpected PostgreSQL idle client error:", err);
    }
  });

  return pool;
}

export async function verifyDatabaseConnection(
  pool: Pool,
  options: { requirePgvector?: boolean } = {}
): Promise<void> {
  const requirePgvector = options.requirePgvector ?? true;
  const health = await checkDatabaseHealth(pool);
  if (health.postgres !== "up") {
    throw new Error("PostgreSQL connection validation failed: unable to execute SELECT 1.");
  }
  if (requirePgvector && health.pgvector !== "up") {
    throw new Error(
      "PostgreSQL pgvector extension is not installed. Run migrations or CREATE EXTENSION vector."
    );
  }
}

export async function checkDatabaseHealth(pool: Pool): Promise<DatabaseHealth> {
  try {
    await pool.query("SELECT 1");
    const extResult = await pool.query<{ exists: boolean }>(
      "SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') AS exists"
    );
    const hasVector = extResult.rows[0]?.exists === true;
    return {
      postgres: "up",
      pgvector: hasVector ? "up" : "down",
    };
  } catch {
    return {
      postgres: "down",
      pgvector: "down",
    };
  }
}

export async function withTransaction<T>(
  pool: Pool,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      console.error("Failed to rollback PostgreSQL transaction:", rollbackError);
    }
    throw error;
  } finally {
    client.release();
  }
}
