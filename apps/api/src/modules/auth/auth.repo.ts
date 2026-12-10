import type { AuthUser } from "@virallens/shared";
import type { Pool } from "pg";
import { ConflictError } from "../../lib/errors.js";

export interface UserWithPasswordRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  created_at: Date;
}

interface UserRow {
  id: string;
  email: string;
  name: string;
  created_at: Date;
}

interface SessionLookupRow {
  session_id: string;
  expires_at: Date;
  last_seen_at: Date;
  user_id: string;
  email: string;
  name: string;
  user_created_at: Date;
}

function mapUserRow(row: UserRow): AuthUser {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    createdAt: row.created_at.toISOString(),
  };
}

function isPgUniqueViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === "23505"
  );
}

export class AuthRepository {
  constructor(private readonly pool: Pool) {}

  async createUser(input: {
    name: string;
    email: string;
    passwordHash: string;
  }): Promise<AuthUser> {
    try {
      const result = await this.pool.query<UserRow>(
        `INSERT INTO users (name, email, password_hash)
         VALUES ($1, LOWER($2), $3)
         RETURNING id, email, name, created_at`,
        [input.name.trim(), input.email.trim().toLowerCase(), input.passwordHash]
      );
      const row = result.rows[0];
      if (!row) {
        throw new Error("Failed to insert user record.");
      }
      return mapUserRow(row);
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        throw new ConflictError(
          "An account with this email address already exists.",
          "EMAIL_ALREADY_EXISTS"
        );
      }
      throw err;
    }
  }

  async findUserByEmail(email: string): Promise<UserWithPasswordRow | null> {
    const result = await this.pool.query<UserWithPasswordRow>(
      `SELECT id, email, name, password_hash, created_at
       FROM users
       WHERE email = LOWER($1)
       LIMIT 1`,
      [email.trim().toLowerCase()]
    );
    return result.rows[0] ?? null;
  }

  async createSession(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<{ id: string; expiresAt: Date }> {
    const result = await this.pool.query<{ id: string; expires_at: Date }>(
      `INSERT INTO sessions (user_id, token_hash, expires_at)
       VALUES ($1, $2, $3)
       RETURNING id, expires_at`,
      [input.userId, input.tokenHash, input.expiresAt]
    );
    const row = result.rows[0];
    if (!row) {
      throw new Error("Failed to create session record.");
    }
    return { id: row.id, expiresAt: row.expires_at };
  }

  async findValidSessionByTokenHash(
    tokenHash: string
  ): Promise<{ sessionId: string; lastSeenAt: Date; user: AuthUser } | null> {
    const result = await this.pool.query<SessionLookupRow>(
      `SELECT
         s.id AS session_id,
         s.expires_at,
         s.last_seen_at,
         u.id AS user_id,
         u.email,
         u.name,
         u.created_at AS user_created_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1
         AND s.expires_at > NOW()
       LIMIT 1`,
      [tokenHash]
    );
    const row = result.rows[0];
    if (!row) {
      return null;
    }
    return {
      sessionId: row.session_id,
      lastSeenAt: row.last_seen_at,
      user: {
        id: row.user_id,
        email: row.email,
        name: row.name,
        createdAt: row.user_created_at.toISOString(),
      },
    };
  }

  async touchSessionLastSeen(sessionId: string): Promise<void> {
    await this.pool.query(
      `UPDATE sessions
       SET last_seen_at = NOW()
       WHERE id = $1
         AND last_seen_at < NOW() - INTERVAL '5 minutes'`,
      [sessionId]
    );
  }

  async revokeSessionById(sessionId: string, userId: string): Promise<number> {
    const result = await this.pool.query(
      `DELETE FROM sessions
       WHERE id = $1 AND user_id = $2`,
      [sessionId, userId]
    );
    return result.rowCount ?? 0;
  }

  async revokeSessionByTokenHash(tokenHash: string): Promise<number> {
    const result = await this.pool.query(
      `DELETE FROM sessions
       WHERE token_hash = $1`,
      [tokenHash]
    );
    return result.rowCount ?? 0;
  }

  async revokeAllUserSessions(userId: string): Promise<number> {
    const result = await this.pool.query(
      `DELETE FROM sessions
       WHERE user_id = $1`,
      [userId]
    );
    return result.rowCount ?? 0;
  }
}
