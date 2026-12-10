import { Router } from "express";
import type { HealthLiveResponse, HealthReadyResponse } from "@virallens/shared";
import type { DatabaseHealth } from "../../lib/db.js";
import { asyncHandler } from "../../middleware/async-handler.js";

export interface HealthRouterDeps {
  checkReadiness: () => Promise<DatabaseHealth>;
}

export function createHealthRouter(deps: HealthRouterDeps): Router {
  const router = Router();

  const sendLive = (
    _req: unknown,
    res: { status: (code: number) => { json: (body: HealthLiveResponse) => void } }
  ) => {
    res.status(200).json({
      status: "ok",
      service: "virallens-api",
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
    });
  };

  router.get("/", sendLive);
  router.get("/live", sendLive);

  router.get(
    "/ready",
    asyncHandler(async (_req, res) => {
      const checks = await deps.checkReadiness();
      const isReady = checks.postgres === "up" && checks.pgvector === "up";
      const body: HealthReadyResponse = {
        status: isReady ? "ok" : "degraded",
        service: "virallens-api",
        timestamp: new Date().toISOString(),
        uptimeSeconds: Math.floor(process.uptime()),
        checks,
      };
      res.status(isReady ? 200 : 503).json(body);
    })
  );

  return router;
}
