import type { NextFunction, Request, Response } from "express";
import type { ZodTypeAny } from "zod";
import { BadRequestError } from "../lib/errors.js";

export interface ValidationSchemas {
  body?: ZodTypeAny;
  params?: ZodTypeAny;
  query?: ZodTypeAny;
}

export function validateRequest(schemas: ValidationSchemas) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const details: Array<{ path: string; message: string }> = [];

    if (schemas.params) {
      const parsed = schemas.params.safeParse(req.params);
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          details.push({ path: `params.${issue.path.join(".")}`, message: issue.message });
        }
      } else {
        req.params = parsed.data as Record<string, string>;
      }
    }

    if (schemas.query) {
      const parsed = schemas.query.safeParse(req.query);
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          details.push({ path: `query.${issue.path.join(".")}`, message: issue.message });
        }
      } else {
        req.query = parsed.data as Request["query"];
      }
    }

    if (schemas.body) {
      const parsed = schemas.body.safeParse(req.body);
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          details.push({ path: `body.${issue.path.join(".")}`, message: issue.message });
        }
      } else {
        req.body = parsed.data as unknown;
      }
    }

    if (details.length > 0) {
      next(new BadRequestError("Request validation failed.", "VALIDATION_ERROR", details));
      return;
    }

    next();
  };
}
