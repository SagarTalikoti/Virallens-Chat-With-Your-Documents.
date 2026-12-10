import { VerifyCitationRequestSchema, type VerifyCitationRequest } from "@virallens/shared";
import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { UnauthorizedError } from "../../lib/errors.js";
import { asyncHandler } from "../../middleware/async-handler.js";
import { validateRequest } from "../../middleware/validate.js";
import type { CitationsService } from "./citations.service.js";

const CitationIdParamsSchema = z.object({
  id: z.string().uuid("Invalid citation ID."),
});

const MessageIdParamsSchema = z.object({
  messageId: z.string().uuid("Invalid message ID."),
});

const DocumentIdParamsSchema = z.object({
  id: z.string().uuid("Invalid document ID."),
});

const VersionQuerySchema = z.object({
  versionId: z.string().uuid("Invalid versionId.").optional(),
});

export interface CitationsRouterDeps {
  citationsService: CitationsService;
  requireAuth: RequestHandler;
}

export function createCitationsRouter(deps: CitationsRouterDeps): Router {
  const router = Router();
  router.use(deps.requireAuth);

  router.get(
    "/citations/:id",
    validateRequest({ params: CitationIdParamsSchema }),
    asyncHandler(async (req, res) => {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const { id } = req.params as { id: string };
      const detail = await deps.citationsService.getVerifiedCitation(req.user.id, id);
      res.status(200).json(detail);
    })
  );

  router.post(
    "/citations/verify",
    validateRequest({ body: VerifyCitationRequestSchema }),
    asyncHandler(async (req, res) => {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const body = req.body as VerifyCitationRequest;
      const result = await deps.citationsService.verifyChunkCitation(req.user.id, body);
      res.status(200).json(result);
    })
  );

  router.get(
    "/messages/:messageId/citations",
    validateRequest({ params: MessageIdParamsSchema }),
    asyncHandler(async (req, res) => {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const { messageId } = req.params as { messageId: string };
      const result = await deps.citationsService.getMessageCitations(req.user.id, messageId);
      res.status(200).json(result);
    })
  );

  router.get(
    "/documents/:id/preview",
    validateRequest({ params: DocumentIdParamsSchema, query: VersionQuerySchema }),
    asyncHandler(async (req, res) => {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const { id } = req.params as { id: string };
      const { versionId } = req.query as { versionId?: string };
      const preview = await deps.citationsService.getDocumentPreview(req.user.id, id, versionId);
      res.status(200).json(preview);
    })
  );

  router.get(
    "/documents/:id/content",
    validateRequest({ params: DocumentIdParamsSchema, query: VersionQuerySchema }),
    asyncHandler(async (req, res) => {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const { id } = req.params as { id: string };
      const { versionId } = req.query as { versionId?: string };
      const file = await deps.citationsService.getSafeInlineContentStream(
        req.user.id,
        id,
        versionId
      );

      const safeName = file.originalFilename.replace(/["\\\r\n]/g, "_");
      res.setHeader("Content-Type", file.detectedMimeType);
      res.setHeader("Content-Disposition", `inline; filename="${safeName}"`);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'");
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("X-ViralLens-Version-Id", file.versionId);
      res.setHeader("X-ViralLens-Is-Active", String(file.isActiveVersion));
      if (file.fileSizeBytes > 0) {
        res.setHeader("Content-Length", String(file.fileSizeBytes));
      }
      file.stream.pipe(res);
    })
  );

  return router;
}
