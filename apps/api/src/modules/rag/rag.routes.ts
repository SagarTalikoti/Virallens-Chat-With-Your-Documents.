import {
  RagAskRequestSchema,
  RetrievalQueryRequestSchema,
  type RagAskRequest,
  type RetrievalQueryRequest,
} from "@virallens/shared";
import { Router, type RequestHandler } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { UnauthorizedError } from "../../lib/errors.js";
import { asyncHandler } from "../../middleware/async-handler.js";
import { validateRequest } from "../../middleware/validate.js";
import type { RagService } from "./rag.service.js";

const ConversationParamsSchema = z.object({
  id: z.string().uuid("Invalid conversation ID."),
});

export interface RagRouterDeps {
  ragService: RagService;
  requireAuth: RequestHandler;
  ragRateLimitMax: number;
}

export function createRagRouter(deps: RagRouterDeps): Router {
  const router = Router();

  const ragLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: deps.ragRateLimitMax,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => {
      res.status(429).json({
        error: {
          code: "RATE_LIMIT_EXCEEDED",
          message: "Question rate limit exceeded. Please wait before sending more queries.",
          requestId: req.requestId || "req_unknown",
        },
      });
    },
  });

  router.use(deps.requireAuth);

  router.post(
    "/rag/retrieve",
    ragLimiter,
    validateRequest({ body: RetrievalQueryRequestSchema }),
    asyncHandler(async (req, res) => {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const body = req.body as RetrievalQueryRequest;
      const result = await deps.ragService.retrieveEvidence(req.user.id, body);
      res.status(200).json(result);
    })
  );

  router.post(
    "/rag/ask",
    ragLimiter,
    validateRequest({ body: RagAskRequestSchema }),
    asyncHandler(async (req, res) => {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const body = req.body as RagAskRequest;
      const result = await deps.ragService.askQuestion(req.user.id, body);
      res.status(200).json(result);
    })
  );

  router.get(
    "/conversations",
    asyncHandler(async (req, res) => {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const result = await deps.ragService.listConversations(req.user.id);
      res.status(200).json(result);
    })
  );

  router.get(
    "/conversations/:id",
    validateRequest({ params: ConversationParamsSchema }),
    asyncHandler(async (req, res) => {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const { id } = req.params as { id: string };
      const result = await deps.ragService.getConversationDetail(req.user.id, id);
      res.status(200).json(result);
    })
  );

  return router;
}
