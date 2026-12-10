import { Router } from "express";
import type { Logger } from "pino";
import { Webhook } from "svix";
import { BadRequestError, UnauthorizedError } from "../../lib/errors.js";
import { asyncHandler } from "../../middleware/async-handler.js";
import type { AuthService } from "./auth.service.js";

export interface ClerkWebhookRouterDeps {
  webhookSecret?: string;
  authService: AuthService;
  logger: Logger;
}

interface ClerkWebhookEmail {
  id: string;
  email_address: string;
  verification?: {
    status?: string;
  } | null;
}

interface ClerkWebhookUserData {
  id?: string;
  first_name?: string | null;
  last_name?: string | null;
  username?: string | null;
  image_url?: string | null;
  primary_email_address_id?: string | null;
  email_addresses?: ClerkWebhookEmail[];
}

interface ClerkWebhookEvent {
  type: string;
  data: ClerkWebhookUserData;
}

export function createClerkWebhookRouter(deps: ClerkWebhookRouterDeps): Router {
  const router = Router();

  router.post(
    "/clerk",
    asyncHandler(async (req, res) => {
      if (!deps.webhookSecret) {
        throw new UnauthorizedError("Clerk webhook secret is not configured.", "WEBHOOK_DISABLED");
      }

      const svixId = req.header("svix-id");
      const svixTimestamp = req.header("svix-timestamp");
      const svixSignature = req.header("svix-signature");

      if (!svixId || !svixTimestamp || !svixSignature) {
        throw new BadRequestError("Missing Svix webhook signature headers.", "INVALID_WEBHOOK");
      }

      const rawBody = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : "";
      if (!rawBody) {
        throw new BadRequestError("Empty webhook payload.", "INVALID_WEBHOOK");
      }

      let event: ClerkWebhookEvent;
      try {
        const wh = new Webhook(deps.webhookSecret);
        wh.verify(rawBody, {
          "svix-id": svixId,
          "svix-timestamp": svixTimestamp,
          "svix-signature": svixSignature,
        });
        event = JSON.parse(rawBody) as ClerkWebhookEvent;
      } catch {
        throw new UnauthorizedError("Invalid webhook signature.", "INVALID_WEBHOOK_SIGNATURE");
      }

      const userId = typeof event.data?.id === "string" ? event.data.id.trim() : "";
      if (!userId) {
        throw new BadRequestError("Webhook event missing user id.", "INVALID_WEBHOOK");
      }

      if (event.type === "user.created" || event.type === "user.updated") {
        const emails = Array.isArray(event.data.email_addresses) ? event.data.email_addresses : [];
        const primary =
          emails.find((e) => e.id === event.data.primary_email_address_id) ?? emails[0];
        const email = primary?.email_address?.trim().toLowerCase();
        if (email) {
          const fullName = [event.data.first_name, event.data.last_name]
            .filter((part): part is string => Boolean(part && part.trim()))
            .join(" ")
            .trim();
          const name = fullName || event.data.username || email.split("@")[0] || "ViralLens User";
          await deps.authService.syncClerkUser({
            id: userId,
            email,
            emailVerified: primary?.verification?.status === "verified",
            name,
            imageUrl: event.data.image_url ?? null,
          });
        } else {
          deps.logger.warn({ eventType: event.type, userId }, "Clerk user webhook missing email");
        }
      } else if (event.type === "user.deleted") {
        await deps.authService.deleteUserAccount(userId, { skipClerkApiDelete: true });
      }

      res.status(200).json({ received: true, type: event.type });
    })
  );

  return router;
}
