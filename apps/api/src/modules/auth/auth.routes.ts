import { Router, type RequestHandler } from "express";
import rateLimit from "express-rate-limit";
import {
  LoginRequestSchema,
  RegisterRequestSchema,
  type AuthResponse,
  type LoginRequest,
  type LogoutResponse,
  type RegisterRequest,
} from "@virallens/shared";
import { UnauthorizedError } from "../../lib/errors.js";
import { asyncHandler } from "../../middleware/async-handler.js";
import { validateRequest } from "../../middleware/validate.js";
import type { AuthService } from "./auth.service.js";
import { buildClearSessionCookieOptions, buildSessionCookieOptions } from "./session.service.js";

export interface AuthRouterDeps {
  authService: AuthService;
  requireAuth: RequestHandler;
  cookieName: string;
  isProduction: boolean;
  rateLimitWindowMs: number;
  rateLimitMax: number;
}

export function createAuthRouter(deps: AuthRouterDeps): Router {
  const router = Router();

  const authRateLimiter = rateLimit({
    windowMs: deps.rateLimitWindowMs,
    max: deps.rateLimitMax,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => {
      res.status(429).json({
        error: {
          code: "RATE_LIMIT_EXCEEDED",
          message: "Too many authentication attempts. Please try again later.",
          requestId: req.requestId || "req_unknown",
        },
      });
    },
  });

  const getExistingCookieToken = (
    cookies: Record<string, unknown> | undefined
  ): string | undefined => {
    const val = cookies?.[deps.cookieName];
    return typeof val === "string" && val.length > 0 ? val : undefined;
  };

  router.post(
    "/register",
    authRateLimiter,
    validateRequest({ body: RegisterRequestSchema }),
    asyncHandler(async (req, res) => {
      const body = req.body as RegisterRequest;
      const existingToken = getExistingCookieToken(
        req.cookies as Record<string, unknown> | undefined
      );
      const issued = await deps.authService.register(body, existingToken);

      res.cookie(
        deps.cookieName,
        issued.rawToken,
        buildSessionCookieOptions(deps.isProduction, issued.expiresAt)
      );
      const response: AuthResponse = { user: issued.user };
      res.status(201).json(response);
    })
  );

  router.post(
    "/login",
    authRateLimiter,
    validateRequest({ body: LoginRequestSchema }),
    asyncHandler(async (req, res) => {
      const body = req.body as LoginRequest;
      const existingToken = getExistingCookieToken(
        req.cookies as Record<string, unknown> | undefined
      );
      const issued = await deps.authService.login(body, existingToken);

      res.cookie(
        deps.cookieName,
        issued.rawToken,
        buildSessionCookieOptions(deps.isProduction, issued.expiresAt)
      );
      const response: AuthResponse = { user: issued.user };
      res.status(200).json(response);
    })
  );

  router.post(
    "/logout",
    deps.requireAuth,
    asyncHandler(async (req, res) => {
      if (!req.user || !req.sessionId) {
        throw new UnauthorizedError();
      }
      await deps.authService.logout(req.sessionId, req.user.id);
      res.clearCookie(deps.cookieName, buildClearSessionCookieOptions(deps.isProduction));
      const response: LogoutResponse = { ok: true };
      res.status(200).json(response);
    })
  );

  router.post(
    "/logout-all",
    deps.requireAuth,
    asyncHandler(async (req, res) => {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const revokedCount = await deps.authService.logoutAll(req.user.id);
      res.clearCookie(deps.cookieName, buildClearSessionCookieOptions(deps.isProduction));
      const response: LogoutResponse = { ok: true, revokedCount };
      res.status(200).json(response);
    })
  );

  router.get("/me", deps.requireAuth, (req, res) => {
    if (!req.user) {
      throw new UnauthorizedError();
    }
    const response: AuthResponse = { user: req.user };
    res.status(200).json(response);
  });

  return router;
}
