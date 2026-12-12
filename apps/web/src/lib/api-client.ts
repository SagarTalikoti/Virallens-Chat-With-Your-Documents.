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
  type ConversationSummary,
  type DeleteAccountResponse,
  type DeleteDocumentResponse,
  type DeletionJobListResponse,
  type DeletionJobSummary,
  type DocumentListItem,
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

const DOCUMENT_LIST_CACHE_TTL_MS = 20_000;
const CONVERSATION_LIST_CACHE_TTL_MS = 20_000;
const PREVIEW_CACHE_TTL_MS = 90_000;
const MAX_CACHED_PREVIEWS = 20;
const MAX_CACHED_PDFS = 8;
const MAX_CACHED_PDF_BYTES = 40 * 1024 * 1024;
const MAX_CACHED_RAW_DOCS = 10;
const MAX_CACHED_RAW_BYTES = 24 * 1024 * 1024;

let cachedDocumentList: { data: DocumentListResponse; cachedAt: number } | null = null;
let inflightDocumentList: Promise<DocumentListResponse> | null = null;

let cachedConversationList: { data: ConversationListResponse; cachedAt: number } | null = null;
let inflightConversationList: Promise<ConversationListResponse> | null = null;

const previewCache = new Map<string, { data: DocumentPreviewResponse; cachedAt: number }>();
const inflightPreviews = new Map<string, Promise<DocumentPreviewResponse>>();

const pdfBinaryCache = new Map<string, Uint8Array>();
const inflightPdfBinaries = new Map<string, Promise<Uint8Array>>();
let pdfBinaryCacheTotalBytes = 0;

const rawFileCache = new Map<string, Uint8Array>();
const inflightRawFiles = new Map<string, Promise<Uint8Array>>();
let rawFileCacheTotalBytes = 0;

function buildPreviewCacheKey(documentId: string, versionId?: string): string {
  return `${documentId}:${versionId ?? "active"}`;
}

export function seedDocumentsCache(documents: DocumentListItem[]): void {
  if (typeof window === "undefined") return;
  cachedDocumentList = {
    data: { documents, total: documents.length },
    cachedAt: Date.now(),
  };
}

export function getCachedDocumentsList(): DocumentListItem[] | null {
  if (typeof window === "undefined" || !cachedDocumentList) return null;
  if (Date.now() - cachedDocumentList.cachedAt > DOCUMENT_LIST_CACHE_TTL_MS) return null;
  return cachedDocumentList.data.documents;
}

export function seedConversationsCache(conversations: ConversationSummary[]): void {
  if (typeof window === "undefined") return;
  cachedConversationList = {
    data: { conversations, total: conversations.length },
    cachedAt: Date.now(),
  };
}

export function getCachedConversationsList(): ConversationSummary[] | null {
  if (typeof window === "undefined" || !cachedConversationList) return null;
  if (Date.now() - cachedConversationList.cachedAt > CONVERSATION_LIST_CACHE_TTL_MS) return null;
  return cachedConversationList.data.conversations;
}

export function getCachedDocumentPreview(
  documentId: string,
  versionId?: string
): DocumentPreviewResponse | null {
  if (typeof window === "undefined" || !documentId) return null;
  const entry = previewCache.get(buildPreviewCacheKey(documentId, versionId));
  if (!entry) return null;
  if (Date.now() - entry.cachedAt > PREVIEW_CACHE_TTL_MS) {
    previewCache.delete(buildPreviewCacheKey(documentId, versionId));
    return null;
  }
  return entry.data;
}

export function invalidateDocumentCaches(documentId?: string): void {
  cachedDocumentList = null;
  if (!documentId) {
    previewCache.clear();
    pdfBinaryCache.clear();
    pdfBinaryCacheTotalBytes = 0;
    rawFileCache.clear();
    rawFileCacheTotalBytes = 0;
    return;
  }
  for (const key of previewCache.keys()) {
    if (key.startsWith(`${documentId}:`)) {
      previewCache.delete(key);
    }
  }
  for (const [key, buf] of pdfBinaryCache.entries()) {
    if (key.includes(`/documents/${documentId}/`)) {
      pdfBinaryCacheTotalBytes = Math.max(0, pdfBinaryCacheTotalBytes - buf.byteLength);
      pdfBinaryCache.delete(key);
    }
  }
  for (const [key, buf] of rawFileCache.entries()) {
    if (key.includes(`/documents/${documentId}/`)) {
      rawFileCacheTotalBytes = Math.max(0, rawFileCacheTotalBytes - buf.byteLength);
      rawFileCache.delete(key);
    }
  }
}

