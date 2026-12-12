import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { Readable } from "node:stream";
import { AppError, ServiceUnavailableError } from "../../lib/errors.js";
import type { PutObjectInput, StorageProvider, StoredObjectStream } from "./storage.types.js";

export interface S3StorageConfig {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
}

function isNotFoundS3Error(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const candidate = err as { name?: string; $metadata?: { httpStatusCode?: number } };
  return (
    candidate.name === "NotFound" ||
    candidate.name === "NoSuchKey" ||
    candidate.name === "NoSuchBucket" ||
    candidate.$metadata?.httpStatusCode === 404
  );
}

function isAccessDeniedOnHeadBucket(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const candidate = err as {
    name?: string;
    Code?: string;
    $metadata?: { httpStatusCode?: number };
  };
  const errCode = candidate.Code ?? candidate.name ?? "";
  if (
    errCode === "InvalidAccessKeyId" ||
    errCode === "SignatureDoesNotMatch" ||
    errCode === "ExpiredToken"
  ) {
    return false;
  }
  return candidate.name === "AccessDenied" || candidate.$metadata?.httpStatusCode === 403;
}

export function toStorageServiceError(err: unknown): AppError {
  if (err instanceof AppError) {
    return err;
  }
  const candidate = (typeof err === "object" && err !== null ? err : {}) as {
    name?: string;
    Code?: string;
    code?: string;
    message?: string;
    $metadata?: { httpStatusCode?: number };
  };
  const s3Code = candidate.Code ?? candidate.name ?? "";
  const sysCode = candidate.code ?? "";
  const httpStatus = candidate.$metadata?.httpStatusCode;
  const msg = candidate.message ?? "";

  if (
    s3Code === "InvalidAccessKeyId" ||
    s3Code === "SignatureDoesNotMatch" ||
    s3Code === "AccessDenied" ||
    s3Code === "ExpiredToken" ||
    httpStatus === 403
  ) {
    return new ServiceUnavailableError(
      "Object storage authentication failed. Verify STORAGE_ACCESS_KEY_ID, STORAGE_SECRET_ACCESS_KEY, and bucket permissions.",
      "STORAGE_SERVICE_ERROR"
    );
  }

  if (s3Code === "NoSuchBucket" || httpStatus === 404) {
    return new ServiceUnavailableError(
      "Configured object storage bucket was not found. Verify STORAGE_BUCKET and STORAGE_REGION.",
      "STORAGE_SERVICE_ERROR"
    );
  }

  if (
    sysCode === "EPROTO" ||
    sysCode.startsWith("ERR_SSL_") ||
    sysCode === "ECONNREFUSED" ||
    sysCode === "ENOTFOUND" ||
    sysCode === "ETIMEDOUT" ||
    /tlsv1|ssl|eproto|econnrefused|etimedout/i.test(msg)
  ) {
    return new ServiceUnavailableError(
      "Object storage connection failed. Verify STORAGE_ENDPOINT, TLS configuration, and storage credentials.",
      "STORAGE_SERVICE_ERROR"
    );
  }

  if (err instanceof S3ServiceException) {
    return new ServiceUnavailableError(
      "Object storage request failed temporarily. Verify storage connectivity and try again.",
      "STORAGE_SERVICE_ERROR"
    );
  }

  return new ServiceUnavailableError(
    "Object storage request failed temporarily. Verify storage connectivity and try again.",
    "STORAGE_SERVICE_ERROR"
  );
}

export class S3StorageProvider implements StorageProvider {
  public readonly providerName = "s3";
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly region: string;
  private bucketVerified = false;

  constructor(config: S3StorageConfig) {
    this.bucket = config.bucket;
    this.region = config.region;
    this.client = new S3Client({
      endpoint: config.endpoint,
      region: config.region,
      forcePathStyle: config.forcePathStyle,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
    });
  }

  async ensureBucketExists(): Promise<void> {
    if (this.bucketVerified) {
      return;
    }
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
      this.bucketVerified = true;
    } catch (err) {
      if (isAccessDeniedOnHeadBucket(err)) {
        // Bucket-scoped keys (such as Backblaze B2 without listBuckets) can fail HeadBucket with 403;
        // defer verification to the actual object operation.
        return;
      }
      if (!isNotFoundS3Error(err)) {
        throw toStorageServiceError(err);
      }
      try {
        await this.client.send(
          new CreateBucketCommand({
            Bucket: this.bucket,
            ...(this.region !== "us-east-1" && this.region !== "auto"
              ? { CreateBucketConfiguration: { LocationConstraint: this.region as never } }
              : {}),
          })
        );
        this.bucketVerified = true;
      } catch (createErr) {
        throw toStorageServiceError(createErr);
      }
    }
  }

  async putObject(input: PutObjectInput): Promise<void> {
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: input.key,
          Body: input.body,
          ContentType: input.contentType,
          ContentLength: input.contentLength,
          Metadata: input.metadata,
        })
      );
    } catch (err) {
      throw toStorageServiceError(err);
    }
  }

  async getObjectStream(key: string): Promise<StoredObjectStream> {
    try {
      const res = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: key,
        })
      );
      if (!res.Body) {
        throw new ServiceUnavailableError(
          `Empty object body returned for key "${key}".`,
          "STORAGE_SERVICE_ERROR"
        );
      }
      const stream =
        res.Body instanceof Readable
          ? res.Body
          : Readable.fromWeb(
              res.Body.transformToWebStream() as Parameters<typeof Readable.fromWeb>[0]
            );

      return {
        stream,
        contentType: res.ContentType,
        contentLength: res.ContentLength,
      };
    } catch (err) {
      throw toStorageServiceError(err);
    }
  }

  async headObject(key: string): Promise<{ contentLength: number; contentType?: string } | null> {
    try {
      const res = await this.client.send(
        new HeadObjectCommand({
          Bucket: this.bucket,
          Key: key,
        })
      );
      return {
        contentLength: res.ContentLength ?? 0,
        contentType: res.ContentType,
      };
    } catch (err) {
      if (isNotFoundS3Error(err)) {
        return null;
      }
      throw toStorageServiceError(err);
    }
  }

  async getSignedDownloadUrl(key: string, filename: string, ttlSeconds: number): Promise<string> {
    const safeFilename = filename.replace(/["\\\r\n]/g, "_");
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ResponseContentDisposition: `attachment; filename="${safeFilename}"`,
    });
    return getSignedUrl(this.client, command, { expiresIn: ttlSeconds });
  }

  async deleteObject(key: string): Promise<void> {
    try {
      await this.client.send(
        new DeleteObjectCommand({
          Bucket: this.bucket,
          Key: key,
        })
      );
    } catch (err) {
      if (isNotFoundS3Error(err)) {
        return;
      }
      throw toStorageServiceError(err);
    }
  }
}
