import type { NextFunction, Request, Response } from "express";
import { ForbiddenError } from "../lib/errors.js";

const STATE_CHANGING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function createCsrfOriginMiddleware(allowedOrigin: string, sessionCookieName: string) {
  const normalizedAllowedOrigin = new URL(allowedOrigin).origin;

  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!STATE_CHANGING_METHODS.has(req.method.toUpperCase())) {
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

    const cookies = req.cookies as Record<string, unknown> | undefined;
    const sessionCookieVal = cookies?.[sessionCookieName];
    const hasSessionCookie = typeof sessionCookieVal === "string" && sessionCookieVal.length > 0;
    const customClientHeader = req.header("x-requested-with");

    if (hasSessionCookie && !customClientHeader) {
      next(
        new ForbiddenError(
          "Missing Origin or CSRF protection header for authenticated mutation.",
          "CSRF_PROTECTION_REQUIRED"
        )
      );
      return;
    }

    next();
  };
}
