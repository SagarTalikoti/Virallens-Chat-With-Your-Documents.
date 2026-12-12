"use client";

import type { AuthUser, DeletionJobSummary, DocumentListItem } from "@virallens/shared";
import { PROCESSING_STAGE_LABELS, type ProcessingStage } from "@virallens/shared";
import {
  AlertCircle,
  ArrowRight,
  BarChart2,
  Check,
  Code2,
  Cpu,
  FileSearch,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Network,
  RotateCcw,
  Upload,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { FileTypeBadge, ViralLensLogo } from "@/components/brand-icons";
import { usePortalContext } from "@/components/portal-context";
import {
  ApiRequestError,
  getCachedDocumentsList,
  getDocumentStatus,
  listDeletionJobs,
  listDocuments,
  retryDeletionJob,
  retryDocumentExtraction,
  uploadDocumentWithProgress,
} from "@/lib/api-client";

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

type UploadPhase = "idle" | "uploading" | "preparing" | "error";

interface UploadTrackState {
  phase: UploadPhase;
  filename: string;
  fileSizeBytes: number;
  documentId: string | null;
  progressPct: number;
  stage: ProcessingStage | null;
  errorMessage: string | null;
}

const STAGE_PROGRESS_PCT: Record<ProcessingStage, number> = {
  uploaded: 42,
  extracting_text: 56,
  processing_pages: 68,
  chunking: 78,
  generating_embeddings: 88,
  indexing: 95,
  ready: 100,
  failed: 100,
};

function formatFileSize(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getFileExtensionTag(filename: string): string {
  const parts = filename.split(".");
  const ext = parts.length > 1 ? parts[parts.length - 1]?.trim().toUpperCase() : "";
  return ext && ext.length <= 5 ? ext : "DOC";
}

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

function DocumentProcessingCard({ state }: { state: UploadTrackState }) {
  const effectivePct =
    state.phase === "uploading"
      ? Math.max(8, Math.min(35, Math.round(state.progressPct * 0.35)))
      : state.stage
        ? STAGE_PROGRESS_PCT[state.stage]
        : 45;

  const isUploadDone = state.phase === "preparing";
  const isExtracting =
    state.stage === "uploaded" ||
    state.stage === "extracting_text" ||
    state.stage === "processing_pages";
  const isExtractDone =
    state.stage === "chunking" ||
    state.stage === "generating_embeddings" ||
    state.stage === "indexing" ||
    state.stage === "ready";
  const isIndexing =
    state.stage === "chunking" ||
    state.stage === "generating_embeddings" ||
    state.stage === "indexing";
  const isReady = state.stage === "ready";

  const extTag = getFileExtensionTag(state.filename);
  const statusBadgeText = isReady
    ? "Ready to open"
    : state.phase === "uploading"
      ? "Uploading document"
      : state.stage
        ? PROCESSING_STAGE_LABELS[state.stage]
        : "Processing document";

  const stepItems = [
    {
      label: "Upload",
      done: isUploadDone,
      active: state.phase === "uploading",
      icon: Upload,
    },
    {
      label: "Extract text",
      done: isExtractDone,
      active: isUploadDone && isExtracting,
      icon: Cpu,
    },
    {
      label: "Index content",
      done: isReady,
      active: isIndexing,
      icon: FileSearch,
    },
    {
      label: "Ready to use",
      done: isReady,
      active: false,
      icon: Check,
    },
  ];

  const subTasks = [
    {
      label: "Uploading & validating",
      done: isUploadDone,
      icon: Zap,
    },
    {
      label: "Extracting text & layout",
      done: isExtractDone,
      icon: FileText,
    },
    {
      label: "Building knowledge index",
      done: isReady,
      icon: Network,
    },
  ];

  return (
    <div className="mx-auto max-w-[680px] vl-travel-border shadow-[0_24px_60px_rgba(67,18,238,0.12),0_4px_20px_rgba(15,23,42,0.05)] animate-vl-fade-up">
      <div
        data-testid="home-preparing-state"
        className="relative overflow-hidden rounded-[26.5px] bg-gradient-to-b from-white via-[#FAF9FF] to-[#F4F6FF] px-6 py-7 sm:px-9 sm:py-8"
      >
        {/* Subtle Ambient Curve Backdrop */}
        <svg
          viewBox="0 0 800 220"
          className="pointer-events-none absolute inset-x-0 top-10 h-44 w-full opacity-55"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path
            d="M0 140 C 180 60, 320 190, 500 110 C 640 50, 720 130, 800 90 L800 220 L0 220 Z"
            fill="#EDEFFF"
          />
        </svg>

        {/* Card Header Bar */}
        <div className="relative flex items-center justify-between gap-3">
          <ViralLensLogo />
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#DCE0F4] bg-white/90 px-3 py-1 text-[11px] font-semibold text-[#4312EE] shadow-2xs">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                isReady ? "bg-status-success" : "bg-[#4312EE] animate-pulse"
              }`}
              aria-hidden="true"
            />
            <span>{statusBadgeText}</span>
          </span>
        </div>

        {/* Rotating Circular Gradient Ring + Center Document Badge */}
        <div className="relative mx-auto mt-6 flex h-32 w-32 items-center justify-center">
          <div
            className="absolute inset-0 rounded-full p-[3px] animate-vl-ring-spin"
            style={{
              background:
                "conic-gradient(from 0deg, rgba(168,85,247,0.92) 0deg, rgba(67,18,238,0.95) 115deg, rgba(14,165,233,0.95) 215deg, rgba(226,232,240,0.22) 250deg, rgba(226,232,240,0.18) 360deg)",
              WebkitMask:
                "radial-gradient(farthest-side, transparent calc(100% - 3.5px), #000 calc(100% - 3px))",
              mask: "radial-gradient(farthest-side, transparent calc(100% - 3.5px), #000 calc(100% - 3px))",
            }}
            aria-hidden="true"
          />
          <div className="relative flex h-20 w-16 flex-col items-center justify-center rounded-2xl border border-[#E2E6F4] bg-white shadow-[0_12px_26px_rgba(67,18,238,0.1)]">
            <div className="mb-2 space-y-1.5 px-3 w-full">
              <div className="h-1 w-4/5 rounded-full bg-[#CBD5E1]" />
              <div className="h-1 w-full rounded-full bg-[#CBD5E1]" />
              <div className="h-1 w-3/5 rounded-full bg-[#CBD5E1]" />
            </div>
            <span className="rounded-md bg-[#E11D48] px-2 py-0.5 text-[10px] font-bold tracking-wide text-white shadow-2xs">
              {extTag}
            </span>
          </div>
        </div>

        {/* Title & Filename */}
        <div className="relative mt-4 text-center">
          <h2 className="text-xl font-bold tracking-tight text-[#111827]">
            {isReady ? "Document ready!" : "Preparing your document..."}
          </h2>
          <p className="mt-1 truncate text-xs font-medium text-ink-secondary">
            {state.filename}
            {state.fileSizeBytes > 0 ? ` · ${formatFileSize(state.fileSizeBytes)}` : ""}
          </p>
        </div>

        {/* 4-Step Connected Horizontal Stepper */}
        <div className="relative mt-6 grid grid-cols-4 items-start gap-2">
          {stepItems.map((step, idx) => {
            const Icon = step.icon;
            return (
              <div key={step.label} className="relative flex flex-col items-center text-center">
                {idx < stepItems.length - 1 ? (
                  <span
                    className={`absolute left-[calc(50%+16px)] right-[calc(-50%+16px)] top-4 h-[1.5px] ${
                      step.done ? "bg-[#5B52F5]" : "bg-[#DFE4F2]"
                    }`}
                    aria-hidden="true"
                  />
                ) : null}
                <span
                  className={`relative z-10 flex h-8 w-8 items-center justify-center rounded-full text-xs font-semibold transition-all ${
                    step.done
                      ? "bg-[#4F46E5] text-white shadow-[0_4px_12px_rgba(79,70,229,0.28)]"
                      : step.active
                        ? "border-2 border-[#4F46E5] bg-white text-[#4F46E5] shadow-[0_0_0_4px_rgba(79,70,229,0.14)]"
                        : "border border-[#D8DEEE] bg-white text-ink-secondary/70"
                  }`}
                >
                  {step.done ? (
                    <Check className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </span>
                <span
                  className={`mt-2 text-[11px] font-medium leading-tight ${
                    step.done || step.active ? "text-[#1E1B4B] font-semibold" : "text-ink-secondary"
                  }`}
                >
                  {step.label}
                </span>
              </div>
            );
          })}
        </div>

        {/* Smooth Gradient Progress Bar + Percentage */}
        <div className="relative mt-6 flex items-center gap-3">
          <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-[#E8ECF7] p-[1px]">
            <div
              className="h-full rounded-full transition-all duration-500 ease-out"
              style={{
                width: `${effectivePct}%`,
                backgroundImage: "linear-gradient(90deg, #9333EA 0%, #4312EE 52%, #0EA5E9 100%)",
              }}
            />
          </div>
          <span className="w-10 text-right text-xs font-bold tabular-nums text-[#312E81]">
            {effectivePct}%
          </span>
        </div>

        {/* Bottom 3-Item Status Bar */}
        <div className="relative mt-5 grid grid-cols-1 gap-2 rounded-2xl border border-[#E5E8F5] bg-white/85 px-4 py-2.5 shadow-2xs sm:grid-cols-3">
          {subTasks.map((task) => {
            const Icon = task.icon;
            return (
              <div
                key={task.label}
                className="flex items-center justify-center gap-2 text-[11.5px]"
              >
                <Icon className="h-3.5 w-3.5 shrink-0 text-[#4F46E5]" aria-hidden="true" />
                <span className="truncate font-medium text-ink-primary">{task.label}</span>
                <span
                  className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full ${
                    task.done
                      ? "bg-[#EEF0FF] text-[#4312EE]"
                      : "border border-[#DCE1F0] text-transparent"
                  }`}
                >
                  <Check className="h-2.5 w-2.5" aria-hidden="true" />
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function DashboardOverview({
  initialDocuments,
  initialDeletionJobs = [],
}: {
  user?: AuthUser;
  initialDocuments?: DocumentListItem[];
  initialConversations?: unknown[];
  initialDeletionJobs?: DeletionJobSummary[];
}) {
  const router = useRouter();
  const portalCtx = usePortalContext();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMountedRef = useRef(true);

  const [documents, setDocuments] = useState<DocumentListItem[]>(
    () => initialDocuments ?? portalCtx?.documents ?? getCachedDocumentsList() ?? []
  );
  const [dragActive, setDragActive] = useState(false);
  const [deletionJobs, setDeletionJobs] = useState<DeletionJobSummary[]>(initialDeletionJobs);
  const [retryingDeletionId, setRetryingDeletionId] = useState<string | null>(null);
  const [uploadState, setUploadState] = useState<UploadTrackState>({
    phase: "idle",
    filename: "",
    fileSizeBytes: 0,
    documentId: null,
    progressPct: 0,
    stage: null,
    errorMessage: null,
  });

  useEffect(() => {
    if (initialDocuments && initialDocuments.length > 0) {
      setDocuments(initialDocuments);
    } else if (portalCtx?.documents && portalCtx.documents.length > 0) {
      setDocuments(portalCtx.documents);
    }
  }, [initialDocuments, portalCtx?.documents]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([listDocuments(), listDeletionJobs()])
      .then(([docsRes, jobsRes]) => {
        if (cancelled) return;
        setDocuments(docsRes.documents);
        setDeletionJobs(jobsRes.jobs);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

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
    (docId: string, filename: string, fileSizeBytes: number) => {
      const check = async () => {
        if (!isMountedRef.current) return;
        try {
          const status = await getDocumentStatus(docId);
          if (!isMountedRef.current) return;

          if (status.processingStage === "ready") {
            setUploadState({
              phase: "preparing",
              filename,
              fileSizeBytes,
              documentId: docId,
              progressPct: 100,
              stage: "ready",
              errorMessage: null,
            });
            window.dispatchEvent(new CustomEvent("virallens:documents-updated"));
            router.push(`/workspace?documentId=${encodeURIComponent(docId)}`);
            return;
          }

          if (status.processingStage === "failed") {
            setUploadState({
              phase: "error",
              filename,
              fileSizeBytes,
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
          }, 500);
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
        fileSizeBytes: 0,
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
        fileSizeBytes: file.size,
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
      fileSizeBytes: file.size,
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
          fileSizeBytes: file.size,
          documentId: docId,
          progressPct: 100,
          stage: "ready",
          errorMessage: null,
        });
        window.dispatchEvent(new CustomEvent("virallens:documents-updated"));
        router.push(`/workspace?documentId=${encodeURIComponent(docId)}`);
        return;
      }

      if (latestStage === "failed") {
        setUploadState({
          phase: "error",
          filename: file.name,
          fileSizeBytes: file.size,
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
        fileSizeBytes: file.size,
        documentId: docId,
        progressPct: 100,
        stage: latestStage,
        errorMessage: null,
      });

      pollUntilReady(docId, file.name, file.size);
    } catch (err) {
      if (!isMountedRef.current) return;
      const msg =
        err instanceof ApiRequestError
          ? err.message
          : "Upload failed. Please check the file format and try again.";
      setUploadState({
        phase: "error",
        filename: file.name,
        fileSizeBytes: file.size,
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
      pollUntilReady(docId, uploadState.filename, uploadState.fileSizeBytes);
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
      fileSizeBytes: 0,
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
  const latestReadyDoc = documents.find((d) => d.latestVersion.processingStage === "ready");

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
          <DocumentProcessingCard state={uploadState} />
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
