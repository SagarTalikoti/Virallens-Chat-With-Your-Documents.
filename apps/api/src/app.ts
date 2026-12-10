import cors from "cors";
import express, { type Express } from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import pinoHttp from "pino-http";
import type pino from "pino";
import type { DatabaseHealth } from "./lib/db.js";
import { NotFoundError } from "./lib/errors.js";
import { createErrorHandler } from "./middleware/error-handler.js";
import { requestIdMiddleware } from "./middleware/request-id.js";
import { createHealthRouter } from "./modules/health/health.routes.js";

export interface CreateAppOptions {
  corsOrigin: string;
  logger: pino.Logger;
  checkReadiness: () => Promise<DatabaseHealth>;
}

export function createApp(options: CreateAppOptions): Express {
  const app = express();

  app.disable("x-powered-by");
  app.use(requestIdMiddleware);
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: "same-site" },
    })
  );
  app.use(
    cors({
      origin: options.corsOrigin,
      credentials: true,
    })
  );
  app.use(
    pinoHttp.default({
      logger: options.logger,
      customProps: (req) => ({ requestId: req.requestId }),
    })
  );
  app.use(express.json({ limit: "1mb" }));

  const globalLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
  });
  app.use("/api", globalLimiter);

  app.use("/health", createHealthRouter({ checkReadiness: options.checkReadiness }));

  app.use((_req, _res, next) => {
    next(new NotFoundError("Route not found.", "ROUTE_NOT_FOUND"));
  });

  app.use(createErrorHandler(options.logger));

  return app;
}
