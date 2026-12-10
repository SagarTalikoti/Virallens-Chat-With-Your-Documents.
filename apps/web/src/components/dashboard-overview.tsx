"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  PROCESSING_STAGE_LABELS,
  type AuthUser,
  type ConversationSummary,
  type DeletionJobSummary,
  type DocumentListItem,
} from "@virallens/shared";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock,
  FileText,
  FolderOpen,
  MessageSquareText,
  Trash2,
  Upload,
} from "lucide-react";
import { listConversations, listDeletionJobs, listDocuments } from "@/lib/api-client";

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

export function DashboardOverview({
  user,
  initialDocuments,
  initialConversations,
  initialDeletionJobs,
}: {
  user: AuthUser;
  initialDocuments: DocumentListItem[];
  initialConversations: ConversationSummary[];
  initialDeletionJobs: DeletionJobSummary[];
}) {
  const [documents, setDocuments] = useState<DocumentListItem[]>(initialDocuments);
  const [conversations, setConversations] = useState<ConversationSummary[]>(initialConversations);
  const [deletionJobs, setDeletionJobs] = useState<DeletionJobSummary[]>(initialDeletionJobs);

  useEffect(() => {
    setDocuments(initialDocuments);
    setConversations(initialConversations);
    setDeletionJobs(initialDeletionJobs);
  }, [initialDocuments, initialConversations, initialDeletionJobs]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([listDocuments(), listConversations(), listDeletionJobs()])
      .then(([docsRes, convRes, delRes]) => {
        if (cancelled) return;
        setDocuments(docsRes.documents);
        setConversations(convRes.conversations);
        setDeletionJobs(delRes.jobs);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const hasPendingWork =
    documents.some(
      (d) =>
        d.latestVersion.processingStage !== "ready" && d.latestVersion.processingStage !== "failed"
    ) || deletionJobs.some((j) => j.status === "pending" || j.status === "processing");

  useEffect(() => {
    if (!hasPendingWork) return;
    const timer = setInterval(() => {
      void Promise.all([listDocuments(), listConversations(), listDeletionJobs()])
        .then(([docsRes, convRes, delRes]) => {
          setDocuments(docsRes.documents);
          setConversations(convRes.conversations);
          setDeletionJobs(delRes.jobs);
        })
        .catch(() => undefined);
    }, 3000);
    return () => clearInterval(timer);
  }, [hasPendingWork]);

  const readyDocsCount = documents.filter(
    (d) =>
      d.activeVersion?.processingStage === "ready" || d.latestVersion.processingStage === "ready"
  ).length;
  const pendingDocsCount = documents.filter(
    (d) =>
      d.latestVersion.processingStage !== "ready" && d.latestVersion.processingStage !== "failed"
  ).length;
  const failedDocsCount = documents.filter(
    (d) => d.latestVersion.processingStage === "failed"
  ).length;
  const activeDeletions = deletionJobs.filter((j) => j.status !== "completed");

  const recentDocuments = documents.slice(0, 5);
  const recentConversations = conversations.slice(0, 5);

  return (
    <div className="space-y-8">
      {/* Welcome & Primary Actions */}
      <header className="flex flex-col justify-between gap-4 border-b border-line-subtle pb-6 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink-primary">
            Welcome, {user.name}
          </h1>
          <p className="mt-1 text-sm text-ink-secondary">
            Manage uploaded documents, monitor ingestion status, and continue evidence-grounded
            Q&amp;A.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            href="/documents"
            data-testid="dashboard-upload-cta"
            className="inline-flex items-center gap-2 rounded-md bg-brand-primary px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-brand-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-2"
          >
            <Upload className="h-4 w-4" aria-hidden="true" />
            <span>Upload document</span>
          </Link>
          <Link
            href="/workspace"
            data-testid="dashboard-chat-cta"
            className="inline-flex items-center gap-2 rounded-md border border-line-subtle bg-surface-page px-3.5 py-2 text-sm font-medium text-ink-primary transition-colors hover:bg-surface-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-2"
          >
            <MessageSquareText className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
            <span>Open Chat Workspace</span>
          </Link>
        </div>
      </header>

      {/* Real Workspace Summary Strip (no fabricated metrics) */}
      <section aria-label="Workspace overview" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border border-line-subtle bg-surface-page px-4 py-3">
          <p className="text-xs font-medium text-ink-secondary">Total documents</p>
          <p
            data-testid="stat-total-documents"
            className="mt-1 text-xl font-semibold text-ink-primary tabular-nums"
          >
            {documents.length}
          </p>
        </div>
        <div className="rounded-lg border border-line-subtle bg-surface-page px-4 py-3">
          <p className="text-xs font-medium text-ink-secondary">Ready for Q&amp;A</p>
          <p
            data-testid="stat-ready-documents"
            className="mt-1 text-xl font-semibold text-status-success tabular-nums"
          >
            {readyDocsCount}
          </p>
        </div>
        <div className="rounded-lg border border-line-subtle bg-surface-page px-4 py-3">
          <p className="text-xs font-medium text-ink-secondary">Processing / Failed</p>
          <p className="mt-1 text-xl font-semibold text-ink-primary tabular-nums">
            {pendingDocsCount} /{" "}
            <span className={failedDocsCount > 0 ? "text-status-error" : "text-ink-secondary"}>
              {failedDocsCount}
            </span>
          </p>
        </div>
        <div className="rounded-lg border border-line-subtle bg-surface-page px-4 py-3">
          <p className="text-xs font-medium text-ink-secondary">Conversations</p>
          <p
            data-testid="stat-total-conversations"
            className="mt-1 text-xl font-semibold text-ink-primary tabular-nums"
          >
            {conversations.length}
          </p>
        </div>
      </section>

      {/* Active/Failed Deletion Cleanup Notice */}
      {activeDeletions.length > 0 ? (
        <section
          aria-label="Active deletion jobs"
          className="flex flex-col justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-status-warning sm:flex-row sm:items-center"
        >
          <div className="flex items-center gap-2">
            <Trash2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {activeDeletions.length} deletion cleanup job(s) pending or needing attention.
            </span>
          </div>
          <Link href="/documents" className="font-medium underline hover:text-ink-primary">
            View cleanup queue
          </Link>
        </section>
      ) : null}

      {/* Two-Column Recent Activity Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Recent Documents */}
        <section aria-labelledby="recent-docs-heading" className="space-y-3 lg:col-span-7">
          <div className="flex items-center justify-between">
            <h2 id="recent-docs-heading" className="text-sm font-semibold text-ink-primary">
              Recent documents
            </h2>
            <Link
              href="/documents"
              className="inline-flex items-center gap-1 text-xs font-medium text-brand-primary hover:text-brand-hover"
            >
              <span>All documents</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>

          <div className="overflow-hidden rounded-lg border border-line-subtle bg-surface-page">
            {recentDocuments.length === 0 ? (
              <div className="p-8 text-center">
                <FolderOpen className="mx-auto h-7 w-7 text-ink-secondary" aria-hidden="true" />
                <p className="mt-2 text-sm font-medium text-ink-primary">No documents yet</p>
                <p className="mt-1 text-xs text-ink-secondary">
                  Upload a PDF, Word file, spreadsheet, presentation, email, image, or source file
                  to begin asking grounded questions.
                </p>
                <Link
                  href="/documents"
                  className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-brand-primary px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-hover"
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Go to Upload</span>
                </Link>
              </div>
            ) : (
              <div className="divide-y divide-line-subtle">
                {recentDocuments.map((doc) => {
                  const active =
                    doc.activeVersion ?? (doc.latestVersion.isActive ? doc.latestVersion : null);
                  const latest = doc.latestVersion;
                  const display = active ?? latest;
                  const canOpen = Boolean(active) || latest.extractionStatus === "succeeded";

                  return (
                    <div
                      key={doc.id}
                      className="flex flex-col justify-between gap-3 px-4 py-3 sm:flex-row sm:items-center"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2">
                          <FileText
                            className="h-4 w-4 shrink-0 text-ink-secondary"
                            aria-hidden="true"
                          />
                          <p className="truncate text-sm font-medium text-ink-primary">
                            {doc.title}
                          </p>
                        </div>
                        <p className="truncate text-xs text-ink-secondary tabular-nums">
                          {display.detectedFormat.toUpperCase()} ·{" "}
                          {formatBytes(display.fileSizeBytes)} ·{" "}
                          {active ? `Active v${active.versionNumber}` : `v${latest.versionNumber}`}{" "}
                          · {formatDate(doc.updatedAt)}
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        {active ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-status-success">
                            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                            Ready
                          </span>
                        ) : latest.processingStage === "failed" ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-medium text-status-error">
                            <AlertCircle className="h-3 w-3" aria-hidden="true" />
                            Failed
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full border border-line-subtle bg-surface-secondary px-2 py-0.5 text-[11px] font-medium text-ink-secondary">
                            <Clock className="h-3 w-3" aria-hidden="true" />
                            {PROCESSING_STAGE_LABELS[latest.processingStage]}
                          </span>
                        )}

                        {canOpen ? (
                          <Link
                            href={`/workspace?documentId=${encodeURIComponent(doc.id)}`}
                            className="inline-flex items-center gap-1 rounded-md border border-line-subtle bg-surface-page px-2.5 py-1 text-xs font-medium text-brand-primary transition-colors hover:bg-brand-tint"
                          >
                            <span>Open in Viewer</span>
                          </Link>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Recent Conversations */}
        <section aria-labelledby="recent-convs-heading" className="space-y-3 lg:col-span-5">
          <div className="flex items-center justify-between">
            <h2 id="recent-convs-heading" className="text-sm font-semibold text-ink-primary">
              Recent conversations
            </h2>
            <Link
              href="/workspace"
              className="inline-flex items-center gap-1 text-xs font-medium text-brand-primary hover:text-brand-hover"
            >
              <span>Workspace</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>

          <div className="overflow-hidden rounded-lg border border-line-subtle bg-surface-page">
            {recentConversations.length === 0 ? (
              <div className="p-8 text-center">
                <MessageSquareText
                  className="mx-auto h-7 w-7 text-ink-secondary"
                  aria-hidden="true"
                />
                <p className="mt-2 text-sm font-medium text-ink-primary">No conversations yet</p>
                <p className="mt-1 text-xs text-ink-secondary">
                  Ask a natural-language question in the Chat Workspace to receive citation-backed
                  answers.
                </p>
                <Link
                  href="/workspace"
                  className="mt-4 inline-flex items-center gap-1.5 rounded-md border border-line-subtle bg-surface-page px-3 py-1.5 text-xs font-medium text-ink-primary hover:bg-surface-secondary"
                >
                  <span>Start conversation</span>
                </Link>
              </div>
            ) : (
              <div className="divide-y divide-line-subtle">
                {recentConversations.map((conv) => (
                  <Link
                    key={conv.id}
                    href={`/workspace?conversationId=${encodeURIComponent(conv.id)}`}
                    className="flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-surface-secondary"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <p className="truncate text-sm font-medium text-ink-primary">{conv.title}</p>
                      <p className="text-xs text-ink-secondary tabular-nums">
                        {conv.selectedDocumentIds.length > 0
                          ? `${conv.selectedDocumentIds.length} document(s)`
                          : "All ready docs"}{" "}
                        · Updated {formatDate(conv.updatedAt)}
                      </p>
                    </div>
                    <ArrowRight
                      className="h-4 w-4 shrink-0 text-ink-secondary"
                      aria-hidden="true"
                    />
                  </Link>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
