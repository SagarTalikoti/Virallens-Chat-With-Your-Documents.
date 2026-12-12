import { S3ServiceException } from "@aws-sdk/client-s3";
import type { NextFunction, Request, Response } from "express";
import { describe, expect, it } from "vitest";
import { createLogger } from "../lib/logger.js";
import { toStorageServiceError } from "../modules/storage/s3-storage.service.js";
import { createErrorHandler } from "./error-handler.js";

function createMockResponse() {
  let statusCode = 0;
  let body: unknown;
  const res = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: unknown) {
      body = payload;
      return res;
    },
  };
  return {
    res: res as unknown as Response,
    getStatus: () => statusCode,
    getBody: () => body,
  };
}

describe("createErrorHandler", () => {
  it("maps S3 authentication failures to 503 STORAGE_SERVICE_ERROR without leaking secrets", () => {
    const handler = createErrorHandler(createLogger("silent"));
    const err = new S3ServiceException({
      name: "InvalidAccessKeyId",
      $fault: "client",
      $metadata: { httpStatusCode: 403 },
      message: "Malformed Access Key Id",
    });

    const req = {
      requestId: "req_s3_auth",
      path: "/api/documents/upload",
      method: "POST",
    } as Request;
    const mock = createMockResponse();

    handler(err, req, mock.res, (() => undefined) as NextFunction);

    expect(mock.getStatus()).toBe(503);
    expect(mock.getBody()).toEqual({
      error: {
        code: "STORAGE_SERVICE_ERROR",
        message:
          "Object storage authentication failed. Verify STORAGE_ACCESS_KEY_ID, STORAGE_SECRET_ACCESS_KEY, and bucket permissions.",
        requestId: "req_s3_auth",
      },
    });
  });

  it("maps S3 missing bucket failures to 503 STORAGE_SERVICE_ERROR", () => {
    const handler = createErrorHandler(createLogger("silent"));
    const err = new S3ServiceException({
      name: "NoSuchBucket",
      $fault: "client",
      $metadata: { httpStatusCode: 404 },
      message: "Bucket missing",
    });

    const req = {
      requestId: "req_s3_bucket",
      path: "/api/documents/upload",
      method: "POST",
    } as Request;
    const mock = createMockResponse();

    handler(err, req, mock.res, (() => undefined) as NextFunction);

    expect(mock.getStatus()).toBe(503);
    expect(mock.getBody()).toEqual({
      error: {
        code: "STORAGE_SERVICE_ERROR",
        message:
          "Configured object storage bucket was not found. Verify STORAGE_BUCKET and STORAGE_REGION.",
        requestId: "req_s3_bucket",
      },
    });
  });

  it("maps raw EPROTO TLS storage failures to 503 STORAGE_SERVICE_ERROR", () => {
    const mapped = toStorageServiceError(
      Object.assign(new Error("write EPROTO tlsv1 alert internal error"), { code: "EPROTO" })
    );
    expect(mapped.statusCode).toBe(503);
    expect(mapped.code).toBe("STORAGE_SERVICE_ERROR");
    expect(mapped.message).toContain("Object storage connection failed");
  });
});
