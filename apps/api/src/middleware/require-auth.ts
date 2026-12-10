import type { NextFunction, Request, RequestHandler, Response } from "express";
import { UnauthorizedError } from "../lib/errors.js";
import type { AuthService } from "../modules/auth/auth.service.js";
import { buildClearSessionCookieOptions } from "../modules/auth/session.service.js";

export interface RequireAuthOptions {
  cookieName: string;
  isProduction: boolean;
  authService: AuthService;
}

export function createRequireAuthMiddleware(options: RequireAuthOptions): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const cookies = req.cookies as Record<string, unknown> | undefined;
    const rawToken = cookies?.[options.cookieName];

    if (typeof rawToken !== "string" || rawToken.length === 0) {
      next(new UnauthorizedError("Authentication required.", "UNAUTHORIZED"));
      return;
    }

    void options.authService
      .authenticateSession(rawToken)
      .then((verified) => {
        if (!verified) {
          res.clearCookie(options.cookieName, buildClearSessionCookieOptions(options.isProduction));
          next(new UnauthorizedError("Session is invalid or expired.", "UNAUTHORIZED"));
          return;
        }
        req.user = verified.user;
        req.sessionId = verified.sessionId;
        next();
      })
      .catch(next);
  };
}
