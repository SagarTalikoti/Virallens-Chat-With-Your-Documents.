import crypto from "node:crypto";
import type { CookieOptions } from "express";

export interface SessionCookieConfig {
  cookieName: string;
  sessionSecret: string;
  ttlHours: number;
  isProduction: boolean;
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export function hashSessionToken(rawToken: string, sessionSecret: string): string {
  return crypto.createHmac("sha256", sessionSecret).update(rawToken, "utf8").digest("hex");
}

export function computeSessionExpiry(ttlHours: number): Date {
  return new Date(Date.now() + ttlHours * 60 * 60 * 1000);
}

export function buildSessionCookieOptions(isProduction: boolean, expiresAt: Date): CookieOptions {
  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  };
}

export function buildClearSessionCookieOptions(isProduction: boolean): CookieOptions {
  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: "lax",
    path: "/",
  };
}
