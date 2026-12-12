import {
  ApiErrorEnvelopeSchema,
  AuthResponseSchema,
  ConversationDetailResponseSchema,
  ConversationListResponseSchema,
  DeleteAccountResponseSchema,
  DeleteDocumentResponseSchema,
  DeletionJobListResponseSchema,
  DeletionJobSummarySchema,
  DocumentListResponseSchema,
  DocumentPreviewResponseSchema,
  DocumentStatusResponseSchema,
  DocumentUnitsResponseSchema,
  DocumentVersionsResponseSchema,
  MessageCitationsResponseSchema,
  RagAskResponseSchema,
  ReplaceDocumentResponseSchema,
  RetryExtractionResponseSchema,
  RetrieveEvidenceResponseSchema,
  UploadDocumentResponseSchema,
  VerifiedCitationDetailSchema,
  type AuthUser,
  type ConversationDetailResponse,
  type ConversationListResponse,
  type DeleteAccountResponse,
  type DeleteDocumentResponse,
  type DeletionJobListResponse,
  type DeletionJobSummary,
  type DocumentListQuery,
  type DocumentListResponse,
  type DocumentPreviewResponse,
  type DocumentStatusResponse,
  type DocumentUnitsResponse,
  type DocumentVersionsResponse,
  type MessageCitationsResponse,
  type RagAskRequest,
  type RagAskResponse,
  type ReplaceDocumentResponse,
  type RetrievalQueryRequest,
  type RetrieveEvidenceResponse,
  type RetryExtractionResponse,
  type UploadDocumentResponse,
  type VerifiedCitationDetail,
} from "@virallens/shared";

import { getPublicApiUrl } from "./env";

function resolveApiBaseUrl(): string {
  return getPublicApiUrl();
}

type TokenGetter = () => Promise<string | null>;

let activeTokenGetter: TokenGetter | null = null;
let bridgeWaitSettled = false;
const readyResolvers: Array<() => void> = [];

export function setClerkTokenGetter(getter: TokenGetter | null): void {
  activeTokenGetter = getter;
  if (getter) {
    bridgeWaitSettled = true;
    const resolvers = readyResolvers.splice(0);
    for (const resolve of resolvers) {
      resolve();
    }
  }
}

async function waitForTokenGetter(maxWaitMs = 1000): Promise<TokenGetter | null> {
  if (activeTokenGetter || bridgeWaitSettled || typeof window === "undefined") {
    return activeTokenGetter;
  }
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      bridgeWaitSettled = true;
      resolve();
    }, maxWaitMs);
    readyResolvers.push(() => {
      clearTimeout(timer);
      resolve();
    });
  });
  return activeTokenGetter;
}

export async function getAuthToken(): Promise<string | null> {
  const getter = await waitForTokenGetter();
  if (!getter) return null;
  try {
    return await getter();
  } catch {
    return null;
  }
}

export class ApiRequestError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: Array<{ path: string; message: string }>;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: Array<{ path: string; message: string }>
  ) {
    super(message);
    this.name = "ApiRequestError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

async function parseErrorResponse(res: Response): Promise<ApiRequestError> {
  try {
    const raw: unknown = await res.json();
    const parsed = ApiErrorEnvelopeSchema.safeParse(raw);
    if (parsed.success) {
      return new ApiRequestError(
        res.status,
        parsed.data.error.code,
        parsed.data.error.message,
        parsed.data.error.details
      );
    }
  } catch {
    // Fall back to generic message when body is not JSON
  }
  return new ApiRequestError(res.status, "REQUEST_FAILED", `Request failed (${res.status}).`);
}

async function apiJsonRequest<T>(
  path: string,
  schema: { safeParse: (input: unknown) => { success: true; data: T } | { success: false } },
  options: { method?: "GET" | "POST" | "DELETE"; body?: unknown; errorLabel: string }
): Promise<T> {
  const token = await getAuthToken();
  const headers: Record<string, string> = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (options.method && options.method !== "GET") {
    headers["X-Requested-With"] = "ViralLens";
  }
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const method = options.method ?? "GET";
  const maxAttempts = method === "GET" ? 3 : 1;
  let res: Response | null = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      res = await fetch(`${resolveApiBaseUrl()}${path}`, {
        method,
        credentials: "include",
        cache: "no-store",
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      });
      if (
        method === "GET" &&
        (res.status === 502 || res.status === 503 || res.status === 504) &&
        attempt < maxAttempts - 1
      ) {
        await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
        continue;
      }
      break;
    } catch (err) {
      if (method === "GET" && attempt < maxAttempts - 1) {
        await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }

  if (!res) {
    throw new ApiRequestError(503, "BACKEND_UNAVAILABLE", "Backend service unavailable.");
  }

  if (!res.ok) {
    throw await parseErrorResponse(res);
  }

  const json: unknown = await res.json();
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new ApiRequestError(
      500,
      "INVALID_RESPONSE",
      `Unexpected ${options.errorLabel} response.`
    );
  }
  return parsed.data;
}

