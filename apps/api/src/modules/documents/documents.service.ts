import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import type {
  DocumentChunksResponse,
  DocumentDetailResponse,
  DocumentListQuery,
  DocumentListResponse,
  DocumentStatusResponse,
  DocumentUnitsResponse,
  DocumentVersionsResponse,
  ReplaceDocumentResponse,
  RetryExtractionResponse,
  UploadDocumentResponse,
} from "@virallens/shared";
import { ConflictError, NotFoundError } from "../../lib/errors.js";
import type { IndexingRepository } from "../indexing/indexing.repo.js";
import type { IngestionRepository } from "../ingestion/ingestion.repo.js";
import { buildDocumentStorageKey, type StorageProvider } from "../storage/storage.types.js";
import { inspectUploadedFile, type FileInspectionLimits } from "../uploads/file-inspector.js";
import type { DocumentsRepository } from "./documents.repo.js";

function sanitizeDocumentTitle(originalFilename: string, customTitle?: string): string {
  if (customTitle && customTitle.trim().length > 0) {
    return customTitle.trim().slice(0, 200);
  }
  const base = path.basename(originalFilename, path.extname(originalFilename)).trim();
  return (base || "Untitled document").slice(0, 200);
}

function sanitizeOriginalFilename(rawName: string): string {
  const base = path
    .basename(rawName)
    .replace(/[\r\n\0]/g, "_")
    .trim();
  return (base || "document.bin").slice(0, 255);
}

export class DocumentsService {
  constructor(
    private readonly repo: DocumentsRepository,
    private readonly storage: StorageProvider,
    private readonly limits: FileInspectionLimits,
    private readonly signedUrlTtlSeconds: number,
    private readonly ingestionRepo?: IngestionRepository,
    private readonly indexingRepo?: IndexingRepository
  ) {}

  async uploadDocument(input: {
    userId: string;
    tempFilePath: string;
    originalFilename: string;
    declaredMimeType: string;
    title?: string;
  }): Promise<UploadDocumentResponse> {
    const cleanFilename = sanitizeOriginalFilename(input.originalFilename);
    const title = sanitizeDocumentTitle(cleanFilename, input.title);
    const documentId = crypto.randomUUID();
    const versionId = crypto.randomUUID();

    try {
      const inspection = await inspectUploadedFile({
        filePath: input.tempFilePath,
        originalFilename: cleanFilename,
        declaredMimeType: input.declaredMimeType,
        limits: this.limits,
      });

      const storageKey = buildDocumentStorageKey({
        userId: input.userId,
        documentId,
        versionId,
        extension: inspection.fileExtension,
      });

      await this.storage.ensureBucketExists();
      await this.storage.putObject({
        key: storageKey,
        body: fs.createReadStream(input.tempFilePath),
        contentType: inspection.detectedMimeType,
        contentLength: inspection.fileSizeBytes,
        metadata: {
          "user-id": input.userId,
          "document-id": documentId,
          "version-id": versionId,
          "detected-format": inspection.detectedFormat,
        },
      });

      try {
        return await this.repo.createDocumentWithInitialVersion({
          userId: input.userId,
          documentId,
          versionId,
          title,
          originalFilename: cleanFilename,
          storageKey,
          inspection,
        });
      } catch (dbError) {
        await this.storage.deleteObject(storageKey).catch(() => undefined);
        throw dbError;
      }
    } finally {
      await fsp.rm(input.tempFilePath, { force: true }).catch(() => undefined);
    }
  }

  async replaceDocument(input: {
    userId: string;
    documentId: string;
    tempFilePath: string;
    originalFilename: string;
    declaredMimeType: string;
  }): Promise<ReplaceDocumentResponse> {
    const cleanFilename = sanitizeOriginalFilename(input.originalFilename);
    const versionId = crypto.randomUUID();

    try {
      const existingState = await this.repo.checkDocumentExistsForUser(
        input.userId,
        input.documentId
      );
      if (existingState === "not_found") {
        throw new NotFoundError("Document not found.", "DOCUMENT_NOT_FOUND");
      }
      if (existingState === "deleted") {
        throw new ConflictError(
          "Cannot replace a document while deletion is in progress.",
          "DOCUMENT_BEING_DELETED"
        );
      }

      const inspection = await inspectUploadedFile({
        filePath: input.tempFilePath,
        originalFilename: cleanFilename,
        declaredMimeType: input.declaredMimeType,
        limits: this.limits,
      });

      const storageKey = buildDocumentStorageKey({
        userId: input.userId,
        documentId: input.documentId,
        versionId,
        extension: inspection.fileExtension,
      });

      await this.storage.ensureBucketExists();
      await this.storage.putObject({
        key: storageKey,
        body: fs.createReadStream(input.tempFilePath),
        contentType: inspection.detectedMimeType,
        contentLength: inspection.fileSizeBytes,
        metadata: {
          "user-id": input.userId,
          "document-id": input.documentId,
          "version-id": versionId,
          "detected-format": inspection.detectedFormat,
        },
      });

      try {
        const result = await this.repo.createReplacementVersion({
          userId: input.userId,
          documentId: input.documentId,
          versionId,
          originalFilename: cleanFilename,
          storageKey,
          inspection,
        });

        if (result.kind === "not_found") {
          await this.storage.deleteObject(storageKey).catch(() => undefined);
          throw new NotFoundError("Document not found.", "DOCUMENT_NOT_FOUND");
        }
        if (result.kind === "deleted") {
          await this.storage.deleteObject(storageKey).catch(() => undefined);
          throw new ConflictError(
            "Cannot replace a document while deletion is in progress.",
            "DOCUMENT_BEING_DELETED"
          );
        }

        return {
          document: result.document,
          version: result.version,
          job: result.job,
        };
      } catch (dbError) {
        await this.storage.deleteObject(storageKey).catch(() => undefined);
        throw dbError;
      }
    } finally {
      await fsp.rm(input.tempFilePath, { force: true }).catch(() => undefined);
    }
  }

