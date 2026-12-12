import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Router, type RequestHandler } from "express";
import rateLimit from "express-rate-limit";
import multer from "multer";
import { z } from "zod";
import { DocumentListQuerySchema, type DocumentListQuery } from "@virallens/shared";
import { BadRequestError, NotFoundError, UnauthorizedError } from "../../lib/errors.js";
import { asyncHandler } from "../../middleware/async-handler.js";
import { validateRequest } from "../../middleware/validate.js";
import type { DeletionService } from "../deletion/deletion.service.js";
import type { DocumentsService } from "./documents.service.js";

const DocumentIdParamsSchema = z.object({
  id: z.string().uuid("Invalid document ID."),
});

const VersionRetryParamsSchema = z.object({
  id: z.string().uuid("Invalid document ID."),
  versionId: z.string().uuid("Invalid version ID."),
});

const DeletionJobIdParamsSchema = z.object({
  jobId: z.string().uuid("Invalid deletion job ID."),
});

const DownloadQuerySchema = z.object({
  mode: z.enum(["stream", "url"]).default("stream"),
  versionId: z.string().uuid("Invalid versionId.").optional(),
});

export interface DocumentsRouterDeps {
  documentsService: DocumentsService;
  deletionService?: DeletionService;
  requireAuth: RequestHandler;
  maxUploadBytes: number;
  uploadRateLimitMax: number;
}

function notifyJobEnqueued(): void {
  if (process.env.VIRALLENS_SUPERVISED === "1" && typeof process.send === "function") {
    try {
      process.send({ type: "job_enqueued" });
    } catch {
      // Non-fatal when IPC channel is unavailable
    }
  }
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

  // Register static /deletions routes BEFORE /:id routes so path matching never collides
  router.get(
    "/deletions",
    asyncHandler(async (req, res) => {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      if (!deps.deletionService) {
        res.status(200).json({ jobs: [], total: 0 });
        return;
      }
      const result = await deps.deletionService.listDeletionJobs(req.user.id);
      res.status(200).json(result);
    })
  );

  router.get(
    "/deletions/:jobId",
    validateRequest({ params: DeletionJobIdParamsSchema }),
    asyncHandler(async (req, res) => {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      if (!deps.deletionService) {
        throw new NotFoundError("Deletion job not found.", "DELETION_JOB_NOT_FOUND");
      }
      const { jobId } = req.params as { jobId: string };
      const job = await deps.deletionService.getDeletionJob(req.user.id, jobId);
      res.status(200).json(job);
    })
  );

  router.post(
    "/deletions/:jobId/retry",
    uploadLimiter,
    validateRequest({ params: DeletionJobIdParamsSchema }),
    asyncHandler(async (req, res) => {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      if (!deps.deletionService) {
        throw new NotFoundError("Deletion job not found.", "DELETION_JOB_NOT_FOUND");
      }
      const { jobId } = req.params as { jobId: string };
      const job = await deps.deletionService.retryDeletionJob(req.user.id, jobId);
      notifyJobEnqueued();
      res.status(202).json(job);
    })
  );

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

      notifyJobEnqueued();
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
    "/:id/versions",
    validateRequest({ params: DocumentIdParamsSchema }),
    asyncHandler(async (req, res) => {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const { id } = req.params as { id: string };
      const result = await deps.documentsService.getDocumentVersions(req.user.id, id);
      res.status(200).json(result);
    })
  );

  router.post(
    "/:id/replace",
    uploadLimiter,
    validateRequest({ params: DocumentIdParamsSchema }),
    upload.single("file"),
    asyncHandler(async (req, res) => {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      if (!req.file) {
        throw new BadRequestError("No file provided in multipart field 'file'.", "MISSING_FILE");
      }
      const { id } = req.params as { id: string };
      const result = await deps.documentsService.replaceDocument({
        userId: req.user.id,
        documentId: id,
        tempFilePath: req.file.path,
        originalFilename: req.file.originalname,
        declaredMimeType: req.file.mimetype,
      });
      notifyJobEnqueued();
      res.status(201).json(result);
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
      const { mode, versionId } = req.query as unknown as {
        mode: "stream" | "url";
        versionId?: string;
      };

      if (mode === "url") {
        const signed = await deps.documentsService.getSignedDownloadUrl(req.user.id, id, versionId);
        res.status(200).json(signed);
        return;
      }

      const file = await deps.documentsService.getDownloadStream(req.user.id, id, versionId);
      const safeName = file.originalFilename.replace(/["\\\r\n]/g, "_");
      res.setHeader("Content-Type", file.detectedMimeType);
      res.setHeader("Content-Disposition", `attachment; filename="${safeName}"`);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("X-ViralLens-Version-Id", file.versionId);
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
    "/:id/versions/:versionId/retry",
    uploadLimiter,
    validateRequest({ params: VersionRetryParamsSchema }),
    asyncHandler(async (req, res) => {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const { id, versionId } = req.params as { id: string; versionId: string };
      const result = await deps.documentsService.retryExtraction(req.user.id, id, versionId);
      notifyJobEnqueued();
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
      notifyJobEnqueued();
      res.status(200).json(result);
    })
  );

  router.delete(
    "/:id",
    uploadLimiter,
    validateRequest({ params: DocumentIdParamsSchema }),
    asyncHandler(async (req, res) => {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      if (!deps.deletionService) {
        throw new NotFoundError("Deletion service unavailable.", "DELETION_UNAVAILABLE");
      }
      const { id } = req.params as { id: string };
      const result = await deps.deletionService.requestDocumentDeletion(req.user.id, id);
      notifyJobEnqueued();
      res.status(result.status === "completed" ? 200 : 202).json(result);
    })
  );

  return router;
}