export async function getCurrentUser(): Promise<AuthUser> {
  const res = await apiJsonRequest("/api/auth/me", AuthResponseSchema, {
    errorLabel: "authentication",
  });
  return res.user;
}

export async function deleteAccount(): Promise<DeleteAccountResponse> {
  return apiJsonRequest("/api/auth/account", DeleteAccountResponseSchema, {
    method: "DELETE",
    errorLabel: "account deletion",
  });
}

export async function listDocuments(query: DocumentListQuery = {}): Promise<DocumentListResponse> {
  const params = new URLSearchParams();
  if (query.search) params.set("search", query.search);
  if (query.category) params.set("category", query.category);
  if (query.stage) params.set("stage", query.stage);
  const qs = params.toString();

  return apiJsonRequest(`/api/documents${qs ? `?${qs}` : ""}`, DocumentListResponseSchema, {
    errorLabel: "documents",
  });
}

function uploadMultipartWithProgress<T>(
  url: string,
  file: File,
  schema: { safeParse: (input: unknown) => { success: true; data: T } | { success: false } },
  options: { title?: string; onProgress?: (percent: number) => void } = {}
): Promise<T> {
  return new Promise((resolve, reject) => {
    void getAuthToken()
      .then((token) => {
        const xhr = new XMLHttpRequest();
        xhr.open("POST", url);
        xhr.withCredentials = true;
        xhr.setRequestHeader("X-Requested-With", "ViralLens");
        if (token) {
          xhr.setRequestHeader("Authorization", `Bearer ${token}`);
        }

        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable && options.onProgress) {
            const pct = Math.min(100, Math.round((event.loaded / event.total) * 100));
            options.onProgress(pct);
          }
        };

        xhr.onload = () => {
          let rawJson: unknown;
          try {
            rawJson = JSON.parse(xhr.responseText);
          } catch {
            reject(new ApiRequestError(xhr.status, "UPLOAD_FAILED", "Upload failed."));
            return;
          }

          if (xhr.status >= 200 && xhr.status < 300) {
            const parsed = schema.safeParse(rawJson);
            if (!parsed.success) {
              reject(new ApiRequestError(500, "INVALID_RESPONSE", "Unexpected upload response."));
              return;
            }
            resolve(parsed.data);
            return;
          }

          const errParsed = ApiErrorEnvelopeSchema.safeParse(rawJson);
          if (errParsed.success) {
            reject(
              new ApiRequestError(
                xhr.status,
                errParsed.data.error.code,
                errParsed.data.error.message,
                errParsed.data.error.details
              )
            );
            return;
          }
          reject(
            new ApiRequestError(xhr.status, "UPLOAD_FAILED", `Upload failed (${xhr.status}).`)
          );
        };

        xhr.onerror = () => {
          reject(new ApiRequestError(0, "NETWORK_ERROR", "Network error while uploading file."));
        };

        const formData = new FormData();
        formData.append("file", file);
        if (options.title && options.title.trim().length > 0) {
          formData.append("title", options.title.trim());
        }
        xhr.send(formData);
      })
      .catch(reject);
  });
}

export function uploadDocumentWithProgress(
  file: File,
  options: { title?: string; onProgress?: (percent: number) => void } = {}
): Promise<UploadDocumentResponse> {
  return uploadMultipartWithProgress(
    `${resolveApiBaseUrl()}/api/documents/upload`,
    file,
    UploadDocumentResponseSchema,
    options
  );
}

export function replaceDocumentWithProgress(
  documentId: string,
  file: File,
  options: { onProgress?: (percent: number) => void } = {}
): Promise<ReplaceDocumentResponse> {
  return uploadMultipartWithProgress(
    `${resolveApiBaseUrl()}/api/documents/${encodeURIComponent(documentId)}/replace`,
    file,
    ReplaceDocumentResponseSchema,
    options
  );
}

export function getDocumentDownloadEndpoint(documentId: string, versionId?: string): string {
  const base = `${resolveApiBaseUrl()}/api/documents/${encodeURIComponent(documentId)}/download`;
  return versionId ? `${base}?versionId=${encodeURIComponent(versionId)}` : base;
}

