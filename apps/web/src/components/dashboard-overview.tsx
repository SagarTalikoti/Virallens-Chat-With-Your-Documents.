"use client";

import type { AuthUser, DeletionJobSummary, DocumentListItem } from "@virallens/shared";
import { PROCESSING_STAGE_LABELS, type ProcessingStage } from "@virallens/shared";
import { AlertCircle, ArrowRight, RotateCcw, Upload } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { FileTypeBadge } from "@/components/brand-icons";
import { PreparingDocLottie, UploadDropLottie } from "@/components/lottie-animations";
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
                status.errorMessage ||
                "We could not extract readable content from this document.",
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
      const msg =
        err instanceof ApiRequestError ? err.message : "Could not retry processing.";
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
  const latestReadyDoc = initialDocuments.find(
    (d) => d.latestVersion.processingStage === "ready"
  );

  return (
    <div className="flex min-h-[calc(100vh-5rem)] flex-col items-center justify-center py-6">
      <div className="w-full max-w-[740px] space-y-6 animate-vl-fade-up">
        {/* Clean Centered Header */}
        <div className="text-center">
          <h1 className="text-[28px] font-bold tracking-tight text-ink-primary sm:text-[32px]">
            Upload &amp; Inspect Documents
          </h1>
          <p className="mt-2 text-sm text-ink-secondary">
            Add any PDF, spreadsheet, presentation, image, or source file to analyze it in the workspace.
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

        {/* Idle Minimal Upload Surface */}
        {uploadState.phase === "idle" ? (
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
            className={`cursor-pointer rounded-2xl border border-dashed px-6 py-12 text-center transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary ${
              dragActive
                ? "border-brand-primary bg-[#F6F6FF] shadow-[0_14px_40px_rgba(99,91,255,0.12)]"
                : "border-[#D4D9E6] bg-surface-page shadow-[0_8px_32px_rgba(15,23,42,0.04)] hover:border-brand-primary/50"
            }`}
          >
            <UploadDropLottie active={dragActive} />

            <div className="mt-3">
              <span
                data-testid="home-upload-trigger"
                className="inline-flex items-center gap-2 rounded-xl bg-vl-gradient px-7 py-3 text-sm font-semibold text-white shadow-[0_6px_20px_rgba(99,91,255,0.28)] transition-transform duration-150 hover:scale-[1.01]"
              >
                <Upload className="h-4 w-4" aria-hidden="true" />
                <span>Click or drag here to upload</span>
              </span>
            </div>

            <p className="mt-5 text-xs text-ink-secondary">
              Supported: PDF, DOCX, XLSX, PPTX, CSV, Markdown, Images, Email &amp; Code · Max 25 MB
            </p>
          </div>
        ) : uploadState.phase === "error" ? (
          /* Clean Error / Retry Card */
          <div
            data-testid="home-upload-error"
            className="mx-auto max-w-[500px] rounded-2xl border border-red-200 bg-surface-page p-8 text-center shadow-[0_10px_30px_rgba(15,23,42,0.05)] animate-vl-fade-up"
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
          /* Preparing... Animated Lottie State matching video */
          <div
            data-testid="home-preparing-state"
            className="mx-auto max-w-[460px] rounded-2xl border border-line-subtle bg-surface-page px-8 py-12 text-center shadow-[0_12px_36px_rgba(15,23,42,0.05)] animate-vl-fade-up"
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
                className="h-full rounded-full bg-vl-gradient transition-all duration-300"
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
                  ? STAGE_MESSAGES[uploadState.stage] ??
                    PROCESSING_STAGE_LABELS[uploadState.stage]
                  : "Preparing workspace..."}
            </p>
          </div>
        )}

        {/* Minimal resume shortcut if the user already has a ready document */}
        {uploadState.phase === "idle" && latestReadyDoc ? (
          <div className="flex justify-center">
            <Link
              href={`/workspace?documentId=${encodeURIComponent(latestReadyDoc.id)}`}
              className="inline-flex items-center gap-2 rounded-full border border-line-subtle bg-surface-page px-4 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:border-brand-primary/40 hover:text-ink-primary"
            >
              <FileTypeBadge
                formatCategory={latestReadyDoc.latestVersion.formatCategory}
                detectedFormat={latestReadyDoc.latestVersion.detectedFormat}
                size="sm"
              />
              <span className="max-w-[240px] truncate">{latestReadyDoc.title}</span>
              <ArrowRight className="h-3.5 w-3.5 text-brand-primary" aria-hidden="true" />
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
