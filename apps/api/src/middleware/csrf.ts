import type { NextFunction, Request, Response } from "express";
import { ForbiddenError } from "../lib/errors.js";

const STATE_CHANGING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function createCsrfOriginMiddleware(allowedOrigin: string) {
  const normalizedAllowedOrigin = new URL(allowedOrigin).origin;

  return (req: Request, _res: Response, next: NextFunction): void => {
    if (
      !STATE_CHANGING_METHODS.has(req.method.toUpperCase()) ||
      req.path.startsWith("/api/webhooks/")
    ) {
      next();
      return;
    }

    const originHeader = req.header("origin");
    if (originHeader) {
      if (originHeader !== normalizedAllowedOrigin) {
        next(new ForbiddenError("Cross-origin request rejected.", "CSRF_ORIGIN_MISMATCH"));
        return;
      }
      next();
      return;
    }

    const refererHeader = req.header("referer");
    if (refererHeader) {
      try {
        const refererOrigin = new URL(refererHeader).origin;
        if (refererOrigin !== normalizedAllowedOrigin) {
          next(new ForbiddenError("Cross-origin referer rejected.", "CSRF_ORIGIN_MISMATCH"));
          return;
        }
        next();
        return;
      } catch {
        next(new ForbiddenError("Invalid referer header.", "CSRF_ORIGIN_MISMATCH"));
        return;
      }
    }

    // Bearer-authenticated API requests (non-cookie) are exempt from cookie CSRF, while __session cookie mutations require custom header
    const authHeader = req.header("authorization");
    if (authHeader && /^Bearer\s+.+$/i.test(authHeader)) {
      next();
      return;
    }

    const cookies = req.cookies as Record<string, unknown> | undefined;
    const hasClerkCookie = typeof cookies?.__session === "string" && cookies.__session.length > 0;
    const customClientHeader = req.header("x-requested-with");

    if (hasClerkCookie && !customClientHeader) {
      next(
        new ForbiddenError(
          "Missing Origin or CSRF protection header for cookie-authenticated mutation.",
          "CSRF_PROTECTION_REQUIRED"
        )
      );
      return;
    }

    next();
  };
}
