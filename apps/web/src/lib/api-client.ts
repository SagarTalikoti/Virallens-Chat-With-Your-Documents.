import {
  ApiErrorEnvelopeSchema,
  AuthResponseSchema,
  ConversationDetailResponseSchema,
  ConversationListResponseSchema,
  DeleteDocumentResponseSchema,
  DeletionJobListResponseSchema,
  DeletionJobSummarySchema,
  DocumentListResponseSchema,
  DocumentPreviewResponseSchema,
  DocumentUnitsResponseSchema,
  DocumentVersionsResponseSchema,
  LogoutResponseSchema,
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
  type DeleteDocumentResponse,
  type DeletionJobListResponse,
  type DeletionJobSummary,
  type DocumentListQuery,
  type DocumentListResponse,
  type DocumentPreviewResponse,
  type DocumentUnitsResponse,
  type DocumentVersionsResponse,
  type LoginRequest,
  type MessageCitationsResponse,
  type RagAskRequest,
  type RagAskResponse,
  type RegisterRequest,
  type ReplaceDocumentResponse,
  type RetrievalQueryRequest,
  type RetrieveEvidenceResponse,
  type RetryExtractionResponse,
  type UploadDocumentResponse,
  type VerifiedCitationDetail,
} from "@virallens/shared";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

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

export async function registerUser(input: RegisterRequest): Promise<AuthUser> {
  const res = await fetch(`${API_BASE_URL}/auth/register`, {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      "X-Requested-With": "ViralLens",
    },
    body: JSON.stringify(input),
  });

  if (!res.ok) {
    throw await parseErrorResponse(res);
  }

  const json: unknown = await res.json();
  const parsed = AuthResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new ApiRequestError(500, "INVALID_RESPONSE", "Unexpected authentication response.");
  }
  return parsed.data.user;
}

export async function loginUser(input: LoginRequest): Promise<AuthUser> {
  const res = await fetch(`${API_BASE_URL}/auth/login`, {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      "X-Requested-With": "ViralLens",
    },
    body: JSON.stringify(input),
  });

  if (!res.ok) {
    throw await parseErrorResponse(res);
  }

  const json: unknown = await res.json();
  const parsed = AuthResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new ApiRequestError(500, "INVALID_RESPONSE", "Unexpected authentication response.");
  }
  return parsed.data.user;
}

export async function logoutUser(): Promise<void> {
  const res = await fetch(`${API_BASE_URL}/auth/logout`, {
    method: "POST",
    credentials: "include",
    headers: {
      "X-Requested-With": "ViralLens",
    },
  });

  if (!res.ok && res.status !== 401) {
    throw await parseErrorResponse(res);
  }

  if (res.ok) {
    const json: unknown = await res.json();
    LogoutResponseSchema.parse(json);
  }
}

export async function logoutAllSessions(): Promise<number> {
  const res = await fetch(`${API_BASE_URL}/auth/logout-all`, {
    method: "POST",
    credentials: "include",
    headers: {
      "X-Requested-With": "ViralLens",
    },
  });

  if (!res.ok && res.status !== 401) {
    throw await parseErrorResponse(res);
  }

  if (res.ok) {
    const json: unknown = await res.json();
    const parsed = LogoutResponseSchema.parse(json);
    return parsed.revokedCount ?? 0;
  }
  return 0;
}

export async function listDocuments(query: DocumentListQuery = {}): Promise<DocumentListResponse> {
  const params = new URLSearchParams();
  if (query.search) params.set("search", query.search);
  if (query.category) params.set("category", query.category);
  if (query.stage) params.set("stage", query.stage);
  const qs = params.toString();

  const res = await fetch(`${API_BASE_URL}/api/documents${qs ? `?${qs}` : ""}`, {
    method: "GET",
    credentials: "include",
    cache: "no-store",
  });

  if (!res.ok) {
    throw await parseErrorResponse(res);
  }

  const json: unknown = await res.json();
  const parsed = DocumentListResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new ApiRequestError(500, "INVALID_RESPONSE", "Unexpected documents response.");
  }
  return parsed.data;
}