export function invalidateConversationCaches(): void {
  cachedConversationList = null;
}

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
  const res = await apiJsonRequest("/api/auth/account", DeleteAccountResponseSchema, {
    method: "DELETE",
    errorLabel: "account deletion",
  });
  invalidateDocumentCaches();
  invalidateConversationCaches();
  return res;
}

export async function listDocuments(
  query: DocumentListQuery = {},
  options: { bypassCache?: boolean } = {}
): Promise<DocumentListResponse> {
  const params = new URLSearchParams();
  if (query.search) params.set("search", query.search);
  if (query.category) params.set("category", query.category);
  if (query.stage) params.set("stage", query.stage);
  const qs = params.toString();

  if (!qs && !options.bypassCache && typeof window !== "undefined") {
    if (
      cachedDocumentList &&
      Date.now() - cachedDocumentList.cachedAt <= DOCUMENT_LIST_CACHE_TTL_MS
    ) {
      return cachedDocumentList.data;
    }
    if (inflightDocumentList) {
      return inflightDocumentList;
    }
    const req = apiJsonRequest("/api/documents", DocumentListResponseSchema, {
      errorLabel: "documents",
    })
      .then((res) => {
        cachedDocumentList = { data: res, cachedAt: Date.now() };
        return res;
      })
      .finally(() => {
        if (inflightDocumentList === req) inflightDocumentList = null;
      });
    inflightDocumentList = req;
    return req;
  }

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
  invalidateDocumentCaches();
  return uploadMultipartWithProgress(
    `${resolveApiBaseUrl()}/api/documents/upload`,
    file,
    UploadDocumentResponseSchema,
    options
  ).then((res) => {
    invalidateDocumentCaches();
    return res;
  });
}

export function replaceDocumentWithProgress(
  documentId: string,
  file: File,
  options: { onProgress?: (percent: number) => void } = {}
): Promise<ReplaceDocumentResponse> {
  invalidateDocumentCaches(documentId);
  return uploadMultipartWithProgress(
    `${resolveApiBaseUrl()}/api/documents/${encodeURIComponent(documentId)}/replace`,
    file,
    ReplaceDocumentResponseSchema,
    options
  ).then((res) => {
    invalidateDocumentCaches(documentId);
    return res;
  });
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
  const res = await apiJsonRequest(
    `/api/documents/${encodeURIComponent(documentId)}`,
    DeleteDocumentResponseSchema,
    { method: "DELETE", errorLabel: "document deletion" }
  );
  invalidateDocumentCaches(documentId);
  invalidateConversationCaches();
  return res;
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
  const key = buildPreviewCacheKey(documentId, versionId);
  if (typeof window !== "undefined") {
    const existing = getCachedDocumentPreview(documentId, versionId);
    if (existing) return existing;

    const inflight = inflightPreviews.get(key);
    if (inflight) return inflight;
  }

  const qs = versionId ? `?versionId=${encodeURIComponent(versionId)}` : "";
  const req = apiJsonRequest(
    `/api/documents/${encodeURIComponent(documentId)}/preview${qs}`,
    DocumentPreviewResponseSchema,
    { errorLabel: "document preview" }
  )
    .then((data) => {
      if (typeof window !== "undefined") {
        if (previewCache.size >= MAX_CACHED_PREVIEWS) {
          const oldestKey = previewCache.keys().next().value;
          if (oldestKey) previewCache.delete(oldestKey);
        }
        previewCache.set(key, { data, cachedAt: Date.now() });
      }
      return data;
    })
    .finally(() => {
      inflightPreviews.delete(key);
    });

  if (typeof window !== "undefined") {
    inflightPreviews.set(key, req);
  }
  return req;
}

export function prefetchDocumentPreview(documentId: string, versionId?: string): void {
  if (typeof window === "undefined" || !documentId) return;
  if (getCachedDocumentPreview(documentId, versionId)) return;
  void getDocumentPreview(documentId, versionId).catch(() => undefined);
}

