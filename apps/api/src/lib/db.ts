import { Pool } from "pg";

export interface DatabaseHealth {
  postgres: "up" | "down";
  pgvector: "up" | "down";
}

export function createDatabasePool(connectionString: string, max: number): Pool {
  return new Pool({
    connectionString,
    max,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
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
