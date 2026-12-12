import { verifyToken } from "@clerk/express";
import type { NextFunction, Request, RequestHandler, Response } from "express";
import type pino from "pino";
import { UnauthorizedError } from "../lib/errors.js";
import type { AuthService } from "../modules/auth/auth.service.js";

export interface RequireAuthOptions {
  clerkSecretKey: string;
  clerkJwtKey?: string;
  authorizedParties?: string[];
  authService: AuthService;
  logger?: pino.Logger;
}

function extractRequestToken(req: Request): string | null {
  const authHeader = req.header("authorization");
  if (authHeader) {
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    if (match?.[1]) {
      return match[1].trim();
    }
  }

  const cookies = req.cookies as Record<string, unknown> | undefined;
  const sessionCookie = cookies?.__session;
  if (typeof sessionCookie === "string" && sessionCookie.trim().length > 0) {
    return sessionCookie.trim();
  }

  return null;
}

export function createRequireAuthMiddleware(options: RequireAuthOptions): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const token = extractRequestToken(req);
    if (!token) {
      next(new UnauthorizedError("Authentication required.", "UNAUTHORIZED"));
      return;
    }

    void (async () => {
      let subject: string | undefined;
      try {
        const verified = await verifyToken(token, {
          secretKey: options.clerkSecretKey,
          jwtKey: options.clerkJwtKey || undefined,
          clockSkewInMs: 15_000,
          authorizedParties:
            options.authorizedParties && options.authorizedParties.length > 0
              ? options.authorizedParties
              : undefined,
        });
        subject = typeof verified.sub === "string" ? verified.sub.trim() : undefined;
      } catch (err) {
        const reason = err instanceof Error ? err.message : "unknown_verification_error";
        options.logger?.warn(
          { requestId: req.requestId, path: req.path, reason },
          "Clerk session JWT verification rejected"
        );
        next(new UnauthorizedError("Session token is invalid or expired.", "UNAUTHORIZED"));
        return;
      }

      if (!subject) {
        next(new UnauthorizedError("Session token missing subject claim.", "UNAUTHORIZED"));
        return;
      }

      const user = await options.authService.authenticateClerkUser(subject);
      req.user = user;
      req.clerkUserId = subject;
      next();
    })().catch(next);
  };
}
