import type {
  DocumentPreviewResponse,
  MessageCitationsResponse,
  VerifiedCitationDetail,
  VerifyCitationRequest,
  VerifyCitationResponse,
} from "@virallens/shared";
import { AppError, NotFoundError } from "../../lib/errors.js";
import type { StorageProvider } from "../storage/storage.types.js";
import type { CitationsRepository } from "./citations.repo.js";

const SAFE_INLINE_FORMATS = new Set(["pdf", "png", "jpeg", "tiff", "webp"]);

export class CitationsService {
  constructor(
    private readonly repo: CitationsRepository,
    private readonly storage: StorageProvider
  ) {}

  async getVerifiedCitation(userId: string, citationId: string): Promise<VerifiedCitationDetail> {
    const detail = await this.repo.verifyAndGetCitationById(userId, citationId);
    if (!detail) {
      throw new NotFoundError("Citation not found.", "CITATION_NOT_FOUND");
    }
    return detail;
  }

  async getMessageCitations(userId: string, messageId: string): Promise<MessageCitationsResponse> {
    const res = await this.repo.getMessageCitationsForUser(userId, messageId);
    if (!res) {
      throw new NotFoundError("Message not found.", "MESSAGE_NOT_FOUND");
    }
    return res;
  }

  async verifyChunkCitation(
    userId: string,
    req: VerifyCitationRequest
  ): Promise<VerifyCitationResponse> {
    return this.repo.verifyChunkCandidate(userId, req);
  }

  async getDocumentPreview(
    userId: string,
    documentId: string,
    versionId?: string
  ): Promise<DocumentPreviewResponse> {
    const preview = await this.repo.getDocumentPreview(userId, documentId, versionId);
    if (!preview) {
      throw new NotFoundError("Document version not found.", "DOCUMENT_NOT_FOUND");
    }
    return preview;
  }

  async getSafeInlineContentStream(userId: string, documentId: string, versionId?: string) {
    const target = await this.repo.findVersionStreamTarget(userId, documentId, versionId);
    if (!target) {
      throw new NotFoundError("Document version not found.", "DOCUMENT_NOT_FOUND");
    }
    if (!SAFE_INLINE_FORMATS.has(target.detectedFormat)) {
      throw new AppError(
        415,
        "UNSUPPORTED_INLINE_PREVIEW",
        `Format "${target.detectedFormat}" must be inspected via sanitized /preview rather than raw inline streaming.`
      );
    }
    const obj = await this.storage.getObjectStream(target.storageKey);
    return {
      ...target,
      stream: obj.stream,
    };
  }
}
