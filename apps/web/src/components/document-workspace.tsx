"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type DragEvent } from "react";
import {
  ALLOWED_ACCEPT_ATTRIBUTE,
  ALLOWED_EXTENSIONS,
  DANGEROUS_EXTENSIONS,
  FORMAT_CATEGORIES,
  FORMAT_CATEGORY_LABELS,
  PROCESSING_STAGES,
  PROCESSING_STAGE_LABELS,
  type DeletionJobSummary,
  type DocumentListItem,
  type DocumentUnitsResponse,
  type DocumentVersionSummary,
  type FormatCategory,
  type ProcessingStage,
} from "@virallens/shared";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Download,
  Eye,
  History,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
  Zap,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { FileTypeBadge } from "./brand-icons";
import { UploadDropLottie } from "./lottie-animations";
import {
  ApiRequestError,
  deleteDocument,
  getDocumentDownloadEndpoint,
  getDocumentExtractedUnits,
  getDocumentVersions,
  listDeletionJobs,
  listDocuments,
  replaceDocumentWithProgress,
  retryDeletionJob,
  retryDocumentExtraction,
  retryDocumentVersion,
  uploadDocumentWithProgress,
} from "@/lib/api-client";

const ALLOWED_EXT_SET = new Set(ALLOWED_EXTENSIONS);
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function isStageInFlight(stage: DocumentVersionSummary["processingStage"]): boolean {
  return stage !== "ready" && stage !== "failed";
}