export async function getDocumentVersions(documentId: string): Promise<DocumentVersionsResponse> {
  return apiJsonRequest(
    `/api/documents/${encodeURIComponent(documentId)}/versions`,
    DocumentVersionsResponseSchema,
    { errorLabel: "document versions" }
  );
}

export async function retryDocumentVersion(
  documentId: string,
  versionId: string
): Promise<RetryExtractionResponse> {
  return apiJsonRequest(
    `/api/documents/${encodeURIComponent(documentId)}/versions/${encodeURIComponent(versionId)}/retry`,
    RetryExtractionResponseSchema,
    { method: "POST", errorLabel: "version retry" }
  );
}

export async function deleteDocument(documentId: string): Promise<DeleteDocumentResponse> {
  return apiJsonRequest(
    `/api/documents/${encodeURIComponent(documentId)}`,
    DeleteDocumentResponseSchema,
    { method: "DELETE", errorLabel: "document deletion" }
  );
}

export async function listDeletionJobs(): Promise<DeletionJobListResponse> {
  return apiJsonRequest("/api/documents/deletions", DeletionJobListResponseSchema, {
    errorLabel: "deletion jobs",
  });
}

export async function retryDeletionJob(jobId: string): Promise<DeletionJobSummary> {
  return apiJsonRequest(
    `/api/documents/deletions/${encodeURIComponent(jobId)}/retry`,
    DeletionJobSummarySchema,
    { method: "POST", errorLabel: "retry deletion" }
  );
}

export async function getDocumentExtractedUnits(
  documentId: string
): Promise<DocumentUnitsResponse> {
  return apiJsonRequest(
    `/api/documents/${encodeURIComponent(documentId)}/units`,
    DocumentUnitsResponseSchema,
    { errorLabel: "extracted units" }
  );
}

export async function retryDocumentExtraction(
  documentId: string
): Promise<RetryExtractionResponse> {
  return apiJsonRequest(
    `/api/documents/${encodeURIComponent(documentId)}/retry`,
    RetryExtractionResponseSchema,
    { method: "POST", errorLabel: "retry" }
  );
}

export function getDocumentInlineContentUrl(documentId: string, versionId?: string): string {
  const base = `${resolveApiBaseUrl()}/api/documents/${encodeURIComponent(documentId)}/content`;
  return versionId ? `${base}?versionId=${encodeURIComponent(versionId)}` : base;
}

export async function getDocumentPreview(
  documentId: string,
  versionId?: string
): Promise<DocumentPreviewResponse> {
  const qs = versionId ? `?versionId=${encodeURIComponent(versionId)}` : "";
  return apiJsonRequest(
    `/api/documents/${encodeURIComponent(documentId)}/preview${qs}`,
    DocumentPreviewResponseSchema,
    { errorLabel: "document preview" }
  );
}

export async function getDocumentStatus(documentId: string): Promise<DocumentStatusResponse> {
  return apiJsonRequest(
    `/api/documents/${encodeURIComponent(documentId)}/status`,
    DocumentStatusResponseSchema,
    { errorLabel: "document status" }
  );
}

export async function getVerifiedCitationDetail(
  citationId: string
): Promise<VerifiedCitationDetail> {
  return apiJsonRequest(
    `/api/citations/${encodeURIComponent(citationId)}`,
    VerifiedCitationDetailSchema,
    { errorLabel: "citation detail" }
  );
}

export async function getMessageCitations(messageId: string): Promise<MessageCitationsResponse> {
  return apiJsonRequest(
    `/api/messages/${encodeURIComponent(messageId)}/citations`,
    MessageCitationsResponseSchema,
    { errorLabel: "message citations" }
  );
}

export async function retrieveRagEvidence(
  input: RetrievalQueryRequest
): Promise<RetrieveEvidenceResponse> {
  return apiJsonRequest("/api/rag/retrieve", RetrieveEvidenceResponseSchema, {
    method: "POST",
    body: input,
    errorLabel: "retrieval",
  });
}

export async function askRagQuestion(input: RagAskRequest): Promise<RagAskResponse> {
  return apiJsonRequest("/api/rag/ask", RagAskResponseSchema, {
    method: "POST",
    body: input,
    errorLabel: "RAG answer",
  });
}

export async function listConversations(): Promise<ConversationListResponse> {
  return apiJsonRequest("/api/conversations", ConversationListResponseSchema, {
    errorLabel: "conversations",
  });
}

export async function getConversationDetail(
  conversationId: string
): Promise<ConversationDetailResponse> {
  return apiJsonRequest(
    `/api/conversations/${encodeURIComponent(conversationId)}`,
    ConversationDetailResponseSchema,
    { errorLabel: "conversation detail" }
  );
}
