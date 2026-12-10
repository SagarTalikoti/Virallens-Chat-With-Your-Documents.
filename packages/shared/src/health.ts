import { z } from "zod";

export const HealthCheckStatusSchema = z.enum(["up", "down", "unconfigured"]);

export const HealthLiveResponseSchema = z.object({
  status: z.literal("ok"),
  service: z.string(),
  timestamp: z.string(),
  uptimeSeconds: z.number(),
});

export const HealthReadyResponseSchema = z.object({
  status: z.enum(["ok", "degraded"]),
  service: z.string(),
  timestamp: z.string(),
  uptimeSeconds: z.number(),
  checks: z.object({
    postgres: HealthCheckStatusSchema,
    pgvector: HealthCheckStatusSchema,
  }),
});

export type HealthLiveResponse = z.infer<typeof HealthLiveResponseSchema>;
export type HealthReadyResponse = z.infer<typeof HealthReadyResponseSchema>;
