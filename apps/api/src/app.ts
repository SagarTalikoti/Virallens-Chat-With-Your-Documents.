import cookieParser from "cookie-parser";
import cors from "cors";
import express, { type Express } from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import pinoHttp from "pino-http";
import type pino from "pino";
import type { Pool } from "pg";
import type { DatabaseHealth } from "./lib/db.js";
import type { EmbeddingProvider, LlmProvider } from "./lib/ai/types.js";
import { ForbiddenError, NotFoundError } from "./lib/errors.js";
import { createCsrfOriginMiddleware } from "./middleware/csrf.js";
import { createErrorHandler } from "./middleware/error-handler.js";
import { requestIdMiddleware } from "./middleware/request-id.js";
import { createRequireAuthMiddleware } from "./middleware/require-auth.js";
import { AuthRepository } from "./modules/auth/auth.repo.js";
import { createAuthRouter } from "./modules/auth/auth.routes.js";
import { AuthService } from "./modules/auth/auth.service.js";
import { CitationsRepository } from "./modules/citations/citations.repo.js";
import { createCitationsRouter } from "./modules/citations/citations.routes.js";
import { CitationsService } from "./modules/citations/citations.service.js";
import { DeletionRepository } from "./modules/deletion/deletion.repo.js";
import { DeletionService } from "./modules/deletion/deletion.service.js";
import { DocumentsRepository } from "./modules/documents/documents.repo.js";
import { createDocumentsRouter } from "./modules/documents/documents.routes.js";
import { DocumentsService } from "./modules/documents/documents.service.js";
import { createHealthRouter } from "./modules/health/health.routes.js";
import { IndexingRepository } from "./modules/indexing/indexing.repo.js";
import { IngestionRepository } from "./modules/ingestion/ingestion.repo.js";
import { RagRepository } from "./modules/rag/rag.repo.js";
import { createRagRouter } from "./modules/rag/rag.routes.js";
import { RagService } from "./modules/rag/rag.service.js";
import { HeuristicLexicalReranker } from "./modules/retrieval/reranker.js";
import { RetrievalRepository } from "./modules/retrieval/retrieval.repo.js";
import { HybridRetrievalService } from "./modules/retrieval/retrieval.service.js";
import type {
  HybridRetrievalConfig,
  RerankerProvider,
} from "./modules/retrieval/retrieval.types.js";
import type { StorageProvider } from "./modules/storage/storage.types.js";
import type { FileInspectionLimits } from "./modules/uploads/file-inspector.js";

export interface CreateAppOptions {
  corsOrigin: string;
  logger: pino.Logger;
  checkReadiness: () => Promise<DatabaseHealth>;
  pool?: Pool;
  auth?: {
    sessionSecret: string;
    cookieName: string;
    sessionTtlHours: number;
    isProduction: boolean;
    rateLimitWindowMs: number;
    rateLimitMax: number;
  };
  documents?: {
    storage: StorageProvider;
    limits: FileInspectionLimits;
    signedUrlTtlSeconds: number;
    uploadRateLimitMax: number;
  };
  rag?: {
    embeddingProvider: EmbeddingProvider;
    llmProvider: LlmProvider;
    reranker?: RerankerProvider | null;
    retrievalConfig: HybridRetrievalConfig;
    ragRateLimitMax: number;
  };
}

export function createApp(options: CreateAppOptions): Express {
  const app = express();
  const allowedOrigin = new URL(options.corsOrigin).origin;
  const cookieName = options.auth?.cookieName ?? "virallens_session";

  app.disable("x-powered-by");
  app.use(requestIdMiddleware);
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: "same-site" },
    })
  );
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || origin === allowedOrigin) {
          callback(null, true);
          return;
        }
        callback(new ForbiddenError("Origin not allowed by CORS.", "CORS_ORIGIN_FORBIDDEN"));
      },
      credentials: true,
    })
  );
  app.use(
    pinoHttp.default({
      logger: options.logger,
      customProps: (req) => ({ requestId: req.requestId }),
    })
  );
  app.use(cookieParser());
  app.use(express.json({ limit: "1mb" }));

  const globalLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
  });
  app.use("/api", globalLimiter);

  app.use("/health", createHealthRouter({ checkReadiness: options.checkReadiness }));

  app.use(createCsrfOriginMiddleware(allowedOrigin, cookieName));

  if (options.pool && options.auth) {
    const authRepo = new AuthRepository(options.pool);
    const authService = new AuthService(authRepo, {
      sessionSecret: options.auth.sessionSecret,
      sessionTtlHours: options.auth.sessionTtlHours,
    });
    const requireAuth = createRequireAuthMiddleware({
      cookieName: options.auth.cookieName,
      isProduction: options.auth.isProduction,
      authService,
    });

    app.use(
      "/auth",
      createAuthRouter({
        authService,
        requireAuth,
        cookieName: options.auth.cookieName,
        isProduction: options.auth.isProduction,
        rateLimitWindowMs: options.auth.rateLimitWindowMs,
        rateLimitMax: options.auth.rateLimitMax,
      })
    );

    if (options.documents) {
      const documentsRepo = new DocumentsRepository(options.pool);
      const ingestionRepo = new IngestionRepository(options.pool);
      const indexingRepo = new IndexingRepository(options.pool);
      const deletionRepo = new DeletionRepository(options.pool);
      const deletionService = new DeletionService(deletionRepo);
      const documentsService = new DocumentsService(
        documentsRepo,
        options.documents.storage,
        options.documents.limits,
        options.documents.signedUrlTtlSeconds,
        ingestionRepo,
        indexingRepo
      );

      app.use(
        "/api/documents",
        createDocumentsRouter({
          documentsService,
          deletionService,
          requireAuth,
          maxUploadBytes: options.documents.limits.maxUploadBytes,
          uploadRateLimitMax: options.documents.uploadRateLimitMax,
        })
      );

      const citationsRepo = new CitationsRepository(options.pool);
      const citationsService = new CitationsService(citationsRepo, options.documents.storage);
      app.use(
        "/api",
        createCitationsRouter({
          citationsService,
          requireAuth,
        })
      );
    }

    if (options.rag) {
      const retrievalRepo = new RetrievalRepository(options.pool);
      const retrievalService = new HybridRetrievalService(
        retrievalRepo,
        options.rag.embeddingProvider,
        options.rag.reranker ?? new HeuristicLexicalReranker(),
        options.logger,
        options.rag.retrievalConfig
      );
      const ragRepo = new RagRepository(options.pool);
      const ragService = new RagService(
        ragRepo,
        retrievalService,
        options.rag.llmProvider,
        options.logger
      );

      app.use(
        "/api",
        createRagRouter({
          ragService,
          requireAuth,
          ragRateLimitMax: options.rag.ragRateLimitMax,
        })
      );
    }
  }

  app.use((_req, _res, next) => {
    next(new NotFoundError("Route not found.", "ROUTE_NOT_FOUND"));
  });

  app.use(createErrorHandler(options.logger));

  return app;
}