function uploadMultipartWithProgress<T>(
  url: string,
  file: File,
  schema: { safeParse: (input: unknown) => { success: true; data: T } | { success: false } },
  options: { title?: string; onProgress?: (percent: number) => void } = {}
): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.withCredentials = true;
    xhr.setRequestHeader("X-Requested-With", "ViralLens");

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
      reject(new ApiRequestError(xhr.status, "UPLOAD_FAILED", `Upload failed (${xhr.status}).`));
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
  });
}

export function uploadDocumentWithProgress(
  file: File,
  options: { title?: string; onProgress?: (percent: number) => void } = {}
): Promise<UploadDocumentResponse> {
  return uploadMultipartWithProgress(
    `${API_BASE_URL}/api/documents/upload`,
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
    `${API_BASE_URL}/api/documents/${encodeURIComponent(documentId)}/replace`,
    file,
    ReplaceDocumentResponseSchema,
    options
  );
}

export function getDocumentDownloadEndpoint(documentId: string, versionId?: string): string {
  const base = `${API_BASE_URL}/api/documents/${encodeURIComponent(documentId)}/download`;
  return versionId ? `${base}?versionId=${encodeURIComponent(versionId)}` : base;
}

export async function getDocumentVersions(documentId: string): Promise<DocumentVersionsResponse> {
  const res = await fetch(
    `${API_BASE_URL}/api/documents/${encodeURIComponent(documentId)}/versions`,
    {
      method: "GET",
      credentials: "include",
      cache: "no-store",
    }
  );
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  const json: unknown = await res.json();
  const parsed = DocumentVersionsResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new ApiRequestError(500, "INVALID_RESPONSE", "Unexpected document versions response.");
  }
  return parsed.data;
}

export async function retryDocumentVersion(
  documentId: string,
  versionId: string
): Promise<RetryExtractionResponse> {
  const res = await fetch(
    `${API_BASE_URL}/api/documents/${encodeURIComponent(documentId)}/versions/${encodeURIComponent(versionId)}/retry`,
    {
      method: "POST",
      credentials: "include",
      headers: {
        "X-Requested-With": "ViralLens",
      },
    }
  );
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  const json: unknown = await res.json();
  const parsed = RetryExtractionResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new ApiRequestError(500, "INVALID_RESPONSE", "Unexpected version retry response.");
  }
  return parsed.data;
}

export async function deleteDocument(documentId: string): Promise<DeleteDocumentResponse> {
  const res = await fetch(`${API_BASE_URL}/api/documents/${encodeURIComponent(documentId)}`, {
    method: "DELETE",
    credentials: "include",
    headers: {
      "X-Requested-With": "ViralLens",
    },
  });
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  const json: unknown = await res.json();
  const parsed = DeleteDocumentResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new ApiRequestError(500, "INVALID_RESPONSE", "Unexpected document deletion response.");
  }
  return parsed.data;
}

export async function listDeletionJobs(): Promise<DeletionJobListResponse> {
  const res = await fetch(`${API_BASE_URL}/api/documents/deletions`, {
    method: "GET",
    credentials: "include",
    cache: "no-store",
  });
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  const json: unknown = await res.json();
  const parsed = DeletionJobListResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new ApiRequestError(500, "INVALID_RESPONSE", "Unexpected deletion jobs response.");
  }
  return parsed.data;
}

export async function retryDeletionJob(jobId: string): Promise<DeletionJobSummary> {
  const res = await fetch(
    `${API_BASE_URL}/api/documents/deletions/${encodeURIComponent(jobId)}/retry`,
    {
      method: "POST",
      credentials: "include",
      headers: {
        "X-Requested-With": "ViralLens",
      },
    }
  );
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  const json: unknown = await res.json();
  const parsed = DeletionJobSummarySchema.safeParse(json);
  if (!parsed.success) {
    throw new ApiRequestError(500, "INVALID_RESPONSE", "Unexpected retry deletion response.");
  }
  return parsed.data;
}

export async function getDocumentExtractedUnits(
  documentId: string
): Promise<DocumentUnitsResponse> {
  const res = await fetch(`${API_BASE_URL}/api/documents/${encodeURIComponent(documentId)}/units`, {
    method: "GET",
    credentials: "include",
    cache: "no-store",
  });
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  const json: unknown = await res.json();
  const parsed = DocumentUnitsResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new ApiRequestError(500, "INVALID_RESPONSE", "Unexpected extracted units response.");
  }
  return parsed.data;
}