  async listDocuments(userId: string, query: DocumentListQuery): Promise<DocumentListResponse> {
    const documents = await this.repo.listDocumentsByUser(userId, query);
    return {
      documents,
      total: documents.length,
    };
  }

  async getDocumentDetail(userId: string, documentId: string): Promise<DocumentDetailResponse> {
    const detail = await this.repo.findDocumentDetailByUser(userId, documentId);
    if (!detail) {
      throw new NotFoundError("Document not found.", "DOCUMENT_NOT_FOUND");
    }
    return detail;
  }

  async getDocumentVersions(userId: string, documentId: string): Promise<DocumentVersionsResponse> {
    const detail = await this.repo.findDocumentDetailByUser(userId, documentId);
    if (!detail) {
      throw new NotFoundError("Document not found.", "DOCUMENT_NOT_FOUND");
    }
    return {
      documentId: detail.document.id,
      title: detail.document.title,
      activeVersionId: detail.document.activeVersionId,
      versions: detail.versions,
      total: detail.versions.length,
    };
  }

  async getDocumentStatus(userId: string, documentId: string): Promise<DocumentStatusResponse> {
    const detail = await this.repo.findDocumentDetailByUser(userId, documentId);
    if (!detail) {
      throw new NotFoundError("Document not found.", "DOCUMENT_NOT_FOUND");
    }
    const latest = detail.document.latestVersion;
    return {
      documentId: detail.document.id,
      versionId: latest.id,
      versionNumber: latest.versionNumber,
      processingStage: latest.processingStage,
      extractionStatus: latest.extractionStatus,
      embeddingStatus: latest.embeddingStatus,
      chunkCount: latest.chunkCount,
      detectedFormat: latest.detectedFormat,
      formatCategory: latest.formatCategory,
      isActive: latest.isActive,
      errorMessage: latest.errorMessage,
      extractionWarnings: latest.extractionWarnings,
      updatedAt: detail.document.updatedAt,
    };
  }

  async getDownloadStream(userId: string, documentId: string, versionId?: string) {
    const target = await this.repo.findDownloadTargetByUser(userId, documentId, versionId);
    if (!target) {
      throw new NotFoundError("Document not found.", "DOCUMENT_NOT_FOUND");
    }
    const obj = await this.storage.getObjectStream(target.storageKey);
    return {
      ...target,
      stream: obj.stream,
    };
  }

  async getSignedDownloadUrl(
    userId: string,
    documentId: string,
    versionId?: string
  ): Promise<{ url: string; expiresInSeconds: number }> {
    const target = await this.repo.findDownloadTargetByUser(userId, documentId, versionId);
    if (!target) {
      throw new NotFoundError("Document not found.", "DOCUMENT_NOT_FOUND");
    }
    const url = await this.storage.getSignedDownloadUrl(
      target.storageKey,
      target.originalFilename,
      this.signedUrlTtlSeconds
    );
    return {
      url,
      expiresInSeconds: this.signedUrlTtlSeconds,
    };
  }

  async getExtractedUnits(userId: string, documentId: string): Promise<DocumentUnitsResponse> {
    if (!this.ingestionRepo) {
      throw new NotFoundError("Document not found.", "DOCUMENT_NOT_FOUND");
    }
    const res = await this.ingestionRepo.listExtractedUnitsForDocument(userId, documentId);
    if (!res) {
      throw new NotFoundError("Document not found.", "DOCUMENT_NOT_FOUND");
    }
    return {
      ...res,
      total: res.units.length,
    };
  }

  async retryExtraction(
    userId: string,
    documentId: string,
    versionId?: string
  ): Promise<RetryExtractionResponse> {
    if (!this.ingestionRepo) {
      throw new NotFoundError("Document not found.", "DOCUMENT_NOT_FOUND");
    }
    const queued = await this.ingestionRepo.enqueueRetryForLatestVersion(
      userId,
      documentId,
      versionId
    );
    return {
      documentId: queued.documentId,
      versionId: queued.versionId,
      jobId: queued.jobId,
      status: "pending",
    };
  }

  async getDocumentChunks(userId: string, documentId: string): Promise<DocumentChunksResponse> {
    if (!this.indexingRepo) {
      throw new NotFoundError("Document not found.", "DOCUMENT_NOT_FOUND");
    }
    const res = await this.indexingRepo.listChunksForDocument(userId, documentId);
    if (!res) {
      throw new NotFoundError("Document not found.", "DOCUMENT_NOT_FOUND");
    }
    return {
      ...res,
      total: res.chunks.length,
    };
  }
}
