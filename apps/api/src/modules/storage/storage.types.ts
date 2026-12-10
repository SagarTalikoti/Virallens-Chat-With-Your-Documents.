import type { Readable } from "node:stream";

export interface PutObjectInput {
  key: string;
  body: Readable | Buffer;
  contentType: string;
  contentLength: number;
  metadata?: Record<string, string>;
}

export interface StoredObjectStream {
  stream: Readable;
  contentType?: string;
  contentLength?: number;
}

export interface StorageProvider {
  readonly providerName: string;
  ensureBucketExists(): Promise<void>;
  putObject(input: PutObjectInput): Promise<void>;
  getObjectStream(key: string): Promise<StoredObjectStream>;
  headObject(key: string): Promise<{ contentLength: number; contentType?: string } | null>;
  getSignedDownloadUrl(key: string, filename: string, ttlSeconds: number): Promise<string>;
  deleteObject(key: string): Promise<void>;
}

export function buildDocumentStorageKey(input: {
  userId: string;
  documentId: string;
  versionId: string;
  extension: string;
}): string {
  const safeExt = input.extension.replace(/[^a-z0-9]/gi, "").toLowerCase() || "bin";
  return `users/${input.userId}/documents/${input.documentId}/${input.versionId}.${safeExt}`;
}