export async function fetchPdfBinaryCached(contentUrl: string): Promise<Uint8Array> {
  if (typeof window !== "undefined") {
    const cached = pdfBinaryCache.get(contentUrl);
    if (cached) {
      // Return an independent copy so PDF.js transferring the buffer to its worker does not detach cache
      return cached.slice();
    }
    const inflight = inflightPdfBinaries.get(contentUrl);
    if (inflight) {
      const bytes = await inflight;
      return bytes.slice();
    }
  }

  const req = (async () => {
    const token = await getAuthToken();
    const res = await fetch(contentUrl, {
      credentials: "include",
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });
    if (!res.ok) {
      throw new Error(`Unable to fetch PDF content (${res.status}).`);
    }
    const arrayBuffer = await res.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);

    if (typeof window !== "undefined" && bytes.byteLength <= MAX_CACHED_PDF_BYTES / 2) {
      while (
        pdfBinaryCache.size >= MAX_CACHED_PDFS ||
        pdfBinaryCacheTotalBytes + bytes.byteLength > MAX_CACHED_PDF_BYTES
      ) {
        const oldestKey = pdfBinaryCache.keys().next().value;
        if (!oldestKey) break;
        const removed = pdfBinaryCache.get(oldestKey);
        pdfBinaryCache.delete(oldestKey);
        if (removed) {
          pdfBinaryCacheTotalBytes = Math.max(0, pdfBinaryCacheTotalBytes - removed.byteLength);
        }
      }
      pdfBinaryCache.set(contentUrl, bytes);
      pdfBinaryCacheTotalBytes += bytes.byteLength;
    }

    return bytes;
  })().finally(() => {
    inflightPdfBinaries.delete(contentUrl);
  });

  if (typeof window !== "undefined") {
    inflightPdfBinaries.set(contentUrl, req);
  }
  const bytes = await req;
  return bytes.slice();
}

export function isPdfBinaryCached(documentId: string, versionId?: string): boolean {
  if (typeof window === "undefined" || !documentId) return false;
  const contentUrl = getDocumentInlineContentUrl(documentId, versionId);
  return pdfBinaryCache.has(contentUrl);
}

export function prefetchPdfBinary(documentId: string, versionId?: string): void {
  if (typeof window === "undefined" || !documentId) return;
  const contentUrl = getDocumentInlineContentUrl(documentId, versionId);
  if (pdfBinaryCache.has(contentUrl)) return;
  void fetchPdfBinaryCached(contentUrl).catch(() => undefined);
}

export async function fetchRawDocumentBytes(
  documentId: string,
  versionId?: string
): Promise<Uint8Array> {
  const endpoint = getDocumentDownloadEndpoint(documentId, versionId);
  if (typeof window !== "undefined") {
    const cached = rawFileCache.get(endpoint);
    if (cached) return cached.slice();
    const inflight = inflightRawFiles.get(endpoint);
    if (inflight) {
      const bytes = await inflight;
      return bytes.slice();
    }
  }

  const req = (async () => {
    const token = await getAuthToken();
    const res = await fetch(endpoint, {
      credentials: "include",
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });
    if (!res.ok) {
      throw new Error(`Unable to fetch document file (${res.status}).`);
    }
    const arrayBuffer = await res.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);

    if (typeof window !== "undefined" && bytes.byteLength <= MAX_CACHED_RAW_BYTES / 2) {
      while (
        rawFileCache.size >= MAX_CACHED_RAW_DOCS ||
        rawFileCacheTotalBytes + bytes.byteLength > MAX_CACHED_RAW_BYTES
      ) {
        const oldestKey = rawFileCache.keys().next().value;
        if (!oldestKey) break;
        const removed = rawFileCache.get(oldestKey);
        rawFileCache.delete(oldestKey);
        if (removed) {
          rawFileCacheTotalBytes = Math.max(0, rawFileCacheTotalBytes - removed.byteLength);
        }
      }
      rawFileCache.set(endpoint, bytes);
      rawFileCacheTotalBytes += bytes.byteLength;
    }

    return bytes;
  })().finally(() => {
    inflightRawFiles.delete(endpoint);
  });

  if (typeof window !== "undefined") {
    inflightRawFiles.set(endpoint, req);
  }
  const bytes = await req;
  return bytes.slice();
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
  const res = await apiJsonRequest("/api/rag/ask", RagAskResponseSchema, {
    method: "POST",
    body: input,
    errorLabel: "RAG answer",
  });
  invalidateConversationCaches();
  return res;
}

export async function listConversations(
  options: { bypassCache?: boolean } = {}
): Promise<ConversationListResponse> {
  if (!options.bypassCache && typeof window !== "undefined") {
    if (
      cachedConversationList &&
      Date.now() - cachedConversationList.cachedAt <= CONVERSATION_LIST_CACHE_TTL_MS
    ) {
      return cachedConversationList.data;
    }
    if (inflightConversationList) {
      return inflightConversationList;
    }
    const req = apiJsonRequest("/api/conversations", ConversationListResponseSchema, {
      errorLabel: "conversations",
    })
      .then((res) => {
        cachedConversationList = { data: res, cachedAt: Date.now() };
        return res;
      })
      .finally(() => {
        if (inflightConversationList === req) inflightConversationList = null;
      });
    inflightConversationList = req;
    return req;
  }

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
