import crypto from "node:crypto";
import { Webhook } from "svix";
import type { ClerkUserProfile } from "../modules/auth/auth.repo.js";

export interface ClerkTestKeyPair {
  privateKeyPem: string;
  publicKeyPem: string;
}

export function createClerkTestKeyPair(): ClerkTestKeyPair {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  return { privateKeyPem: privateKey, publicKeyPem: publicKey };
}

export function signClerkTestJwt(
  keyPair: ClerkTestKeyPair,
  options: {
    userId: string;
    issuer?: string;
    authorizedParty?: string | null;
    expiresInSeconds?: number;
    sessionId?: string;
  }
): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const exp = nowSec + (options.expiresInSeconds ?? 3600);
  const header = Buffer.from(
    JSON.stringify({
      alg: "RS256",
      typ: "JWT",
      cat: "cl_B7d4PD111AAA",
      kid: "test-clerk-key-1",
    })
  ).toString("base64url");

  const payloadObj: Record<string, unknown> = {
    sub: options.userId,
    sid: options.sessionId ?? `sess_${crypto.randomBytes(6).toString("hex")}`,
    iat: nowSec - 5,
    nbf: nowSec - 5,
    exp,
    iss: options.issuer ?? "https://clerk.example.com",
  };
  const azp =
    options.authorizedParty === undefined ? "http://localhost:3000" : options.authorizedParty;
  if (azp) {
    payloadObj.azp = azp;
  }

  const payload = Buffer.from(JSON.stringify(payloadObj)).toString("base64url");
  const signingInput = `${header}.${payload}`;
  const sig = crypto.sign("RSA-SHA256", Buffer.from(signingInput, "utf8"), keyPair.privateKeyPem);
  return `${signingInput}.${sig.toString("base64url")}`;
}

export function createStaticProfileResolver(
  profiles: Record<string, ClerkUserProfile>
): (userId: string) => Promise<ClerkUserProfile | null> {
  return (userId: string) => Promise.resolve(profiles[userId] ?? null);
}

export function signClerkWebhookPayload(
  payload: unknown,
  secret: string
): {
  rawBody: string;
  headers: Record<string, string>;
} {
  const rawBody = JSON.stringify(payload);
  const msgId = `msg_${crypto.randomBytes(8).toString("hex")}`;
  const timestamp = new Date();
  const wh = new Webhook(secret);
  const signature = wh.sign(msgId, timestamp, rawBody);
  return {
    rawBody,
    headers: {
      "svix-id": msgId,
      "svix-timestamp": String(Math.floor(timestamp.getTime() / 1000)),
      "svix-signature": signature,
    },
  };
}
