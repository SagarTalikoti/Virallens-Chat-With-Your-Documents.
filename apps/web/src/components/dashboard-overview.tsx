"use client";

import type { AuthUser, DeletionJobSummary, DocumentListItem } from "@virallens/shared";
import { PROCESSING_STAGE_LABELS, type ProcessingStage } from "@virallens/shared";
import {
  AlertCircle,
  ArrowRight,
  BarChart2,
  Code2,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  RotateCcw,
  Upload,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { FileTypeBadge } from "@/components/brand-icons";
import { PreparingDocLottie } from "@/components/lottie-animations";
import {
  ApiRequestError,
  getDocumentStatus,
  retryDeletionJob,
  retryDocumentExtraction,
  uploadDocumentWithProgress,
} from "@/lib/api-client";

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

type UploadPhase = "idle" | "uploading" | "preparing" | "error";

interface UploadTrackState {
  phase: UploadPhase;
  filename: string;
  documentId: string | null;
  progressPct: number;
  stage: ProcessingStage | null;
  errorMessage: string | null;
}

const STAGE_MESSAGES: Record<ProcessingStage, string> = {
  uploaded: "Queued for extraction...",
  extracting_text: "Extracting document content...",
  processing_pages: "Mapping pages & tables...",
  chunking: "Organizing document sections...",
  generating_embeddings: "Building semantic index...",
  indexing: "Finalizing workspace...",
  ready: "Opening Chat Workspace...",
  failed: "Processing failed.",
};

function DocumentStackGraphic({ active = false }: { active?: boolean }) {
  return (
    <div
      className={`relative mx-auto flex h-24 w-32 items-center justify-center transition-transform duration-300 ${
        active ? "-translate-y-1 scale-105" : ""
      }`}
      aria-hidden="true"
    >
      {/* Left angled frosted sheet */}
      <div className="absolute h-14 w-12 -translate-x-3.5 -rotate-12 rounded-xl border border-[#DCE3F5] bg-gradient-to-br from-[#EFF4FF] to-[#E3EAFF] shadow-xs" />
      {/* Right angled tinted sheet */}
      <div className="absolute h-14 w-12 translate-x-3.5 rotate-12 rounded-xl border border-[#EAE0FA] bg-gradient-to-br from-[#F7F1FF] to-[#EDE5FF] shadow-xs" />
      {/* Center primary document card */}
      <div className="relative flex h-16 w-14 items-center justify-center rounded-2xl border border-[#DDE2F2] bg-white/95 shadow-[0_8px_22px_rgba(67,18,238,0.1)] backdrop-blur-sm">
        <FileText className="h-6 w-6 text-[#5B52F5]" strokeWidth={1.8} />
      </div>

      {/* Subtle corner format badges */}
      <span className="absolute left-3 top-2 flex h-6 w-6 items-center justify-center rounded-lg border border-[#E6EAF5] bg-white/90 text-[#6366F1] shadow-2xs">
        <FileSpreadsheet className="h-3 w-3" />
      </span>
      <span className="absolute right-3 top-2 flex h-6 w-6 items-center justify-center rounded-lg border border-[#E6EAF5] bg-white/90 text-[#4F46E5] shadow-2xs">
        <Code2 className="h-3 w-3" />
      </span>
      <span className="absolute bottom-2 left-3 flex h-6 w-6 items-center justify-center rounded-lg border border-[#E6EAF5] bg-white/90 text-[#0284C7] shadow-2xs">
        <ImageIcon className="h-3 w-3" />
      </span>
      <span className="absolute bottom-2 right-3 flex h-6 w-6 items-center justify-center rounded-lg border border-[#E6EAF5] bg-white/90 text-[#7C3AED] shadow-2xs">
        <BarChart2 className="h-3 w-3" />
      </span>
    </div>
  );
}

export function DashboardOverview({
  initialDocuments = [],
  initialDeletionJobs = [],
}: {
  user: AuthUser;
  initialDocuments?: DocumentListItem[];
  initialConversations?: unknown[];
  initialDeletionJobs?: DeletionJobSummary[];
}) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMountedRef = useRef(true);

  const [dragActive, setDragActive] = useState(false);
  const [deletionJobs, setDeletionJobs] = useState<DeletionJobSummary[]>(initialDeletionJobs);
  const [retryingDeletionId, setRetryingDeletionId] = useState<string | null>(null);
  const [uploadState, setUploadState] = useState<UploadTrackState>({
    phase: "idle",
    filename: "",
    documentId: null,
    progressPct: 0,
    stage: null,
    errorMessage: null,
  });

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (pollTimerRef.current) {
        clearTimeout(pollTimerRef.current);
      }
    };
  }, []);

  const pollUntilReady = useCallback(
    (docId: string, filename: string) => {
      const check = async () => {
        if (!isMountedRef.current) return;
        try {
          const status = await getDocumentStatus(docId);
          if (!isMountedRef.current) return;

          if (status.processingStage === "ready") {
            setUploadState({
              phase: "preparing",
              filename,
              documentId: docId,
              progressPct: 100,
              stage: "ready",
              errorMessage: null,
            });
            router.refresh();
            router.push(`/workspace?documentId=${encodeURIComponent(docId)}`);
            return;
          }

          if (status.processingStage === "failed") {
            setUploadState({
              phase: "error",
              filename,
              documentId: docId,
              progressPct: 100,
              stage: "failed",
              errorMessage:
                status.errorMessage || "We could not extract readable content from this document.",
            });
            return;
          }

          setUploadState((prev) => ({
            ...prev,
            phase: "preparing",
            stage: status.processingStage,
          }));
          pollTimerRef.current = setTimeout(() => {
            void check();
          }, 550);
        } catch (err) {
          if (!isMountedRef.current) return;
          const msg =
            err instanceof ApiRequestError
              ? err.message
              : "Lost connection while checking processing status.";
          setUploadState((prev) => ({
            ...prev,
            phase: "error",
            errorMessage: msg,
          }));
        }
      };

      void check();
    },
    [router]
  );

  async function startUpload(file: File) {
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
    }

    if (file.size === 0) {
      setUploadState({
        phase: "error",
        filename: file.name,
        documentId: null,
        progressPct: 0,
        stage: "failed",
        errorMessage: "This file appears empty (0 bytes). Please choose a valid document.",
      });
      return;
    }

    if (file.size > MAX_UPLOAD_BYTES) {
      setUploadState({
        phase: "error",
        filename: file.name,
        documentId: null,
        progressPct: 0,
        stage: "failed",
        errorMessage: "File exceeds the 25 MB upload limit.",
      });
      return;
    }

    setUploadState({
      phase: "uploading",
      filename: file.name,
      documentId: null,
      progressPct: 8,
      stage: "uploaded",
      errorMessage: null,
    });

    try {
      const response = await uploadDocumentWithProgress(file, {
        onProgress: (pct) => {
          if (!isMountedRef.current) return;
          setUploadState((prev) =>
            prev.phase === "uploading" ? { ...prev, progressPct: Math.max(8, pct) } : prev
          );
        },
      });

      if (!isMountedRef.current) return;

      const docId = response.document.id;
      const latestStage = response.document.latestVersion.processingStage;

      if (latestStage === "ready") {
        setUploadState({
          phase: "preparing",
          filename: file.name,
          documentId: docId,
          progressPct: 100,
          stage: "ready",
          errorMessage: null,
        });
        router.refresh();
        router.push(`/workspace?documentId=${encodeURIComponent(docId)}`);
        return;
      }

      if (latestStage === "failed") {
        setUploadState({
          phase: "error",
          filename: file.name,
          documentId: docId,
          progressPct: 100,
          stage: "failed",
          errorMessage:
            response.document.latestVersion.errorMessage || "Document processing failed.",
        });
        return;
      }

      setUploadState({
        phase: "preparing",
        filename: file.name,
        documentId: docId,
        progressPct: 100,
        stage: latestStage,
        errorMessage: null,
      });

      pollUntilReady(docId, file.name);
    } catch (err) {
      if (!isMountedRef.current) return;
      const msg =
        err instanceof ApiRequestError
          ? err.message
          : "Upload failed. Please check the file format and try again.";
      setUploadState({
        phase: "error",
        filename: file.name,
        documentId: null,
        progressPct: 0,
        stage: "failed",
        errorMessage: msg,
      });
    }
  }

  async function handleRetryProcessing() {
    if (!uploadState.documentId) {
      resetUploadState();
      return;
    }
    try {
      const docId = uploadState.documentId;
      setUploadState((prev) => ({
        ...prev,
        phase: "preparing",
        stage: "uploaded",
        errorMessage: null,
      }));
      await retryDocumentExtraction(docId);
      pollUntilReady(docId, uploadState.filename);
    } catch (err) {
      const msg = err instanceof ApiRequestError ? err.message : "Could not retry processing.";
      setUploadState((prev) => ({
        ...prev,
        phase: "error",
        errorMessage: msg,
      }));
    }
  }

  function resetUploadState() {
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
    }
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
    setUploadState({
      phase: "idle",
      filename: "",
      documentId: null,
      progressPct: 0,
      stage: null,
      errorMessage: null,
    });
  }

  async function handleRetryDeletion(jobId: string) {
    setRetryingDeletionId(jobId);
    try {
      const updated = await retryDeletionJob(jobId);
      setDeletionJobs((prev) => prev.map((j) => (j.id === jobId ? updated : j)));
    } finally {
      setRetryingDeletionId(null);
    }
  }

  const activeDeletions = deletionJobs.filter((job) => job.status !== "completed");
  const latestReadyDoc = initialDocuments.find((d) => d.latestVersion.processingStage === "ready");

  return (
    <div className="flex min-h-[calc(100vh-4.5rem)] flex-col items-center justify-center py-6">
      <div className="w-full max-w-[760px] space-y-6 animate-vl-fade-up">
        {/* Clean Centered Header */}
        <div className="text-center">
          <h1 className="text-[30px] font-bold tracking-tight text-[#111827] sm:text-[36px]">
            Upload &amp; Inspect{" "}
            <span className="bg-gradient-to-r from-[#5B52F5] via-[#6366F1] to-[#7C3AED] bg-clip-text text-transparent">
              Documents
            </span>
          </h1>
          <p className="mt-2.5 text-sm text-ink-secondary">
            Add any PDF, spreadsheet, presentation, image, or source file to analyze it in the
            workspace.
          </p>
        </div>

        {/* Hidden Native Input */}
        <input
          ref={fileInputRef}
          type="file"
          data-testid="home-upload-input"
          className="sr-only"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) {
              void startUpload(file);
            }
          }}
        />

        {/* Idle Upload Card with Clockwise Thin Border Light */}
        {uploadState.phase === "idle" ? (
          <div className="vl-travel-border shadow-[0_22px_56px_rgba(67,18,238,0.09),0_4px_18px_rgba(15,23,42,0.04)]">
            <div className="rounded-[26.5px] bg-white/95 p-3 backdrop-blur-xl">
              <div
                data-testid="home-upload-dropzone"
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragActive(false);
                  const file = e.dataTransfer.files?.[0];
                  if (file) {
                    void startUpload(file);
                  }
                }}
                onClick={() => fileInputRef.current?.click()}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                className={`cursor-pointer rounded-[20px] border border-dashed px-6 py-11 text-center transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary sm:py-12 ${
                  dragActive
                    ? "border-[#5B52F5] bg-[#F5F4FF]/85"
                    : "border-[#D3D8EA] bg-gradient-to-b from-white via-[#FAFBFD]/90 to-[#F6F7FC]/90 hover:border-[#6366F1]/55"
                }`}
              >
                <DocumentStackGraphic active={dragActive} />

                <div className="mt-4">
                  <span
                    data-testid="home-upload-trigger"
                    className="inline-flex items-center gap-2 rounded-2xl vl-cta-gradient px-7 py-3 text-sm font-semibold text-white ring-1 ring-inset ring-white/25 shadow-[0_10px_28px_rgba(91,82,245,0.34)] transition-transform duration-150 hover:scale-[1.01]"
                  >
                    <Upload className="h-4 w-4" aria-hidden="true" />
                    <span>Click or drag here to upload</span>
                  </span>
                </div>

                <p className="mt-5 text-xs text-ink-secondary">
                  Supported: PDF, DOCX, XLSX, PPTX, CSV, Markdown, Images, Email &amp; Code · Max 25
                  MB
                </p>
              </div>
            </div>
          </div>
        ) : uploadState.phase === "error" ? (
          /* Clean Error / Retry Card */
          <div
            data-testid="home-upload-error"
            className="mx-auto max-w-[500px] rounded-[26px] border border-red-200 bg-white/95 p-8 text-center shadow-[0_12px_34px_rgba(15,23,42,0.06)] backdrop-blur-xl animate-vl-fade-up"
          >
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-status-error">
              <AlertCircle className="h-6 w-6" aria-hidden="true" />
            </div>
            <h2 className="mt-4 text-base font-semibold text-ink-primary">
              Could not prepare {uploadState.filename || "document"}
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-status-error">
              {uploadState.errorMessage}
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              {uploadState.documentId ? (
                <button
                  type="button"
                  onClick={() => void handleRetryProcessing()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-brand-primary px-4 py-2 text-xs font-semibold text-white hover:bg-brand-hover"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Retry processing</span>
                </button>
              ) : null}
              <button
                type="button"
                onClick={resetUploadState}
                className="rounded-xl border border-line-subtle bg-surface-page px-4 py-2 text-xs font-medium text-ink-primary hover:bg-surface-secondary"
              >
                Upload another file
              </button>
            </div>
          </div>
        ) : (
          /* Preparing State with Clockwise Border Light */
          <div className="mx-auto max-w-[480px] vl-travel-border shadow-[0_18px_46px_rgba(67,18,238,0.1)] animate-vl-fade-up">
            <div
              data-testid="home-preparing-state"
              className="rounded-[26.5px] bg-white/95 px-8 py-12 text-center backdrop-blur-xl"
            >
              <PreparingDocLottie />

              <h2 className="mt-3 text-lg font-semibold tracking-tight text-ink-primary">
                Preparing...
              </h2>
              <p className="mt-1 truncate text-xs font-medium text-ink-secondary">
                {uploadState.filename}
              </p>

              <div className="mx-auto mt-5 h-1.5 w-full max-w-[260px] overflow-hidden rounded-full bg-surface-secondary">
                <div
                  className="h-full rounded-full vl-cta-gradient transition-all duration-300"
                  style={{
                    width:
                      uploadState.phase === "uploading"
                        ? `${uploadState.progressPct}%`
                        : uploadState.stage === "ready"
                          ? "100%"
                          : "78%",
                  }}
                />
              </div>

              <p className="mt-3 text-xs text-ink-secondary">
                {uploadState.phase === "uploading"
                  ? `Uploading (${uploadState.progressPct}%)...`
                  : uploadState.stage
                    ? (STAGE_MESSAGES[uploadState.stage] ??
                      PROCESSING_STAGE_LABELS[uploadState.stage])
                    : "Preparing workspace..."}
              </p>
            </div>
          </div>
        )}

        {/* Minimal resume shortcut if the user already has a ready document */}
        {uploadState.phase === "idle" && latestReadyDoc ? (
          <div className="flex justify-center">
            <Link
              href={`/workspace?documentId=${encodeURIComponent(latestReadyDoc.id)}`}
              className="inline-flex items-center gap-2 rounded-2xl border border-[#E4E8F5] bg-white/90 px-4 py-2 text-xs font-medium text-ink-primary shadow-[0_6px_20px_rgba(15,23,42,0.05)] backdrop-blur-md transition-all hover:border-[#5B52F5]/45 hover:shadow-[0_8px_24px_rgba(91,82,245,0.12)]"
            >
              <FileTypeBadge
                formatCategory={latestReadyDoc.latestVersion.formatCategory}
                detectedFormat={latestReadyDoc.latestVersion.detectedFormat}
                size="sm"
              />
              <span className="max-w-[240px] truncate">{latestReadyDoc.title}</span>
              <ArrowRight className="h-3.5 w-3.5 text-[#5B52F5]" aria-hidden="true" />
            </Link>
          </div>
        ) : null}

        {/* Surface background cleanup failures only when active */}
        {activeDeletions.length > 0 ? (
          <div className="mx-auto max-w-[540px] rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs text-ink-primary">
            <div className="flex items-center justify-between gap-3">
              <span className="font-medium">
                {activeDeletions.length} storage cleanup{" "}
                {activeDeletions.length === 1 ? "task" : "tasks"} in queue
              </span>
              {activeDeletions.some((j) => j.status === "failed") ? (
                <button
                  type="button"
                  disabled={retryingDeletionId !== null}
                  onClick={() => {
                    const failed = activeDeletions.find((j) => j.status === "failed");
                    if (failed) void handleRetryDeletion(failed.id);
                  }}
                  className="font-semibold text-brand-primary hover:underline"
                >
                  Retry cleanup
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
