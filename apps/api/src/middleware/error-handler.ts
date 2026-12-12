import { S3ServiceException } from "@aws-sdk/client-s3";
import type { NextFunction, Request, Response } from "express";
import { MulterError } from "multer";
import type pino from "pino";
import { ZodError } from "zod";
import type { ApiErrorEnvelope } from "@virallens/shared";
import { AppError } from "../lib/errors.js";
import { EmbeddingProviderError } from "../modules/embeddings/embedding-utils.js";
import { LlmProviderError } from "../modules/llm/llm-utils.js";
import { toStorageServiceError } from "../modules/storage/s3-storage.service.js";

export function createErrorHandler(logger: pino.Logger) {
  return (err: unknown, req: Request, res: Response, _next: NextFunction): void => {
    const requestId = req.requestId || "req_unknown";

    if (err instanceof MulterError) {
      const status = err.code === "LIMIT_FILE_SIZE" ? 413 : 400;
      const code = err.code === "LIMIT_FILE_SIZE" ? "FILE_TOO_LARGE" : "UPLOAD_ERROR";
      const message =
        err.code === "LIMIT_FILE_SIZE"
          ? "Uploaded file exceeds the maximum allowed upload size."
          : err.message;
      const payload: ApiErrorEnvelope = {
        error: { code, message, requestId },
      };
      logger.warn({ code, statusCode: status, requestId }, message);
      res.status(status).json(payload);
      return;
    }

    if (err instanceof AppError) {
      const payload: ApiErrorEnvelope = {
        error: {
          code: err.code,
          message: err.message,
          requestId,
          ...(err.details ? { details: err.details } : {}),
        },
      };
      if (err.statusCode >= 500) {
        logger.error({ err, requestId }, "Application error");
      } else {
        logger.warn({ code: err.code, statusCode: err.statusCode, requestId }, err.message);
      }
      res.status(err.statusCode).json(payload);
      return;
    }

    if (err instanceof LlmProviderError || err instanceof EmbeddingProviderError) {
      const status =
        err instanceof LlmProviderError && err.timedOut
          ? 504
          : err.notConfigured || err.retryable
            ? 503
            : 502;
      const payload: ApiErrorEnvelope = {
        error: {
          code: err.code,
          message: err.message,
          requestId,
        },
      };
      logger.warn({ code: err.code, statusCode: status, requestId }, err.message);
      res.status(status).json(payload);
      return;
    }

    if (err instanceof S3ServiceException) {
      const storageErr = err as S3ServiceException & { Code?: string };
      const mapped = toStorageServiceError(err);
      logger.error(
        {
          code: mapped.code,
          s3ErrorName: err.name,
          s3ErrorCode: storageErr.Code ?? null,
          s3HttpStatus: err.$metadata?.httpStatusCode ?? null,
          requestId,
          path: req.path,
          method: req.method,
        },
        "Object storage request failed"
      );
      const payload: ApiErrorEnvelope = {
        error: {
          code: mapped.code,
          message: mapped.message,
          requestId,
        },
      };
      res.status(mapped.statusCode).json(payload);
      return;
    }

    if (err instanceof ZodError) {
      const payload: ApiErrorEnvelope = {
        error: {
          code: "VALIDATION_ERROR",
          message: "Request validation failed.",
          requestId,
          details: err.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        },
      };
      res.status(400).json(payload);
      return;
    }

    logger.error({ err, requestId, path: req.path, method: req.method }, "Unhandled server error");
    const payload: ApiErrorEnvelope = {
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "Internal server error.",
        requestId,
      },
    };
    res.status(500).json(payload);
  };
}