export function DocumentWorkspace({
  initialDocuments,
  initialDeletionJobs = [],
}: {
  initialDocuments: DocumentListItem[];
  initialDeletionJobs?: DeletionJobSummary[];
}) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const replaceTargetDocRef = useRef<DocumentListItem | null>(null);

  const [autoOpenChat, setAutoOpenChat] = useState(false);
  const [autoWatchDocId, setAutoWatchDocId] = useState<string | null>(null);

  const [documents, setDocuments] = useState<DocumentListItem[]>(initialDocuments);
  const [deletionJobs, setDeletionJobs] = useState<DeletionJobSummary[]>(initialDeletionJobs);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<FormatCategory | "">("");
  const [stageFilter, setStageFilter] = useState<ProcessingStage | "">("");
  const [loadingList, setLoadingList] = useState(false);

  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadQueue, setUploadQueue] = useState<
    Array<{
      id: string;
      filename: string;
      status: "queued" | "uploading" | "uploaded" | "error";
      progress: number;
      message: string | null;
    }>
  >([]);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);

  const [replacingDocId, setReplacingDocId] = useState<string | null>(null);
  const [replaceProgress, setReplaceProgress] = useState(0);

  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [retryingDeletionId, setRetryingDeletionId] = useState<string | null>(null);

  const [expandedHistoryDocId, setExpandedHistoryDocId] = useState<string | null>(null);
  const [historyLoadingDocId, setHistoryLoadingDocId] = useState<string | null>(null);
  const [versionHistoryMap, setVersionHistoryMap] = useState<
    Record<string, DocumentVersionSummary[]>
  >({});

  const [deleteConfirmDoc, setDeleteConfirmDoc] = useState<DocumentListItem | null>(null);
  const [deletingDocId, setDeletingDocId] = useState<string | null>(null);

  const [inspectedDoc, setInspectedDoc] = useState<{
    title: string;
    data: DocumentUnitsResponse;
  } | null>(null);
  const [inspectLoadingId, setInspectLoadingId] = useState<string | null>(null);

  const hasPendingWork =
    documents.some((d) => isStageInFlight(d.latestVersion.processingStage)) ||
    deletionJobs.some((j) => j.status === "pending" || j.status === "processing");

  async function refreshList(
    opts: {
      search?: string;
      category?: FormatCategory | "";
      stage?: ProcessingStage | "";
      quiet?: boolean;
    } = {}
  ) {
    const nextSearch = opts.search ?? search;
    const nextCategory = opts.category ?? category;
    const nextStage = opts.stage ?? stageFilter;
    const quiet = opts.quiet ?? false;

    if (!quiet) {
      setLoadingList(true);
    }
    try {
      const [docsRes, delRes] = await Promise.all([
        listDocuments({
          search: nextSearch.trim() || undefined,
          category: nextCategory || undefined,
          stage: nextStage || undefined,
        }),
        listDeletionJobs(),
      ]);
      setDocuments(docsRes.documents);
      setDeletionJobs(delRes.jobs);
    } catch (err) {
      if (!quiet && err instanceof ApiRequestError) {
        setUploadError(err.message);
      }
    } finally {
      if (!quiet) {
        setLoadingList(false);
      }
    }
  }

  useEffect(() => {
    let cancelled = false;
    void Promise.all([listDocuments(), listDeletionJobs()])
      .then(([docsRes, delRes]) => {
        if (cancelled) return;
        setDocuments(docsRes.documents);
        setDeletionJobs(delRes.jobs);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!autoOpenChat || !autoWatchDocId) return;
    const watched = documents.find((d) => d.id === autoWatchDocId);
    if (watched?.activeVersion?.processingStage === "ready") {
      setAutoWatchDocId(null);
      router.push(`/workspace?documentId=${encodeURIComponent(watched.id)}`);
    }
  }, [autoOpenChat, autoWatchDocId, documents, router]);

  useEffect(() => {
    if (!hasPendingWork) return;
    const timer = setInterval(() => {
      void refreshList({ quiet: true });
      if (expandedHistoryDocId) {
        void getDocumentVersions(expandedHistoryDocId)
          .then((res) => {
            setVersionHistoryMap((prev) => ({
              ...prev,
              [expandedHistoryDocId]: res.versions,
            }));
          })
          .catch(() => undefined);
      }
    }, 2500);
    return () => clearInterval(timer);
  }, [hasPendingWork, search, category, stageFilter, expandedHistoryDocId]);

  function validateClientFile(file: File): string | null {
    if (file.size <= 0) {
      return "Cannot upload an empty file.";
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      return "File exceeds the 25 MB upload limit.";
    }
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
    if (!ext || ext === file.name.toLowerCase()) {
      return "File must include a supported extension.";
    }
    if (DANGEROUS_EXTENSIONS.has(ext)) {
      return `Files with ".${ext}" extension are blocked for security reasons.`;
    }
    if (!ALLOWED_EXT_SET.has(ext)) {
      return `Unsupported file extension ".${ext}".`;
    }
    return null;
  }

  async function handleFilesUpload(files: File[]) {
    if (files.length === 0) return;
    setUploadError(null);
    setUploadSuccess(null);
    setUploading(true);
    setUploadProgress(0);

    const queueItems: Array<{
      id: string;
      file: File;
      filename: string;
      status: "queued" | "uploading" | "uploaded" | "error";
      progress: number;
      message: string | null;
    }> = files.map((file, idx) => ({
      id: `${Date.now()}-${idx}-${file.name}`,
      file,
      filename: file.name,
      status: "queued",
      progress: 0,
      message: null,
    }));

    setUploadQueue(
      queueItems.map(({ id, filename, status, progress, message }) => ({
        id,
        filename,
        status,
        progress,
        message,
      }))
    );

    let successCount = 0;
    let firstError: string | null = null;
    let lastSuccessName = "";
    let lastDetectedFormat = "";

    try {
      for (const item of queueItems) {
        const clientError = validateClientFile(item.file);
        if (clientError) {
          firstError = firstError ?? clientError;
          setUploadQueue((prev) =>
            prev.map((q) =>
              q.id === item.id ? { ...q, status: "error", message: clientError } : q
            )
          );
          continue;
        }

        setUploadQueue((prev) =>
          prev.map((q) => (q.id === item.id ? { ...q, status: "uploading", progress: 0 } : q))
        );

        try {
          const res = await uploadDocumentWithProgress(item.file, {
            onProgress: (pct) => {
              setUploadProgress(pct);
              setUploadQueue((prev) =>
                prev.map((q) => (q.id === item.id ? { ...q, progress: pct } : q))
              );
            },
          });
          successCount += 1;
          lastSuccessName = res.document.originalFilename;
          lastDetectedFormat = res.document.latestVersion.detectedFormat.toUpperCase();
          if (autoOpenChat && queueItems.length === 1) {
            setAutoWatchDocId(res.document.id);
          }
          setUploadQueue((prev) =>
            prev.map((q) =>
              q.id === item.id
                ? {
                    ...q,
                    status: "uploaded",
                    progress: 100,
                    message: `${lastDetectedFormat} stored — extraction & indexing queued.`,
                  }
                : q
            )
          );
        } catch (err) {
          const errMsg =
            err instanceof ApiRequestError ? err.message : "Upload failed. Please try again.";
          firstError = firstError ?? errMsg;
          setUploadQueue((prev) =>
            prev.map((q) => (q.id === item.id ? { ...q, status: "error", message: errMsg } : q))
          );
        }
      }

      if (firstError) {
        setUploadError(firstError);
      }

      if (successCount === 1) {
        setUploadSuccess(
          `Uploaded "${lastSuccessName}" (${lastDetectedFormat}) into private storage. Extraction & indexing queued.`
        );
      } else if (successCount > 1) {
        setUploadSuccess(
          `Uploaded ${successCount} files into private storage. Extraction & indexing queued for each file.`
        );
      }

      if (successCount > 0) {
        await refreshList();
      }
    } finally {
      setUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  }

  async function handleFileReplace(doc: DocumentListItem, file: File) {
    setUploadError(null);
    setUploadSuccess(null);

    const clientError = validateClientFile(file);
    if (clientError) {
      setUploadError(clientError);
      return;
    }

    setReplacingDocId(doc.id);
    setReplaceProgress(0);
    try {
      const res = await replaceDocumentWithProgress(doc.id, file, {
        onProgress: (pct) => setReplaceProgress(pct),
      });
      setUploadSuccess(
        `Queued replacement v${res.version.versionNumber} for "${doc.title}". Existing active version remains searchable until v${res.version.versionNumber} finishes indexing.`
      );
      await refreshList();
      if (expandedHistoryDocId === doc.id) {
        const hist = await getDocumentVersions(doc.id);
        setVersionHistoryMap((prev) => ({ ...prev, [doc.id]: hist.versions }));
      }
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setUploadError(err.message);
      } else {
        setUploadError("Document replacement upload failed.");
      }
    } finally {
      setReplacingDocId(null);
      replaceTargetDocRef.current = null;
      if (replaceInputRef.current) {
        replaceInputRef.current.value = "";
      }
    }
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    const files = Array.from(event.dataTransfer.files);
    if (files.length > 0) {
      void handleFilesUpload(files);
    }
  }

  async function handleRetry(docId: string, versionId?: string) {
    setUploadError(null);
    setRetryingId(versionId ?? docId);
    try {
      if (versionId) {
        await retryDocumentVersion(docId, versionId);
      } else {
        await retryDocumentExtraction(docId);
      }
      await refreshList();
      if (expandedHistoryDocId === docId) {
        const hist = await getDocumentVersions(docId);
        setVersionHistoryMap((prev) => ({ ...prev, [docId]: hist.versions }));
      }
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setUploadError(err.message);
      }
    } finally {
      setRetryingId(null);
    }
  }

  async function handleToggleHistory(docId: string) {
    if (expandedHistoryDocId === docId) {
      setExpandedHistoryDocId(null);
      return;
    }
    setUploadError(null);
    setExpandedHistoryDocId(docId);
    setHistoryLoadingDocId(docId);
    try {
      const res = await getDocumentVersions(docId);
      setVersionHistoryMap((prev) => ({ ...prev, [docId]: res.versions }));
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setUploadError(err.message);
      }
    } finally {
      setHistoryLoadingDocId(null);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteConfirmDoc) return;
    const targetDoc = deleteConfirmDoc;
    setUploadError(null);
    setUploadSuccess(null);
    setDeletingDocId(targetDoc.id);
    try {
      const res = await deleteDocument(targetDoc.id);
      setDeleteConfirmDoc(null);
      if (expandedHistoryDocId === targetDoc.id) {
        setExpandedHistoryDocId(null);
      }
      if (inspectedDoc && inspectedDoc.data.documentId === targetDoc.id) {
        setInspectedDoc(null);
      }
      setUploadSuccess(res.message);
      await refreshList();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setUploadError(err.message);
      } else {
        setUploadError("Failed to initiate document deletion.");
      }
    } finally {
      setDeletingDocId(null);
    }
  }

  async function handleRetryDeletionJob(jobId: string) {
    setUploadError(null);
    setRetryingDeletionId(jobId);
    try {
      await retryDeletionJob(jobId);
      await refreshList();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setUploadError(err.message);
      }
    } finally {
      setRetryingDeletionId(null);
    }
  }

  async function handleInspect(doc: DocumentListItem) {
    setUploadError(null);
    setInspectLoadingId(doc.id);
    try {
      const data = await getDocumentExtractedUnits(doc.id);
      setInspectedDoc({ title: doc.title, data });
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setUploadError(err.message);
      }
    } finally {
      setInspectLoadingId(null);
    }
  }

  return (
    <div className="space-y-8">
      {/* Hidden input used by row-level Replace actions */}
      <input
        ref={replaceInputRef}
        type="file"
        accept={ALLOWED_ACCEPT_ATTRIBUTE}
        disabled={replacingDocId !== null}
        aria-label="Choose replacement file"
        data-testid="replace-file-input"
        onChange={(e) => {
          const file = e.target.files?.[0];
          const target = replaceTargetDocRef.current;
          if (file && target) {
            void handleFileReplace(target, file);
          }
        }}
        className="sr-only"
      />

      {/* Upload Dropzone Hero */}
      <section aria-labelledby="upload-heading" className="space-y-4">
        <div className="flex flex-col items-center justify-between gap-3 sm:flex-row">
          <div>
            <h2 id="upload-heading" className="text-sm font-semibold text-ink-primary">
              Upload documents
            </h2>
            <p className="text-xs text-ink-secondary">
              Max 25 MB per file · Private encrypted storage · Hybrid retrieval &amp; OCR ready
            </p>
          </div>

          {/* Mode pill matching reference UI (real Auto-Open toggle) */}
          <div
            role="group"
            aria-label="Upload mode"
            className="inline-flex items-center rounded-full border border-line-subtle bg-white p-1 shadow-xs"
          >
            <button
              type="button"
              onClick={() => {
                setAutoOpenChat(false);
                setAutoWatchDocId(null);
              }}
              aria-pressed={!autoOpenChat}
              className={`rounded-full px-3 py-1 text-xs font-medium transition-all ${
                !autoOpenChat
                  ? "bg-surface-secondary text-ink-primary shadow-2xs ring-1 ring-line-subtle"
                  : "text-ink-secondary hover:text-ink-primary"
              }`}
            >
              Library Queue
            </button>
            <button
              type="button"
              onClick={() => setAutoOpenChat(true)}
              aria-pressed={autoOpenChat}
              className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium transition-all ${
                autoOpenChat
                  ? "bg-brand-tint text-brand-primary ring-1 ring-brand-primary/20"
                  : "text-ink-secondary hover:text-ink-primary"
              }`}
            >
              <Zap className="h-3 w-3" aria-hidden="true" />
              <span>Turbo Auto-Chat</span>
            </button>
          </div>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={`rounded-2xl border border-dashed p-8 text-center transition-all duration-200 ${
            dragging
              ? "border-brand-primary bg-brand-tint/60 shadow-[0_0_0_4px_rgba(99,91,255,0.08)]"
              : "border-line-subtle bg-gradient-to-b from-white to-surface-secondary/60 hover:border-brand-primary/40"
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept={ALLOWED_ACCEPT_ATTRIBUTE}
            disabled={uploading}
            aria-label="Choose a file to upload"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              if (files.length > 0) {
                void handleFilesUpload(files);
              }
            }}
            className="sr-only"
          />

          <UploadDropLottie active={dragging || uploading} />

          <div className="mt-5">
            {uploading ? (
              <div className="mx-auto max-w-xs space-y-2.5">
                <div className="inline-flex items-center gap-2 rounded-xl bg-brand-tint px-4 py-2 text-xs font-semibold text-brand-primary">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Uploading &amp; verifying ({uploadProgress}%)</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-line-subtle">
                  <div
                    className="h-full rounded-full bg-vl-gradient transition-all duration-150"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex min-w-[240px] items-center justify-center gap-2 rounded-xl bg-vl-gradient px-6 py-3 text-sm font-semibold text-white shadow-[0_6px_20px_rgba(99,91,255,0.28)] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_10px_24px_rgba(99,91,255,0.34)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-2"
              >
                <Upload className="h-4 w-4" aria-hidden="true" />
                <span>Click or drag here to upload</span>
              </button>
            )}
          </div>

          <p className="mx-auto mt-4 max-w-xl text-xs leading-relaxed text-ink-secondary">
            File types supported: PDF, DOCX, DOC, TXT, RTF, ODT, XLSX, XLS, CSV, ODS, PPTX, PPT,
            ODP, HTML, XML, JSON, MD, EML, MSG, Images &amp; Source Code · Max file size: 25 MB
          </p>

          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-line-subtle bg-white px-3 py-1.5 text-xs font-medium text-ink-primary shadow-2xs">
              <span>Multi-format indexing</span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={autoOpenChat}
              onClick={() => setAutoOpenChat((v) => !v)}
              className="inline-flex items-center gap-2 rounded-full border border-line-subtle bg-white px-3 py-1.5 text-xs font-medium text-ink-primary shadow-2xs transition-colors hover:bg-surface-secondary"
            >
              <span>Auto-open Chat</span>
              <span
                className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${
                  autoOpenChat ? "bg-brand-primary" : "bg-slate-200"
                }`}
              >
                <span
                  className={`inline-block h-3 w-3 transform rounded-full bg-white shadow transition-transform ${
                    autoOpenChat ? "translate-x-3.5" : "translate-x-0.5"
                  }`}
                />
              </span>
            </button>
            <Link
              href="/workspace"
              className="inline-flex items-center gap-1.5 rounded-full border border-line-subtle bg-white px-3 py-1.5 text-xs font-medium text-ink-primary shadow-2xs transition-colors hover:border-brand-primary/40 hover:text-brand-primary"
            >
              <span>Open Chat Workspace</span>
            </Link>
          </div>
        </div>

        {uploadQueue.length > 1 ||
        uploadQueue.some((q) => q.status === "uploading" || q.status === "queued") ? (
          <ul
            aria-label="Upload progress queue"
            data-testid="upload-queue"
            className="divide-y divide-line-subtle rounded-md border border-line-subtle bg-surface-page text-xs"
          >
            {uploadQueue.map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-3 px-3 py-2">
                <div className="min-w-0">
                  <p className="truncate font-medium text-ink-primary">{item.filename}</p>
                  {item.message ? (
                    <p
                      className={
                        item.status === "error" ? "text-status-error" : "text-ink-secondary"
                      }
                    >
                      {item.message}
                    </p>
                  ) : null}
                </div>
                <span className="shrink-0 tabular-nums text-ink-secondary">
                  {item.status === "uploading"
                    ? `${item.progress}%`
                    : item.status === "uploaded"
                      ? "Stored"
                      : item.status === "error"
                        ? "Failed"
                        : "Queued"}
                </span>
              </li>
            ))}
          </ul>
        ) : null}

        {uploadError ? (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-md border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-status-error"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{uploadError}</span>
          </div>
        ) : null}

        {uploadSuccess ? (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-md border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-sm text-status-success"
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{uploadSuccess}</span>
          </div>
        ) : null}
      </section>

      {/* Document Library */}
      <section aria-labelledby="library-heading" className="space-y-4">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <h2 id="library-heading" className="text-sm font-semibold text-ink-primary">
            Your documents ({documents.length})
          </h2>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-ink-secondary"
                aria-hidden="true"
              />
              <input
                type="search"
                value={search}
                onChange={(e) => {
                  const val = e.target.value;
                  setSearch(val);
                  void refreshList({ search: val });
                }}
                placeholder="Search files..."
                aria-label="Search uploaded documents"
                className="w-full rounded-md border border-line-subtle bg-surface-page py-1.5 pl-9 pr-3 text-sm text-ink-primary placeholder:text-ink-secondary/70 focus:border-brand-primary focus:outline-none focus:ring-2 focus:ring-brand-primary/20 sm:w-52"
              />
            </div>

            <select
              value={category}
              onChange={(e) => {
                const val = e.target.value as FormatCategory | "";
                setCategory(val);
                void refreshList({ category: val });
              }}
              aria-label="Filter by format category"
              className="rounded-md border border-line-subtle bg-surface-page px-3 py-1.5 text-sm text-ink-primary focus:border-brand-primary focus:outline-none focus:ring-2 focus:ring-brand-primary/20"
            >
              <option value="">All categories</option>
              {FORMAT_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {FORMAT_CATEGORY_LABELS[cat]}
                </option>
              ))}
            </select>

            <select
              value={stageFilter}
              onChange={(e) => {
                const val = e.target.value as ProcessingStage | "";
                setStageFilter(val);
                void refreshList({ stage: val });
              }}
              aria-label="Filter by processing stage"
              className="rounded-md border border-line-subtle bg-surface-page px-3 py-1.5 text-sm text-ink-primary focus:border-brand-primary focus:outline-none focus:ring-2 focus:ring-brand-primary/20"
            >
              <option value="">All statuses</option>
              {PROCESSING_STAGES.map((stage) => (
                <option key={stage} value={stage}>
                  {PROCESSING_STAGE_LABELS[stage]}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="overflow-hidden rounded-2xl border border-line-subtle bg-surface-page shadow-2xs">
          {loadingList ? (
            <div className="flex items-center justify-center gap-2 p-10 text-sm text-ink-secondary">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Refreshing documents...</span>
            </div>
          ) : documents.length === 0 ? (
            <div className="p-10 text-center">
              <p className="text-sm font-medium text-ink-primary">No documents uploaded yet</p>
              <p className="mt-1 text-xs text-ink-secondary">
                Upload a supported document, spreadsheet, presentation, image, email, or code file
                above to store it in your private workspace.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-line-subtle">
              {documents.map((doc) => {
                const latest = doc.latestVersion;
                const active = doc.activeVersion ?? (latest.isActive ? latest : null);
                const hasPendingReplacement = active !== null && latest.id !== active.id;
                const displayVersion = active ?? latest;
                const isReplacingThis = replacingDocId === doc.id;
                const isHistoryOpen = expandedHistoryDocId === doc.id;
                const historyVersions = versionHistoryMap[doc.id] ?? [];

                return (
                  <div key={doc.id} data-testid={`document-row-${doc.id}`}>
                    <div className="flex flex-col justify-between gap-3 px-4 py-3.5 transition-colors hover:bg-surface-secondary/50 lg:flex-row lg:items-center">
                      <div className="flex min-w-0 items-start gap-3">
                        <div className="mt-0.5">
                          <FileTypeBadge
                            formatCategory={displayVersion.formatCategory}
                            detectedFormat={displayVersion.detectedFormat}
                            size="md"
                          />
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-ink-primary">
                            {doc.title}
                          </p>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-secondary tabular-nums">
                            <span>{displayVersion.originalFilename ?? doc.originalFilename}</span>
                            <span>·</span>
                            <span className="uppercase">{displayVersion.detectedFormat}</span>
                            <span>·</span>
                            <span>{formatBytes(displayVersion.fileSizeBytes)}</span>
                            <span>·</span>
                            <span>
                              {active
                                ? `Active v${active.versionNumber}`
                                : `v${latest.versionNumber}`}
                            </span>
                            {(doc.versionCount ?? 1) > 1 ? (
                              <>
                                <span>·</span>
                                <span>{doc.versionCount} versions</span>
                              </>
                            ) : null}
                            <span>·</span>
                            <span>{formatDate(doc.createdAt)}</span>
                          </div>

                          {/* Replacement status alert when latest != active */}
                          {hasPendingReplacement ? (
                            <p
                              data-testid={`replacement-status-${doc.id}`}
                              className={`mt-1 text-xs ${
                                latest.processingStage === "failed"
                                  ? "text-status-warning"
                                  : "text-brand-primary"
                              }`}
                            >
                              {latest.processingStage === "failed"
                                ? `Replacement v${latest.versionNumber} failed (${latest.errorMessage ?? "Processing error"}) — Active v${active.versionNumber} preserved.`
                                : `Replacement v${latest.versionNumber}: ${PROCESSING_STAGE_LABELS[latest.processingStage]} (Active v${active.versionNumber} stays available).`}
                            </p>
                          ) : latest.processingStage === "failed" && latest.errorMessage ? (
                            <p className="mt-1 text-xs text-status-error">{latest.errorMessage}</p>
                          ) : null}
                        </div>
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        {active ? (
                          <span
                            data-testid={`active-badge-${doc.id}`}
                            className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-status-success"
                          >
                            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                            Active v{active.versionNumber}
                          </span>
                        ) : (
                          <span className="inline-flex items-center rounded-full border border-line-subtle bg-surface-secondary px-2.5 py-0.5 text-xs font-medium text-ink-secondary">
                            {PROCESSING_STAGE_LABELS[latest.processingStage]}
                          </span>
                        )}

                        {active || latest.extractionStatus === "succeeded" ? (
                          <>
                            <Link
                              href={`/workspace?documentId=${encodeURIComponent(doc.id)}`}
                              className="inline-flex items-center gap-1.5 rounded-md bg-brand-primary px-2.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-brand-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-2"
                            >
                              <span>Open in Viewer</span>
                            </Link>
                            <button
                              type="button"
                              onClick={() => void handleInspect(doc)}
                              disabled={inspectLoadingId === doc.id}
                              className="inline-flex items-center gap-1.5 rounded-md border border-line-subtle bg-surface-page px-2.5 py-1.5 text-xs font-medium text-ink-primary transition-colors hover:bg-surface-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-2"
                            >
                              <Eye className="h-3.5 w-3.5 text-ink-secondary" aria-hidden="true" />
                              <span>
                                {inspectLoadingId === doc.id ? "Loading..." : "Extracted"}
                              </span>
                            </button>
                          </>
                        ) : null}

                        {latest.processingStage === "failed" ? (
                          <button
                            type="button"
                            onClick={() => void handleRetry(doc.id, latest.id)}
                            disabled={retryingId === latest.id || retryingId === doc.id}
                            className="inline-flex items-center gap-1.5 rounded-md border border-line-subtle bg-surface-page px-2.5 py-1.5 text-xs font-medium text-brand-primary transition-colors hover:bg-brand-tint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-2"
                          >
                            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              {retryingId === latest.id
                                ? "Retrying..."
                                : `Retry v${latest.versionNumber}`}
                            </span>
                          </button>
                        ) : null}

                        <button
                          type="button"
                          data-testid={`replace-btn-${doc.id}`}
                          disabled={replacingDocId !== null}
                          onClick={() => {
                            replaceTargetDocRef.current = doc;
                            replaceInputRef.current?.click();
                          }}
                          className="inline-flex items-center gap-1.5 rounded-md border border-line-subtle bg-surface-page px-2.5 py-1.5 text-xs font-medium text-ink-primary transition-colors hover:bg-surface-secondary disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-2"
                        >
                          {isReplacingThis ? (
                            <Loader2
                              className="h-3.5 w-3.5 animate-spin text-brand-primary"
                              aria-hidden="true"
                            />
                          ) : (
                            <RefreshCw
                              className="h-3.5 w-3.5 text-ink-secondary"
                              aria-hidden="true"
                            />
                          )}
                          <span>{isReplacingThis ? `${replaceProgress}%` : "Replace"}</span>
                        </button>

                        <button
                          type="button"
                          data-testid={`versions-btn-${doc.id}`}
                          onClick={() => void handleToggleHistory(doc.id)}
                          className="inline-flex items-center gap-1.5 rounded-md border border-line-subtle bg-surface-page px-2.5 py-1.5 text-xs font-medium text-ink-primary transition-colors hover:bg-surface-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-2"
                        >
                          <History className="h-3.5 w-3.5 text-ink-secondary" aria-hidden="true" />
                          <span>Versions ({doc.versionCount ?? 1})</span>
                        </button>

                        <a
                          href={getDocumentDownloadEndpoint(doc.id, active?.id)}
                          className="inline-flex items-center gap-1.5 rounded-md border border-line-subtle bg-surface-page px-2.5 py-1.5 text-xs font-medium text-ink-primary transition-colors hover:bg-surface-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-2"
                        >
                          <Download className="h-3.5 w-3.5 text-ink-secondary" aria-hidden="true" />
                          <span>Download</span>
                        </a>

                        <button
                          type="button"
                          data-testid={`delete-btn-${doc.id}`}
                          onClick={() => setDeleteConfirmDoc(doc)}
                          aria-label={`Delete ${doc.title}`}
                          className="inline-flex items-center gap-1.5 rounded-md border border-red-200 bg-surface-page px-2.5 py-1.5 text-xs font-medium text-status-error transition-colors hover:bg-red-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-status-error focus-visible:ring-offset-2"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Delete</span>
                        </button>
                      </div>
                    </div>

                    {/* Expandable Version History */}
                    {isHistoryOpen ? (
                      <div
                        data-testid={`version-history-${doc.id}`}
                        className="border-t border-line-subtle bg-surface-secondary px-4 py-3"
                      >
                        <div className="mb-2 flex items-center justify-between">
                          <h3 className="text-xs font-semibold text-ink-primary">
                            Version History — {doc.title}
                          </h3>
                          <button
                            type="button"
                            onClick={() => setExpandedHistoryDocId(null)}
                            className="text-xs text-ink-secondary hover:text-ink-primary"
                          >
                            Close
                          </button>
                        </div>

                        {historyLoadingDocId === doc.id ? (
                          <div className="flex items-center gap-2 py-2 text-xs text-ink-secondary">
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                            <span>Loading versions...</span>
                          </div>
                        ) : (
                          <div className="space-y-2">
                            {historyVersions.map((ver) => (
                              <div
                                key={ver.id}
                                className="flex flex-col justify-between gap-2 rounded-md border border-line-subtle bg-surface-page px-3 py-2 text-xs sm:flex-row sm:items-center"
                              >
                                <div className="min-w-0 space-y-0.5">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-semibold text-ink-primary">
                                      v{ver.versionNumber}
                                    </span>
                                    <span className="truncate text-ink-secondary">
                                      {ver.originalFilename ?? doc.originalFilename}
                                    </span>
                                    {ver.isActive ? (
                                      <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-status-success">
                                        Active
                                      </span>
                                    ) : ver.processingStage === "failed" ? (
                                      <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-medium text-status-error">
                                        Failed
                                      </span>
                                    ) : ver.processingStage === "ready" ? (
                                      <span className="rounded-full bg-surface-secondary px-2 py-0.5 text-[11px] text-ink-secondary">
                                        Superseded
                                      </span>
                                    ) : (
                                      <span className="rounded-full bg-brand-tint px-2 py-0.5 text-[11px] font-medium text-brand-primary">
                                        {PROCESSING_STAGE_LABELS[ver.processingStage]}
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-[11px] text-ink-secondary tabular-nums">
                                    {ver.detectedFormat.toUpperCase()} ·{" "}
                                    {formatBytes(ver.fileSizeBytes)} · {ver.chunkCount} chunks ·{" "}
                                    {formatDate(ver.createdAt)}
                                  </p>
                                  {ver.errorMessage ? (
                                    <p className="text-[11px] text-status-error">
                                      {ver.errorMessage}
                                    </p>
                                  ) : null}
                                </div>

                                <div className="flex shrink-0 items-center gap-2">
                                  {ver.processingStage === "failed" ? (
                                    <button
                                      type="button"
                                      onClick={() => void handleRetry(doc.id, ver.id)}
                                      disabled={retryingId === ver.id}
                                      className="inline-flex items-center gap-1 rounded border border-line-subtle px-2 py-1 text-[11px] font-medium text-brand-primary hover:bg-brand-tint"
                                    >
                                      <RotateCcw className="h-3 w-3" aria-hidden="true" />
                                      <span>Retry</span>
                                    </button>
                                  ) : null}
                                  <a
                                    href={getDocumentDownloadEndpoint(doc.id, ver.id)}
                                    className="inline-flex items-center gap-1 rounded border border-line-subtle px-2 py-1 text-[11px] font-medium text-ink-primary hover:bg-surface-secondary"
                                  >
                                    <Download
                                      className="h-3 w-3 text-ink-secondary"
                                      aria-hidden="true"
                                    />
                                    <span>Download v{ver.versionNumber}</span>
                                  </a>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Durable Deletion Cleanup Status */}
      {deletionJobs.length > 0 ? (
        <section
          aria-labelledby="deletions-heading"
          data-testid="deletion-jobs-section"
          className="space-y-3"
        >
          <h2 id="deletions-heading" className="text-sm font-semibold text-ink-primary">
            Deletion cleanup queue ({deletionJobs.length})
          </h2>
          <div className="divide-y divide-line-subtle overflow-hidden rounded-lg border border-line-subtle bg-surface-page">
            {deletionJobs.map((job) => (
              <div
                key={job.id}
                data-testid={`deletion-job-${job.id}`}
                className="flex flex-col justify-between gap-2 px-4 py-3 text-xs sm:flex-row sm:items-center"
              >
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-ink-primary">
                      {job.documentTitle ?? "Deleted document"}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        job.status === "completed"
                          ? "bg-emerald-50 text-status-success"
                          : job.status === "failed"
                            ? "bg-red-50 text-status-error"
                            : "bg-amber-50 text-status-warning"
                      }`}
                    >
                      {job.status === "completed"
                        ? "Permanently deleted"
                        : job.status === "failed"
                          ? "Cleanup failed"
                          : job.status === "processing"
                            ? "Cleaning storage & DB..."
                            : "Queued for cleanup"}
                    </span>
                  </div>
                  <p className="text-[11px] text-ink-secondary tabular-nums">
                    Attempts: {job.retryCount}/{job.maxAttempts} · Remaining objects:{" "}
                    {job.remainingStorageObjects}
                    {job.completedAt ? ` · Completed ${formatDate(job.completedAt)}` : ""}
                  </p>
                  {job.errorMessage ? (
                    <p className="text-[11px] text-status-error">{job.errorMessage}</p>
                  ) : null}
                </div>

                {job.status === "failed" ? (
                  <button
                    type="button"
                    onClick={() => void handleRetryDeletionJob(job.id)}
                    disabled={retryingDeletionId === job.id}
                    className="inline-flex items-center gap-1.5 self-start rounded-md border border-line-subtle bg-surface-page px-2.5 py-1.5 text-xs font-medium text-brand-primary hover:bg-brand-tint sm:self-center"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{retryingDeletionId === job.id ? "Retrying..." : "Retry cleanup"}</span>
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* Extracted Units Quick Drawer */}
      {inspectedDoc ? (
        <section
          aria-label="Extracted content preview"
          className="rounded-lg border border-line-subtle bg-surface-secondary p-5"
        >
          <div className="flex items-center justify-between border-b border-line-subtle pb-3">
            <div>
              <h3 className="text-sm font-semibold text-ink-primary">
                Extracted units: {inspectedDoc.title} (v{inspectedDoc.data.versionNumber})
              </h3>
              <p className="text-xs text-ink-secondary tabular-nums">
                {inspectedDoc.data.total} extracted units with preserved source provenance
              </p>
            </div>
            <button
              type="button"
              onClick={() => setInspectedDoc(null)}
              aria-label="Close extracted content preview"
              className="rounded-md p-1 text-ink-secondary hover:bg-surface-page hover:text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <div className="mt-4 max-h-96 space-y-3 overflow-y-auto">
            {inspectedDoc.data.units.map((unit) => (
              <div
                key={unit.id}
                className="rounded-md border border-line-subtle bg-surface-page p-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-secondary">
                  <span className="font-medium text-brand-primary">{unit.sourceLabel}</span>
                  <span className="uppercase">{unit.contentType}</span>
                </div>
                <pre className="mt-2 whitespace-pre-wrap break-words font-sans text-xs leading-5 text-ink-primary">
                  {unit.content.slice(0, 1500)}
                </pre>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* Permanent Deletion Confirmation Dialog */}
      {deleteConfirmDoc ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-dialog-title"
          data-testid="delete-confirm-dialog"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        >
          <div className="w-full max-w-md rounded-lg border border-line-subtle bg-surface-page p-5 shadow-lg">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-red-50 text-status-error">
                <AlertTriangle className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="space-y-2">
                <h3 id="delete-dialog-title" className="text-sm font-semibold text-ink-primary">
                  Permanently delete “{deleteConfirmDoc.title}”?
                </h3>
                <p className="text-xs leading-relaxed text-ink-secondary">
                  This immediately removes the document from search, Q&amp;A, downloads, and
                  previews. A durable background job will permanently remove all{" "}
                  {deleteConfirmDoc.versionCount ?? 1} version(s) from private object storage, plus
                  extracted units, vector embeddings, full-text indexes, and citations referencing
                  this document.
                </p>
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={deletingDocId !== null}
                onClick={() => setDeleteConfirmDoc(null)}
                className="rounded-md border border-line-subtle bg-surface-page px-3 py-1.5 text-xs font-medium text-ink-primary hover:bg-surface-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="confirm-delete-btn"
                disabled={deletingDocId !== null}
                onClick={() => void handleConfirmDelete()}
                className="inline-flex items-center gap-1.5 rounded-md bg-status-error px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-status-error"
              >
                {deletingDocId ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{deletingDocId ? "Deleting..." : "Delete permanently"}</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
