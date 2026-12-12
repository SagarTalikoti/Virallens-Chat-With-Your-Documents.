import { createClerkClient, type ClerkClient } from "@clerk/express";
import type { AuthUser, DeleteAccountResponse } from "@virallens/shared";
import { UnauthorizedError } from "../../lib/errors.js";
import type { DeletionService } from "../deletion/deletion.service.js";
import type { AuthRepository, ClerkProfileResolver, ClerkUserProfile } from "./auth.repo.js";

export interface AuthServiceConfig {
  clerkPublishableKey: string;
  clerkSecretKey: string;
  clerkJwtKey?: string;
  clerkClient?: ClerkClient;
  resolveClerkProfile?: ClerkProfileResolver;
}

function isClerkNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const status = (err as { status?: number }).status;
  return status === 404;
}

export class AuthService {
  private readonly clerkClient: ClerkClient;
  private readonly resolveClerkProfile: ClerkProfileResolver;

  constructor(
    private readonly repo: AuthRepository,
    private readonly deletionService: DeletionService,
    config: AuthServiceConfig
  ) {
    this.clerkClient =
      config.clerkClient ??
      createClerkClient({
        publishableKey: config.clerkPublishableKey,
        secretKey: config.clerkSecretKey,
      });

    this.resolveClerkProfile =
      config.resolveClerkProfile ??
      (async (userId: string): Promise<ClerkUserProfile | null> => {
        try {
          let clerkUser;
          try {
            clerkUser = await this.clerkClient.users.getUser(userId);
          } catch (firstErr) {
            if (isClerkNotFoundError(firstErr)) {
              throw firstErr;
            }
            // Retry once on transient network hiccups when contacting Clerk API from container
            await new Promise((resolve) => setTimeout(resolve, 200));
            clerkUser = await this.clerkClient.users.getUser(userId);
          }
          const primaryEmail =
            clerkUser.emailAddresses.find((e) => e.id === clerkUser.primaryEmailAddressId) ??
            clerkUser.emailAddresses[0];
          const email = primaryEmail?.emailAddress?.trim().toLowerCase();
          if (!email) {
            return null;
          }
          const fullName = [clerkUser.firstName, clerkUser.lastName]
            .filter((part): part is string => Boolean(part && part.trim()))
            .join(" ")
            .trim();
          const name = fullName || clerkUser.username || email.split("@")[0] || "ViralLens User";
          return {
            id: clerkUser.id,
            email,
            emailVerified: primaryEmail?.verification?.status === "verified",
            name,
            imageUrl: clerkUser.imageUrl ?? null,
          };
        } catch (err) {
          if (isClerkNotFoundError(err)) {
            return null;
          }
          throw err;
        }
      });
  }

  async authenticateClerkUser(userId: string): Promise<AuthUser> {
    const existing = await this.repo.findUserById(userId);
    if (existing) {
      return existing;
    }

    const profile = await this.resolveClerkProfile(userId);
    if (!profile) {
      throw new UnauthorizedError("Unable to verify user identity from Clerk.", "UNAUTHORIZED");
    }

    if (typeof this.repo.findUserByEmail === "function") {
      const existingByEmail = await this.repo.findUserByEmail(profile.email);
      if (
        existingByEmail &&
        existingByEmail.id !== profile.id &&
        existingByEmail.authProvider === "clerk" &&
        profile.emailVerified
      ) {
        // Re-signup after an external Clerk deletion (e.g. Clerk UserProfile or Dashboard):
        // verify the old Clerk user is actually gone (404) before purging orphaned records.
        const oldClerkUser = await this.resolveClerkProfile(existingByEmail.id);
        if (!oldClerkUser) {
          await this.deletionService.deleteAccountAndData(existingByEmail.id);
        }
      }
    }

    return this.repo.upsertClerkUser(profile);
  }

  async syncClerkUser(profile: ClerkUserProfile): Promise<AuthUser> {
    return this.repo.upsertClerkUser(profile);
  }

  async deleteUserAccount(
    userId: string,
    options: { skipClerkApiDelete?: boolean } = {}
  ): Promise<DeleteAccountResponse> {
    const deletionSummary = await this.deletionService.deleteAccountAndData(userId);

    if (!options.skipClerkApiDelete) {
      try {
        await this.clerkClient.users.deleteUser(userId);
      } catch (err) {
        if (!isClerkNotFoundError(err)) {
          throw err;
        }
      }
    }

    return {
      ok: true,
      deletedDocumentCount: deletionSummary.deletedDocumentCount,
      storageCleanupQueued: deletionSummary.storageKeysCount > 0,
      message:
        deletionSummary.storageKeysCount > 0
          ? "Account deleted and private storage cleanup queued."
          : "Account and all associated records deleted permanently.",
    };
  }
}
