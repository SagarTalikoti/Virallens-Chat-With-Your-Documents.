"use client";

import Link from "next/link";
import { useRef, useState, type DragEvent } from "react";
import {
  ALLOWED_ACCEPT_ATTRIBUTE,
  ALLOWED_EXTENSIONS,
  DANGEROUS_EXTENSIONS,
  FORMAT_CATEGORIES,
  FORMAT_CATEGORY_LABELS,
  PROCESSING_STAGE_LABELS,
  type DocumentListItem,
  type DocumentUnitsResponse,
  type FormatCategory,
} from "@virallens/shared";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Eye,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Loader2,
  Mail,
  Presentation,
  RotateCcw,
  Search,
  Upload,
  X,
} from "lucide-react";
import {
  ApiRequestError,
  getDocumentDownloadEndpoint,
  getDocumentExtractedUnits,
  listDocuments,
  retryDocumentExtraction,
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

function CategoryIcon({ category }: { category: FormatCategory }) {
  switch (category) {
    case "spreadsheet":
      return <FileSpreadsheet className="h-4 w-4 text-ink-secondary" aria-hidden="true" />;
    case "presentation":
      return <Presentation className="h-4 w-4 text-ink-secondary" aria-hidden="true" />;
    case "image":
      return <ImageIcon className="h-4 w-4 text-ink-secondary" aria-hidden="true" />;
    case "email":
      return <Mail className="h-4 w-4 text-ink-secondary" aria-hidden="true" />;
    case "code":
    case "web_data":
      return <FileCode2 className="h-4 w-4 text-ink-secondary" aria-hidden="true" />;
    default:
      return <FileText className="h-4 w-4 text-ink-secondary" aria-hidden="true" />;
  }
}

export function DocumentWorkspace({ initialDocuments }: { initialDocuments: DocumentListItem[] }) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [documents, setDocuments] = useState<DocumentListItem[]>(initialDocuments);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<FormatCategory | "">("");
  const [loadingList, setLoadingList] = useState(false);

  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [inspectedDoc, setInspectedDoc] = useState<{
    title: string;
    data: DocumentUnitsResponse;
  } | null>(null);
  const [inspectLoadingId, setInspectLoadingId] = useState<string | null>(null);

  async function refreshList(nextSearch: string, nextCategory: FormatCategory | "") {
    setLoadingList(true);
    try {
      const res = await listDocuments({
        search: nextSearch.trim() || undefined,
        category: nextCategory || undefined,
      });
      setDocuments(res.documents);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setUploadError(err.message);
      }
    } finally {
      setLoadingList(false);
    }
  }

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

  async function handleFileUpload(file: File) {
    setUploadError(null);
    setUploadSuccess(null);

    const clientError = validateClientFile(file);
    if (clientError) {
      setUploadError(clientError);
      return;
    }

    setUploading(true);
    setUploadProgress(0);
    try {
      const res = await uploadDocumentWithProgress(file, {
        onProgress: (pct) => setUploadProgress(pct),
      });
      setUploadSuccess(
        `Uploaded "${res.document.originalFilename}" (${res.document.latestVersion.detectedFormat.toUpperCase()}) into private storage. Extraction is queued for the ingestion stage.`
      );
      await refreshList(search, category);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setUploadError(err.message);
      } else {
        setUploadError("Upload failed. Please try again.");
      }
    } finally {
      setUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (file) {
      void handleFileUpload(file);
    }
  }

  async function handleRetry(docId: string) {
    setUploadError(null);
    setRetryingId(docId);
    try {
      await retryDocumentExtraction(docId);
      await refreshList(search, category);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setUploadError(err.message);
      }
    } finally {
      setRetryingId(null);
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
      {/* Upload Dropzone */}
      <section aria-labelledby="upload-heading" className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 id="upload-heading" className="text-sm font-semibold text-ink-primary">
            Upload file
          </h2>
          <span className="text-xs text-ink-secondary">Max 25 MB · Private storage</span>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={`rounded-lg border border-dashed p-6 text-center transition-colors ${
            dragging
              ? "border-brand-primary bg-brand-tint"
              : "border-line-subtle bg-surface-secondary"
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept={ALLOWED_ACCEPT_ATTRIBUTE}
            disabled={uploading}
            aria-label="Choose a file to upload"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                void handleFileUpload(file);
              }
            }}
            className="sr-only"
          />

          <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-md border border-line-subtle bg-surface-page text-brand-primary">
            {uploading ? (
              <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
            ) : (
              <Upload className="h-5 w-5" aria-hidden="true" />
            )}
          </div>

          <p className="mt-3 text-sm font-medium text-ink-primary">
            {uploading
              ? `Uploading & inspecting file (${uploadProgress}%)`
              : "Drag and drop a supported file here, or choose a file"}
          </p>
          <p className="mt-1 text-xs text-ink-secondary">
            Documents (PDF, DOCX, DOC, TXT, RTF, ODT), Spreadsheets (XLSX, XLS, CSV, ODS),
            Presentations (PPTX, PPT, ODP), Web/Data (HTML, XML, JSON, MD), Email (EML, MSG), Images
            (PNG, JPG, TIFF, WEBP), and Source Code.
          </p>

          {uploading ? (
            <div className="mx-auto mt-4 max-w-xs">
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-line-subtle">
                <div
                  className="h-full bg-brand-primary transition-all"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="mt-4 inline-flex items-center gap-2 rounded-md bg-brand-primary px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-brand-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-2"
            >
              <Upload className="h-4 w-4" aria-hidden="true" />
              <span>Select file</span>
            </button>
          )}
        </div>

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
                  void refreshList(val, category);
                }}
                placeholder="Search files..."
                aria-label="Search uploaded documents"
                className="w-full rounded-md border border-line-subtle bg-surface-page py-1.5 pl-9 pr-3 text-sm text-ink-primary placeholder:text-ink-secondary/70 focus:border-brand-primary focus:outline-none focus:ring-2 focus:ring-brand-primary/20 sm:w-56"
              />
            </div>

            <select
              value={category}
              onChange={(e) => {
                const val = e.target.value as FormatCategory | "";
                setCategory(val);
                void refreshList(search, val);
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
          </div>
        </div>

        <div className="overflow-hidden rounded-lg border border-line-subtle bg-surface-page">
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
                const v = doc.latestVersion;
                return (
                  <div
                    key={doc.id}
                    className="flex flex-col justify-between gap-3 px-4 py-3.5 sm:flex-row sm:items-center"
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-line-subtle bg-surface-secondary">
                        <CategoryIcon category={v.formatCategory} />
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-ink-primary">{doc.title}</p>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-secondary tabular-nums">
                          <span>{doc.originalFilename}</span>
                          <span>·</span>
                          <span className="uppercase">{v.detectedFormat}</span>
                          <span>·</span>
                          <span>{formatBytes(v.fileSizeBytes)}</span>
                          <span>·</span>
                          <span>v{v.versionNumber}</span>
                          <span>·</span>
                          <span>{formatDate(doc.createdAt)}</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <span className="inline-flex items-center rounded-full border border-line-subtle bg-surface-secondary px-2.5 py-0.5 text-xs font-medium text-ink-secondary">
                        {PROCESSING_STAGE_LABELS[v.processingStage]} · Extraction{" "}
                        {v.extractionStatus}
                      </span>

                      {v.extractionStatus === "succeeded" ? (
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
                            <span>{inspectLoadingId === doc.id ? "Loading..." : "Extracted"}</span>
                          </button>
                        </>
                      ) : null}

                      {v.processingStage === "failed" && v.extractionStatus === "failed" ? (
                        <button
                          type="button"
                          onClick={() => void handleRetry(doc.id)}
                          disabled={retryingId === doc.id}
                          className="inline-flex items-center gap-1.5 rounded-md border border-line-subtle bg-surface-page px-2.5 py-1.5 text-xs font-medium text-brand-primary transition-colors hover:bg-brand-tint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-2"
                        >
                          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{retryingId === doc.id ? "Retrying..." : "Retry"}</span>
                        </button>
                      ) : null}

                      <a
                        href={getDocumentDownloadEndpoint(doc.id)}
                        className="inline-flex items-center gap-1.5 rounded-md border border-line-subtle bg-surface-page px-2.5 py-1.5 text-xs font-medium text-ink-primary transition-colors hover:bg-surface-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-2"
                      >
                        <Download className="h-3.5 w-3.5 text-ink-secondary" aria-hidden="true" />
                        <span>Download</span>
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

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
    </div>
  );
}
