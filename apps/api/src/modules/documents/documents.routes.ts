import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Router, type RequestHandler } from "express";
import rateLimit from "express-rate-limit";
import multer from "multer";
import { z } from "zod";
import { DocumentListQuerySchema, type DocumentListQuery } from "@virallens/shared";
import { BadRequestError, UnauthorizedError } from "../../lib/errors.js";
import { asyncHandler } from "../../middleware/async-handler.js";
import { validateRequest } from "../../middleware/validate.js";
import type { DocumentsService } from "./documents.service.js";

const DocumentIdParamsSchema = z.object({
  id: z.string().uuid("Invalid document ID."),
});

const DownloadQuerySchema = z.object({
  mode: z.enum(["stream", "url"]).default("stream"),
});

export interface DocumentsRouterDeps {
  documentsService: DocumentsService;
  requireAuth: RequestHandler;
  maxUploadBytes: number;
  uploadRateLimitMax: number;
}

export function createDocumentsRouter(deps: DocumentsRouterDeps): Router {
  const router = Router();
  const uploadTempDir = path.join(os.tmpdir(), "virallens-uploads");
  fs.mkdirSync(uploadTempDir, { recursive: true });

  const upload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, uploadTempDir),
      filename: (_req, _file, cb) => cb(null, `${crypto.randomUUID()}.upload`),
    }),
    limits: {
      fileSize: deps.maxUploadBytes,
      files: 1,
    },
  });

  const uploadLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: deps.uploadRateLimitMax,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => {
      res.status(429).json({
        error: {
          code: "RATE_LIMIT_EXCEEDED",
          message: "Upload rate limit exceeded. Please wait before uploading more files.",
          requestId: req.requestId || "req_unknown",
        },
      });
    },
  });

  router.use(deps.requireAuth);

  router.post(
    "/upload",
    uploadLimiter,
    upload.single("file"),
    asyncHandler(async (req, res) => {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      if (!req.file) {
        throw new BadRequestError("No file provided in multipart field 'file'.", "MISSING_FILE");
      }

      const bodyObj = req.body as Record<string, unknown> | undefined;
      const customTitle =
        typeof bodyObj?.title === "string" && bodyObj.title.trim().length > 0
          ? bodyObj.title.trim()
          : undefined;

      const result = await deps.documentsService.uploadDocument({
        userId: req.user.id,
        tempFilePath: req.file.path,
        originalFilename: req.file.originalname,
        declaredMimeType: req.file.mimetype,
        title: customTitle,
      });

      res.status(201).json(result);
    })
  );

  router.get(
    "/",
    validateRequest({ query: DocumentListQuerySchema }),
    asyncHandler(async (req, res) => {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const query = req.query as unknown as DocumentListQuery;
      const result = await deps.documentsService.listDocuments(req.user.id, query);
      res.status(200).json(result);
    })
  );

  router.get(
    "/:id",
    validateRequest({ params: DocumentIdParamsSchema }),
    asyncHandler(async (req, res) => {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const { id } = req.params as { id: string };
      const result = await deps.documentsService.getDocumentDetail(req.user.id, id);
      res.status(200).json(result);
    })
  );

  router.get(
    "/:id/status",
    validateRequest({ params: DocumentIdParamsSchema }),
    asyncHandler(async (req, res) => {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const { id } = req.params as { id: string };
      const result = await deps.documentsService.getDocumentStatus(req.user.id, id);
      res.status(200).json(result);
    })
  );

  router.get(
    "/:id/download",
    validateRequest({ params: DocumentIdParamsSchema, query: DownloadQuerySchema }),
    asyncHandler(async (req, res) => {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const { id } = req.params as { id: string };
      const { mode } = req.query as unknown as { mode: "stream" | "url" };

      if (mode === "url") {
        const signed = await deps.documentsService.getSignedDownloadUrl(req.user.id, id);
        res.status(200).json(signed);
        return;
      }

      const file = await deps.documentsService.getDownloadStream(req.user.id, id);
      const safeName = file.originalFilename.replace(/["\\\r\n]/g, "_");
      res.setHeader("Content-Type", file.detectedMimeType);
      res.setHeader("Content-Disposition", `attachment; filename="${safeName}"`);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cache-Control", "private, no-store");
      if (file.fileSizeBytes > 0) {
        res.setHeader("Content-Length", String(file.fileSizeBytes));
      }
      file.stream.pipe(res);
    })
  );

  router.get(
    "/:id/units",
    validateRequest({ params: DocumentIdParamsSchema }),
    asyncHandler(async (req, res) => {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const { id } = req.params as { id: string };
      const result = await deps.documentsService.getExtractedUnits(req.user.id, id);
      res.status(200).json(result);
    })
  );

  router.get(
    "/:id/chunks",
    validateRequest({ params: DocumentIdParamsSchema }),
    asyncHandler(async (req, res) => {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const { id } = req.params as { id: string };
      const result = await deps.documentsService.getDocumentChunks(req.user.id, id);
      res.status(200).json(result);
    })
  );

  router.post(
    "/:id/retry",
    uploadLimiter,
    validateRequest({ params: DocumentIdParamsSchema }),
    asyncHandler(async (req, res) => {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const { id } = req.params as { id: string };
      const result = await deps.documentsService.retryExtraction(req.user.id, id);
      res.status(200).json(result);
    })
  );

  return router;
}
