import type { ClerkClient } from "@clerk/express";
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
import { createCsrfOriginMiddleware, parseAllowedOrigins } from "./middleware/csrf.js";
import { createErrorHandler } from "./middleware/error-handler.js";
import { requestIdMiddleware } from "./middleware/request-id.js";
import { createRequireAuthMiddleware } from "./middleware/require-auth.js";
import { AuthRepository, type ClerkProfileResolver } from "./modules/auth/auth.repo.js";
import { createAuthRouter } from "./modules/auth/auth.routes.js";
import { AuthService } from "./modules/auth/auth.service.js";
import { createClerkWebhookRouter } from "./modules/auth/webhook.routes.js";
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
  trustProxy?: number | boolean;
  logger: pino.Logger;
  checkReadiness: () => Promise<DatabaseHealth>;
  pool?: Pool;
  auth?: {
    clerkPublishableKey: string;
    clerkSecretKey: string;
    clerkJwtKey?: string;
    clerkWebhookSecret?: string;
    clerkClient?: ClerkClient;
    resolveClerkProfile?: ClerkProfileResolver;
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
  const allowedOrigins = parseAllowedOrigins(options.corsOrigin);
  const allowedOriginSet = new Set(allowedOrigins);

  app.disable("x-powered-by");
  if (
    options.trustProxy !== undefined &&
    options.trustProxy !== false &&
    options.trustProxy !== 0
  ) {
    app.set("trust proxy", options.trustProxy);
  }
  app.use(requestIdMiddleware);
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: "same-site" },
    })
  );
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || allowedOriginSet.has(origin)) {
          callback(null, true);
          return;
        }
        callback(new ForbiddenError("Origin not allowed by CORS.", "CORS_ORIGIN_FORBIDDEN"));
      },
      credentials: true,
      allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With"],
    })
  );
  app.use(
    pinoHttp.default({
      logger: options.logger,
      customProps: (req) => ({ requestId: req.requestId }),
    })
  );
  app.use(cookieParser());

  let sharedAuthService: AuthService | null = null;
  let sharedDeletionService: DeletionService | null = null;
  if (options.pool && options.auth) {
    const deletionRepo = new DeletionRepository(options.pool);
    sharedDeletionService = new DeletionService(deletionRepo);
    const authRepo = new AuthRepository(options.pool);
    sharedAuthService = new AuthService(authRepo, sharedDeletionService, {
      clerkPublishableKey: options.auth.clerkPublishableKey,
      clerkSecretKey: options.auth.clerkSecretKey,
      clerkJwtKey: options.auth.clerkJwtKey,
      clerkClient: options.auth.clerkClient,
      resolveClerkProfile: options.auth.resolveClerkProfile,
    });

    // Svix requires raw unparsed JSON bytes before express.json() runs
    app.use(
      "/api/webhooks",
      express.raw({ type: "application/json", limit: "1mb" }),
      createClerkWebhookRouter({
        webhookSecret: options.auth.clerkWebhookSecret,
        authService: sharedAuthService,
        logger: options.logger,
      })
    );
  }

  app.use(express.json({ limit: "1mb" }));

  const globalLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
  });
  app.use("/api", globalLimiter);

  const healthRouter = createHealthRouter({ checkReadiness: options.checkReadiness });
  app.use("/health", healthRouter);
  app.use(healthRouter);

  app.use(createCsrfOriginMiddleware(allowedOrigins));

  if (options.pool && options.auth && sharedAuthService && sharedDeletionService) {
    const requireAuth = createRequireAuthMiddleware({
      clerkSecretKey: options.auth.clerkSecretKey,
      clerkJwtKey: options.auth.clerkJwtKey,
      authorizedParties: allowedOrigins,
      authService: sharedAuthService,
      logger: options.logger,
    });

    app.use(
      "/api/auth",
      createAuthRouter({
        authService: sharedAuthService,
        requireAuth,
      })
    );

    if (options.documents) {
      const documentsRepo = new DocumentsRepository(options.pool);
      const ingestionRepo = new IngestionRepository(options.pool);
      const indexingRepo = new IndexingRepository(options.pool);
      const deletionService = sharedDeletionService;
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