export async function retryDocumentExtraction(
  documentId: string
): Promise<RetryExtractionResponse> {
  const res = await fetch(`${API_BASE_URL}/api/documents/${encodeURIComponent(documentId)}/retry`, {
    method: "POST",
    credentials: "include",
    headers: {
      "X-Requested-With": "ViralLens",
    },
  });
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  const json: unknown = await res.json();
  const parsed = RetryExtractionResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new ApiRequestError(500, "INVALID_RESPONSE", "Unexpected retry response.");
  }
  return parsed.data;
}

export function getDocumentInlineContentUrl(documentId: string, versionId?: string): string {
  const base = `${API_BASE_URL}/api/documents/${encodeURIComponent(documentId)}/content`;
  return versionId ? `${base}?versionId=${encodeURIComponent(versionId)}` : base;
}

export async function getDocumentPreview(
  documentId: string,
  versionId?: string
): Promise<DocumentPreviewResponse> {
  const qs = versionId ? `?versionId=${encodeURIComponent(versionId)}` : "";
  const res = await fetch(
    `${API_BASE_URL}/api/documents/${encodeURIComponent(documentId)}/preview${qs}`,
    {
      method: "GET",
      credentials: "include",
      cache: "no-store",
    }
  );
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  const json: unknown = await res.json();
  const parsed = DocumentPreviewResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new ApiRequestError(500, "INVALID_RESPONSE", "Unexpected document preview response.");
  }
  return parsed.data;
}

export async function getVerifiedCitationDetail(
  citationId: string
): Promise<VerifiedCitationDetail> {
  const res = await fetch(`${API_BASE_URL}/api/citations/${encodeURIComponent(citationId)}`, {
    method: "GET",
    credentials: "include",
    cache: "no-store",
  });
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  const json: unknown = await res.json();
  const parsed = VerifiedCitationDetailSchema.safeParse(json);
  if (!parsed.success) {
    throw new ApiRequestError(500, "INVALID_RESPONSE", "Unexpected citation detail response.");
  }
  return parsed.data;
}

export async function getMessageCitations(messageId: string): Promise<MessageCitationsResponse> {
  const res = await fetch(
    `${API_BASE_URL}/api/messages/${encodeURIComponent(messageId)}/citations`,
    {
      method: "GET",
      credentials: "include",
      cache: "no-store",
    }
  );
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  const json: unknown = await res.json();
  const parsed = MessageCitationsResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new ApiRequestError(500, "INVALID_RESPONSE", "Unexpected message citations response.");
  }
  return parsed.data;
}

export async function retrieveRagEvidence(
  input: RetrievalQueryRequest
): Promise<RetrieveEvidenceResponse> {
  const res = await fetch(`${API_BASE_URL}/api/rag/retrieve`, {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      "X-Requested-With": "ViralLens",
    },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  const json: unknown = await res.json();
  const parsed = RetrieveEvidenceResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new ApiRequestError(500, "INVALID_RESPONSE", "Unexpected retrieval response.");
  }
  return parsed.data;
}

export async function askRagQuestion(input: RagAskRequest): Promise<RagAskResponse> {
  const res = await fetch(`${API_BASE_URL}/api/rag/ask`, {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      "X-Requested-With": "ViralLens",
    },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  const json: unknown = await res.json();
  const parsed = RagAskResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new ApiRequestError(500, "INVALID_RESPONSE", "Unexpected RAG answer response.");
  }
  return parsed.data;
}

export async function listConversations(): Promise<ConversationListResponse> {
  const res = await fetch(`${API_BASE_URL}/api/conversations`, {
    method: "GET",
    credentials: "include",
    cache: "no-store",
  });
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  const json: unknown = await res.json();
  const parsed = ConversationListResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new ApiRequestError(500, "INVALID_RESPONSE", "Unexpected conversations response.");
  }
  return parsed.data;
}

export async function getConversationDetail(
  conversationId: string
): Promise<ConversationDetailResponse> {
  const res = await fetch(
    `${API_BASE_URL}/api/conversations/${encodeURIComponent(conversationId)}`,
    {
      method: "GET",
      credentials: "include",
      cache: "no-store",
    }
  );
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  const json: unknown = await res.json();
  const parsed = ConversationDetailResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new ApiRequestError(500, "INVALID_RESPONSE", "Unexpected conversation detail response.");
  }
  return parsed.data;
}
