import "express";
import type { AuthUser } from "@virallens/shared";

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      user?: AuthUser;
      sessionId?: string;
    }
  }
}
