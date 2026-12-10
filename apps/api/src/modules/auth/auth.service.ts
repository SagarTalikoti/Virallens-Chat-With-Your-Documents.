import type { AuthUser, LoginRequest, RegisterRequest } from "@virallens/shared";
import { UnauthorizedError } from "../../lib/errors.js";
import type { AuthRepository } from "./auth.repo.js";
import { hashPassword, verifyDummyPassword, verifyPassword } from "./password.service.js";
import { computeSessionExpiry, generateSessionToken, hashSessionToken } from "./session.service.js";

export interface AuthServiceConfig {
  sessionSecret: string;
  sessionTtlHours: number;
}

export interface IssuedSessionResult {
  user: AuthUser;
  rawToken: string;
  expiresAt: Date;
}

export class AuthService {
  constructor(
    private readonly repo: AuthRepository,
    private readonly config: AuthServiceConfig
  ) {}

  async register(input: RegisterRequest, existingRawToken?: string): Promise<IssuedSessionResult> {
    if (existingRawToken) {
      const oldHash = hashSessionToken(existingRawToken, this.config.sessionSecret);
      await this.repo.revokeSessionByTokenHash(oldHash);
    }

    const passwordHash = await hashPassword(input.password);
    const user = await this.repo.createUser({
      name: input.name,
      email: input.email,
      passwordHash,
    });

    return this.issueNewSession(user);
  }

  async login(input: LoginRequest, existingRawToken?: string): Promise<IssuedSessionResult> {
    const userRecord = await this.repo.findUserByEmail(input.email);
    if (!userRecord) {
      await verifyDummyPassword(input.password);
      throw new UnauthorizedError("Invalid email or password.", "INVALID_CREDENTIALS");
    }

    const valid = await verifyPassword(userRecord.password_hash, input.password);
    if (!valid) {
      throw new UnauthorizedError("Invalid email or password.", "INVALID_CREDENTIALS");
    }

    // Always revoke any existing session cookie to prevent session fixation
    if (existingRawToken) {
      const oldHash = hashSessionToken(existingRawToken, this.config.sessionSecret);
      await this.repo.revokeSessionByTokenHash(oldHash);
    }

    const user: AuthUser = {
      id: userRecord.id,
      email: userRecord.email,
      name: userRecord.name,
      createdAt: userRecord.created_at.toISOString(),
    };

    return this.issueNewSession(user);
  }

  async authenticateSession(
    rawToken: string
  ): Promise<{ sessionId: string; user: AuthUser } | null> {
    if (!rawToken || rawToken.length < 16) {
      return null;
    }
    const tokenHash = hashSessionToken(rawToken, this.config.sessionSecret);
    const session = await this.repo.findValidSessionByTokenHash(tokenHash);
    if (!session) {
      return null;
    }
    await this.repo.touchSessionLastSeen(session.sessionId);
    return { sessionId: session.sessionId, user: session.user };
  }

  async logout(sessionId: string, userId: string): Promise<void> {
    await this.repo.revokeSessionById(sessionId, userId);
  }

  async logoutAll(userId: string): Promise<number> {
    return this.repo.revokeAllUserSessions(userId);
  }

  private async issueNewSession(user: AuthUser): Promise<IssuedSessionResult> {
    const rawToken = generateSessionToken();
    const tokenHash = hashSessionToken(rawToken, this.config.sessionSecret);
    const expiresAt = computeSessionExpiry(this.config.sessionTtlHours);

    await this.repo.createSession({
      userId: user.id,
      tokenHash,
      expiresAt,
    });

    return { user, rawToken, expiresAt };
  }
}
