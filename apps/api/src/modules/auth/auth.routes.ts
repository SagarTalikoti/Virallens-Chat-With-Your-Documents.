import { Router, type RequestHandler } from "express";
import { AuthResponseSchema, DeleteAccountResponseSchema } from "@virallens/shared";
import { UnauthorizedError } from "../../lib/errors.js";
import { asyncHandler } from "../../middleware/async-handler.js";
import type { AuthService } from "./auth.service.js";

export interface AuthRouterDeps {
  authService: AuthService;
  requireAuth: RequestHandler;
}

export function createAuthRouter(deps: AuthRouterDeps): Router {
  const router = Router();

  router.get("/me", deps.requireAuth, (req, res) => {
    if (!req.user) {
      throw new UnauthorizedError();
    }
    const response = AuthResponseSchema.parse({ user: req.user });
    res.status(200).json(response);
  });

  router.delete(
    "/account",
    deps.requireAuth,
    asyncHandler(async (req, res) => {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const result = await deps.authService.deleteUserAccount(req.user.id);
      const response = DeleteAccountResponseSchema.parse(result);
      res.status(200).json(response);
    })
  );

  return router;
}
