import type { AuthUser } from "@virallens/shared";
import type { Pool } from "pg";
import { withTransaction } from "../../lib/db.js";
import { ConflictError, ForbiddenError } from "../../lib/errors.js";

export interface ClerkUserProfile {
  id: string;
  email: string;
  emailVerified: boolean;
  name: string;
  imageUrl?: string | null;
}

export type ClerkProfileResolver = (userId: string) => Promise<ClerkUserProfile | null>;

interface UserRow {
  id: string;
  email: string;
  name: string;
  image_url: string | null;
  auth_provider: "clerk" | "legacy";
  created_at: Date;
}

function mapUserRow(row: UserRow): AuthUser {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    imageUrl: row.image_url,
    authProvider: row.auth_provider,
    createdAt: row.created_at.toISOString(),
  };
}

export class AuthRepository {
  constructor(private readonly pool: Pool) {}

  async findUserById(id: string): Promise<AuthUser | null> {
    const res = await this.pool.query<UserRow>(
      `SELECT id, email, name, image_url, auth_provider, created_at
       FROM users
       WHERE id = $1`,
      [id]
    );
    const row = res.rows[0];
    return row ? mapUserRow(row) : null;
  }

  async findUserByEmail(email: string): Promise<AuthUser | null> {
    const res = await this.pool.query<UserRow>(
      `SELECT id, email, name, image_url, auth_provider, created_at
       FROM users
       WHERE email = $1`,
      [email.trim().toLowerCase()]
    );
    const row = res.rows[0];
    return row ? mapUserRow(row) : null;
  }

  async upsertClerkUser(profile: ClerkUserProfile): Promise<AuthUser> {
    const normalizedEmail = profile.email.trim().toLowerCase();
    const trimmedName = profile.name.trim() || normalizedEmail.split("@")[0] || "ViralLens User";
    const imageUrl = profile.imageUrl ?? null;

    return withTransaction(this.pool, async (client) => {
      const byIdRes = await client.query<UserRow>(
        `SELECT id, email, name, image_url, auth_provider, created_at
         FROM users
         WHERE id = $1
         FOR UPDATE`,
        [profile.id]
      );
      const byId = byIdRes.rows[0];
      if (byId) {
        if (byId.email !== normalizedEmail) {
          const emailTakenRes = await client.query<{ id: string }>(
            `SELECT id FROM users WHERE email = $1 AND id <> $2`,
            [normalizedEmail, profile.id]
          );
          if (emailTakenRes.rows.length > 0) {
            throw new ConflictError(
              "An account with this email address already exists.",
              "EMAIL_ALREADY_EXISTS"
            );
          }
        }

        const updatedRes = await client.query<UserRow>(
          `UPDATE users
           SET email = $2,
               name = $3,
               image_url = $4,
               auth_provider = 'clerk'
           WHERE id = $1
           RETURNING id, email, name, image_url, auth_provider, created_at`,
          [profile.id, normalizedEmail, trimmedName, imageUrl]
        );
        return mapUserRow(updatedRes.rows[0]!);
      }

      const byEmailRes = await client.query<UserRow>(
        `SELECT id, email, name, image_url, auth_provider, created_at
         FROM users
         WHERE email = $1
         FOR UPDATE`,
        [normalizedEmail]
      );
      const existingByEmail = byEmailRes.rows[0];

      if (existingByEmail) {
        if (existingByEmail.auth_provider !== "legacy") {
          throw new ConflictError(
            "An account with this email is already linked to a different user.",
            "EMAIL_ALREADY_EXISTS"
          );
        }

        // Prevent pre-hijacking of legacy accounts via unverified Clerk emails
        if (!profile.emailVerified) {
          throw new ForbiddenError(
            "Email address must be verified before linking an existing account.",
            "EMAIL_VERIFICATION_REQUIRED"
          );
        }

        // Migrate legacy user ID -> Clerk user ID; ON UPDATE CASCADE in 0011 updates tenant tables atomically
        const migratedRes = await client.query<UserRow>(
          `UPDATE users
           SET id = $2,
               name = $3,
               image_url = $4,
               auth_provider = 'clerk',
               password_hash = NULL
           WHERE id = $1
           RETURNING id, email, name, image_url, auth_provider, created_at`,
          [existingByEmail.id, profile.id, trimmedName, imageUrl]
        );

        await client.query(`UPDATE deletion_jobs SET user_id = $2 WHERE user_id = $1`, [
          existingByEmail.id,
          profile.id,
        ]);

        return mapUserRow(migratedRes.rows[0]!);
      }

      try {
        const insertedRes = await client.query<UserRow>(
          `INSERT INTO users (id, email, name, image_url, auth_provider, password_hash)
           VALUES ($1, $2, $3, $4, 'clerk', NULL)
           ON CONFLICT (id) DO UPDATE
             SET email = EXCLUDED.email,
                 name = EXCLUDED.name,
                 image_url = EXCLUDED.image_url,
                 auth_provider = 'clerk'
           RETURNING id, email, name, image_url, auth_provider, created_at`,
          [profile.id, normalizedEmail, trimmedName, imageUrl]
        );
        return mapUserRow(insertedRes.rows[0]!);
      } catch (err) {
        if (
          typeof err === "object" &&
          err !== null &&
          "code" in err &&
          (err as { code?: unknown }).code === "23505"
        ) {
          throw new ConflictError(
            "An account with this email address already exists.",
            "EMAIL_ALREADY_EXISTS"
          );
        }
        throw err;
      }
    });
  }
}
