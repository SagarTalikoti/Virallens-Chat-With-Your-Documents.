"use client";

import { Fragment, useEffect, useState, type FormEvent, type KeyboardEvent } from "react";
import type {
  CitationReference,
  ConversationMessageDto,
  ConversationSummary,
  DocumentListItem,
  DocumentPreviewResponse,
  SourceLocation,
  VerifiedCitationDetail,
} from "@virallens/shared";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Download,
  FileText,
  Filter,
  Loader2,
  MessageSquare,
  Plus,
  Send,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import {
  ApiRequestError,
  askRagQuestion,
  getConversationDetail,
  getDocumentDownloadEndpoint,
  getDocumentInlineContentUrl,
  getDocumentPreview,
  getVerifiedCitationDetail,
  listConversations,
  listDocuments,
} from "@/lib/api-client";
import { NonPdfViewer } from "./viewers/non-pdf-viewer";
import { PdfViewer } from "./viewers/pdf-viewer";

export interface RagWorkspaceProps {
  initialDocuments: DocumentListItem[];
  initialConversations: ConversationSummary[];
  initialDocumentId?: string | null;
  initialConversationId?: string | null;
}

interface UiCitationTarget {
  citationNumber: number;
  documentId: string;
  versionId: string;
  versionNumber: number;
  documentTitle: string;
  detectedFormat?: string;
  pageNumber: number;
  sourceLocation: SourceLocation;
  sourceLabel: string;
  excerpt: string;
  chunkContent?: string;
  score?: number | null;
  isActiveVersion: boolean;
  isDeletedDocument: boolean;
  versionStatusNote: string | null;
}

function renderMessageWithInlineCitations(
  text: string,
  citations: readonly CitationReference[],
  onSelectCitation: (cite: CitationReference) => void
) {
  const citeMap = new Map<number, CitationReference>();
  for (const c of citations) {
    citeMap.set(c.citationNumber, c);
  }

  const parts = text.split(/(\[\d+\])/g);
  return parts.map((part, idx) => {
    const match = /^\[(\d+)\]$/.exec(part);
    if (match) {
      const num = Number(match[1]);
      const linked = citeMap.get(num);
      if (linked) {
        return (
          <button
            key={idx}
            type="button"
            onClick={() => onSelectCitation(linked)}
            data-testid={`inline-citation-${num}`}
            title={`Jump to ${linked.documentTitle} (${linked.sourceLabel})`}
            className="mx-0.5 inline-flex items-center rounded bg-brand-tint px-1.5 py-0.5 text-[11px] font-semibold text-brand-primary transition-colors hover:bg-blue-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
          >
            [{num}]
          </button>
        );
      }
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

export function RagWorkspace({
  initialDocuments,
  initialConversations,
  initialDocumentId,
  initialConversationId,
}: RagWorkspaceProps) {
  const [documents, setDocuments] = useState<DocumentListItem[]>(initialDocuments);
  const readyDocs = documents.filter(
    (d) =>
      (d.activeVersion?.processingStage === "ready" &&
        d.activeVersion.embeddingStatus === "succeeded") ||
      (d.latestVersion.processingStage === "ready" &&
        d.latestVersion.embeddingStatus === "succeeded")
  );

  const [selectedDocId, setSelectedDocId] = useState<string>(
    initialDocumentId && initialDocuments.some((d) => d.id === initialDocumentId)
      ? initialDocumentId
      : (readyDocs[0]?.id ?? initialDocuments[0]?.id ?? "")
  );
  const [scopeMode, setScopeMode] = useState<"selected" | "multi" | "all">(
    initialDocumentId ? "selected" : "all"
  );
  const [multiDocIds, setMultiDocIds] = useState<string[]>(() =>
    initialDocumentId ? [initialDocumentId] : []
  );
  const [showScopeFilter, setShowScopeFilter] = useState(false);

  const [conversations, setConversations] = useState<ConversationSummary[]>(initialConversations);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([listDocuments(), listConversations()])
      .then(([docsRes, convRes]) => {
        if (cancelled) return;
        setDocuments(docsRes.documents);
        setConversations(convRes.conversations);
        const firstReady =
          docsRes.documents.find((d) => d.activeVersion?.processingStage === "ready") ??
          docsRes.documents[0];
        if (firstReady) {
          setSelectedDocId((prev) => prev || firstReady.id);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(
    initialConversationId ?? null
  );
  const [messages, setMessages] = useState<ConversationMessageDto[]>([]);

  const [preview, setPreview] = useState<DocumentPreviewResponse | null>(null);
  const [previewLoading, setPreviewLoading] = useState<boolean>(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const [activeCitation, setActiveCitation] = useState<UiCitationTarget | null>(null);
  const [citationLoading, setCitationLoading] = useState<boolean>(false);

  const [question, setQuestion] = useState<string>("");
  const [asking, setAsking] = useState<boolean>(false);
  const [chatError, setChatError] = useState<string | null>(null);

  const [mobileTab, setMobileTab] = useState<"chat" | "viewer" | "evidence">("chat");

  // Load selected document preview on initial render or document switch
  useEffect(() => {
    if (!selectedDocId) {
      setPreview(null);
      return;
    }
    if (activeCitation && activeCitation.documentId === selectedDocId) {
      return;
    }

    let cancelled = false;
    setPreviewLoading(true);
    setPreviewError(null);
    void getDocumentPreview(selectedDocId)
      .then((data) => {
        if (!cancelled) {
          setPreview(data);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setPreview(null);
          setPreviewError(err instanceof Error ? err.message : "Failed to load document preview.");
        }
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedDocId, activeCitation]);

  // Load initial conversation if specified via query param
  useEffect(() => {
    if (!initialConversationId) return;
    void loadConversation(initialConversationId);
  }, [initialConversationId]);

  async function loadConversation(conversationId: string) {
    setChatError(null);
    try {
      const detail = await getConversationDetail(conversationId);
      setActiveConversationId(detail.conversation.id);
      setMessages(detail.messages);
      const selectedList = detail.conversation.selectedDocumentIds;
      if (selectedList.length > 1) {
        setScopeMode("multi");
        setMultiDocIds(selectedList);
        setSelectedDocId(selectedList[0]!);
      } else {
        const firstDoc = selectedList[0] ?? detail.conversation.documentId;
        if (firstDoc) {
          setSelectedDocId(firstDoc);
          setScopeMode("selected");
          setMultiDocIds([firstDoc]);
        }
      }
      setActiveCitation(null);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : "Failed to load conversation.");
    }
  }

  function handleNewConversation() {
    setActiveConversationId(null);
    setMessages([]);
    setChatError(null);
    setActiveCitation(null);
  }

  async function handleCitationClick(cite: CitationReference) {
    setCitationLoading(true);
    setPreviewError(null);

    try {
      let target: UiCitationTarget;
      if (cite.citationId) {
        const verified: VerifiedCitationDetail = await getVerifiedCitationDetail(cite.citationId);
        target = {
          citationNumber: verified.citationNumber,
          documentId: verified.documentId,
          versionId: verified.versionId,
          versionNumber: verified.versionNumber,
          documentTitle: verified.documentTitle,
          detectedFormat: verified.detectedFormat,
          pageNumber: verified.pageNumber,
          sourceLocation: verified.sourceLocation,
          sourceLabel: verified.sourceLabel,
          excerpt: verified.excerpt,
          chunkContent: verified.chunkContent,
          score: verified.score,
          isActiveVersion: verified.isActiveVersion,
          isDeletedDocument: verified.isDeletedDocument,
          versionStatusNote: verified.versionStatusNote,
        };
      } else {
        target = {
          citationNumber: cite.citationNumber,
          documentId: cite.documentId,
          versionId: cite.versionId,
          versionNumber: cite.versionNumber,
          documentTitle: cite.documentTitle,
          pageNumber: cite.pageNumber,
          sourceLocation: cite.sourceLocation,
          sourceLabel: cite.sourceLabel,
          excerpt: cite.excerpt,
          score: cite.score,
          isActiveVersion: true,
          isDeletedDocument: false,
          versionStatusNote: null,
        };
      }

      setActiveCitation(target);
      setSelectedDocId(target.documentId);
      setMobileTab("viewer");

      if (target.isDeletedDocument) {
        setPreview(null);
        return;
      }

      const docPreview = await getDocumentPreview(target.documentId, target.versionId);
      setPreview(docPreview);
    } catch (err) {
      setPreviewError(
        err instanceof ApiRequestError ? err.message : "Unable to verify cited source."
      );
    } finally {
      setCitationLoading(false);
    }
  }

  function resolveScopedDocumentIds(): string[] | undefined {
    if (scopeMode === "all") return undefined;
    if (scopeMode === "multi") {
      return multiDocIds.length > 0 ? multiDocIds : undefined;
    }
    return selectedDocId ? [selectedDocId] : undefined;
  }

  function getScopeSummaryLabel(): string {
    if (scopeMode === "all") {
      return `All ready active documents (${readyDocs.length})`;
    }
    if (scopeMode === "multi") {
      if (multiDocIds.length === 0) return `All ready active documents (${readyDocs.length})`;
      const names = multiDocIds
        .map((id) => documents.find((d) => d.id === id)?.title ?? "Document")
        .slice(0, 3);
      return multiDocIds.length > 3
        ? `${names.join(", ")} +${multiDocIds.length - 3} more`
        : names.join(", ");
    }
    const found = documents.find((d) => d.id === selectedDocId);
    if (!found) return `All ready active documents (${readyDocs.length})`;
    const activeVer = found.activeVersion ?? found.latestVersion;
    return `${found.title} (Active v${activeVer.versionNumber})`;
  }

  async function submitQuestion() {
    const trimmed = question.trim();
    if (trimmed.length < 2 || asking) return;

    setAsking(true);
    setChatError(null);
    try {
      const documentIds = resolveScopedDocumentIds();
      const res = await askRagQuestion({
        question: trimmed,
        documentIds,
        conversationId: activeConversationId ?? undefined,
      });

      setQuestion("");
      setActiveConversationId(res.conversationId);

      const detail = await getConversationDetail(res.conversationId);
      setMessages(detail.messages);

      const convList = await listConversations();
      setConversations(convList.conversations);

      const firstCite = res.citations[0];
      if (firstCite) {
        await handleCitationClick(firstCite);
      }
    } catch (err) {
      setChatError(
        err instanceof ApiRequestError
          ? err.message
          : "Unable to generate a grounded answer right now."
      );
    } finally {
      setAsking(false);
    }
  }

  function handleSubmitForm(e: FormEvent) {
    e.preventDefault();
    void submitQuestion();
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void submitQuestion();
    }
  }

  function toggleMultiDoc(docId: string) {
    setScopeMode("multi");
    setMultiDocIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId]
    );
  }

  const effectiveTargetPage =
    activeCitation && preview && activeCitation.documentId === preview.documentId
      ? activeCitation.pageNumber
      : 1;
  const effectiveTargetLocation =
    activeCitation && preview && activeCitation.documentId === preview.documentId
      ? activeCitation.sourceLocation
      : null;
  const effectiveHighlightExcerpt =
    activeCitation && preview && activeCitation.documentId === preview.documentId
      ? activeCitation.excerpt
      : null;

  const hasEvidenceDrawer = Boolean(activeCitation);

  return (
    <div className="flex min-h-0 w-full max-w-full flex-1 flex-col overflow-x-hidden bg-surface-page lg:h-screen">
      {/* Workspace Control Bar */}
      <div className="border-b border-line-subtle bg-surface-page px-3 py-2.5 sm:px-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex w-full min-w-0 flex-wrap items-center gap-2 lg:w-auto">
            <label
              htmlFor="workspace-doc-select"
              className="text-xs font-medium text-ink-secondary"
            >
              Document:
            </label>
            <select
              id="workspace-doc-select"
              value={scopeMode === "all" ? "__ALL__" : selectedDocId}
              onChange={(e) => {
                const val = e.target.value;
                setActiveCitation(null);
                if (val === "__ALL__") {
                  setScopeMode("all");
                } else {
                  setScopeMode("selected");
                  setSelectedDocId(val);
                  setMultiDocIds([val]);
                }
              }}
              className="w-full max-w-full rounded-md border border-line-subtle bg-surface-page px-2.5 py-1.5 text-xs font-medium text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary sm:w-auto sm:max-w-xs"
            >
              <option value="__ALL__">All ready documents ({readyDocs.length})</option>
              {documents.map((doc) => (
                <option key={doc.id} value={doc.id}>
                  {doc.title} (
                  {doc.activeVersion?.detectedFormat.toUpperCase() ??
                    doc.latestVersion.detectedFormat.toUpperCase()}{" "}
                  ·{" "}
                  {doc.activeVersion
                    ? `Active v${doc.activeVersion.versionNumber}`
                    : `v${doc.latestVersion.versionNumber}`}
                  )
                </option>
              ))}
            </select>

            {readyDocs.length > 1 ? (
              <button
                type="button"
                onClick={() => setShowScopeFilter((prev) => !prev)}
                data-testid="toggle-scope-filter"
                aria-expanded={showScopeFilter}
                className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary ${
                  scopeMode === "multi"
                    ? "border-brand-primary bg-brand-tint text-brand-primary"
                    : "border-line-subtle bg-surface-page text-ink-secondary hover:bg-surface-secondary"
                }`}
              >
                <Filter className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Scope ({scopeMode === "multi" ? multiDocIds.length : "1 / All"})</span>
              </button>
            ) : null}

            <select
              aria-label="Conversation history"
              value={activeConversationId ?? ""}
              onChange={(e) => {
                const val = e.target.value;
                if (!val) handleNewConversation();
                else void loadConversation(val);
              }}
              className="w-full max-w-full rounded-md border border-line-subtle bg-surface-page px-2.5 py-1.5 text-xs text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary sm:w-auto sm:max-w-[220px]"
            >
              <option value="">New conversation</option>
              {conversations.map((conv) => (
                <option key={conv.id} value={conv.id}>
                  {conv.title}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={handleNewConversation}
              data-testid="new-conversation-btn"
              className="inline-flex items-center gap-1 rounded-md border border-line-subtle bg-surface-secondary px-2.5 py-1.5 text-xs font-medium text-ink-primary hover:bg-surface-page focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>New chat</span>
            </button>
          </div>

          {/* Mobile Panel Switcher */}
          <div className="flex rounded-md border border-line-subtle bg-surface-secondary p-0.5 lg:hidden">
            <button
              type="button"
              onClick={() => setMobileTab("chat")}
              data-testid="mobile-tab-chat"
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium ${
                mobileTab === "chat"
                  ? "bg-surface-page text-brand-primary shadow-sm"
                  : "text-ink-secondary"
              }`}
            >
              <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Chat</span>
            </button>
            <button
              type="button"
              onClick={() => setMobileTab("viewer")}
              data-testid="mobile-tab-viewer"
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium ${
                mobileTab === "viewer"
                  ? "bg-surface-page text-brand-primary shadow-sm"
                  : "text-ink-secondary"
              }`}
            >
              <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Document</span>
            </button>
            {hasEvidenceDrawer ? (
              <button
                type="button"
                onClick={() => setMobileTab("evidence")}
                data-testid="mobile-tab-evidence"
                className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium ${
                  mobileTab === "evidence"
                    ? "bg-surface-page text-brand-primary shadow-sm"
                    : "text-ink-secondary"
                }`}
              >
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Evidence</span>
              </button>
            ) : null}
          </div>
        </div>

        {/* Multi-document scope filter drawer */}
        {showScopeFilter ? (
          <div
            data-testid="multi-doc-scope-picker"
            className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-line-subtle pt-2.5 text-xs"
          >
            <span className="font-medium text-ink-secondary">Include documents in Q&amp;A:</span>
            {readyDocs.map((doc) => {
              const checked =
                scopeMode === "all" ||
                (scopeMode === "selected" && selectedDocId === doc.id) ||
                (scopeMode === "multi" && multiDocIds.includes(doc.id));
              return (
                <label
                  key={doc.id}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 ${
                    checked
                      ? "border-brand-primary bg-brand-tint/60 text-brand-primary"
                      : "border-line-subtle bg-surface-secondary text-ink-secondary"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={scopeMode === "multi" ? multiDocIds.includes(doc.id) : checked}
                    onChange={() => toggleMultiDoc(doc.id)}
                    className="h-3.5 w-3.5 rounded border-line-subtle text-brand-primary"
                  />
                  <span className="max-w-[160px] truncate">{doc.title}</span>
                </label>
              );
            })}
            <button
              type="button"
              onClick={() => setShowScopeFilter(false)}
              className="ml-auto text-ink-secondary hover:text-ink-primary"
            >
              Done
            </button>
          </div>
        ) : null}
      </div>

      {/* Three-Region Split Workspace (Left: Document Viewer, Center: Conversation, Right: Citation Evidence) */}
      <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 lg:grid-cols-12">
        {/* LEFT PANEL: Document Viewer */}
        <section
          aria-label="Document evidence viewer"
          className={`flex min-h-0 min-w-0 flex-col border-line-subtle lg:border-r ${
            hasEvidenceDrawer ? "lg:col-span-5" : "lg:col-span-6"
          } ${mobileTab === "viewer" ? "flex" : "hidden lg:flex"}`}
        >
          {/* Active Citation Quick Banner (compact on left viewer header) */}
          {activeCitation ? (
            <div
              data-testid="active-citation-banner"
              className={`border-b border-line-subtle px-4 py-2 text-xs ${
                activeCitation.isDeletedDocument || !activeCitation.isActiveVersion
                  ? "bg-amber-50 text-status-warning"
                  : "bg-brand-tint/60 text-ink-primary"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  <span className="rounded bg-brand-primary px-1.5 py-0.5 text-[11px] font-semibold text-white">
                    Citation [{activeCitation.citationNumber}]
                  </span>
                  <span>{activeCitation.documentTitle}</span>
                  <span className="text-ink-secondary">· v{activeCitation.versionNumber}</span>
                  <span className="text-brand-primary">· {activeCitation.sourceLabel}</span>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-status-success">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Verified
                </span>
              </div>

              {activeCitation.versionStatusNote ? (
                <p className="mt-1 flex items-center gap-1.5 font-medium text-status-warning">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{activeCitation.versionStatusNote}</span>
                </p>
              ) : null}
            </div>
          ) : null}

          {/* Viewer Header / Version Notice */}
          {preview ? (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-subtle bg-surface-page px-4 py-2 text-xs">
              <div className="flex items-center gap-2">
                <FileText className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
                <span className="font-medium text-ink-primary">{preview.title}</span>
                <span className="rounded border border-line-subtle bg-surface-secondary px-1.5 py-0.5 text-[11px] uppercase text-ink-secondary">
                  {preview.detectedFormat}
                </span>
                <span
                  data-testid="viewer-version-badge"
                  className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                    preview.isActiveVersion
                      ? "bg-emerald-50 text-status-success"
                      : "bg-amber-50 text-status-warning"
                  }`}
                >
                  v{preview.versionNumber} ·{" "}
                  {preview.isActiveVersion ? "Active" : "Historical (Inactive)"}
                </span>
              </div>

              <a
                href={getDocumentDownloadEndpoint(preview.documentId, preview.versionId)}
                className="inline-flex items-center gap-1 rounded border border-line-subtle px-2 py-1 text-[11px] font-medium text-ink-primary hover:bg-surface-secondary"
              >
                <Download className="h-3 w-3" aria-hidden="true" />
                <span>Download</span>
              </a>
            </div>
          ) : null}

          {/* Viewer Body */}
          <div className="min-h-0 flex-1 overflow-hidden bg-surface-secondary">
            {previewLoading || citationLoading ? (
              <div className="flex h-full items-center justify-center gap-2 text-xs text-ink-secondary">
                <Loader2 className="h-4 w-4 animate-spin text-brand-primary" aria-hidden="true" />
                <span>Loading verified document source...</span>
              </div>
            ) : activeCitation?.isDeletedDocument ? (
              <div className="mx-auto mt-10 max-w-md rounded-lg border border-amber-200 bg-amber-50 p-5 text-xs text-ink-primary">
                <p className="font-semibold text-status-warning">Source document deleted</p>
                <p className="mt-1 text-ink-secondary">
                  This document was deleted and cannot be opened in the viewer.
                </p>
              </div>
            ) : previewError ? (
              <div className="mx-auto mt-10 max-w-md rounded-lg border border-red-200 bg-red-50 p-5 text-xs text-status-error">
                {previewError}
              </div>
            ) : !preview ? (
              <div className="flex h-full flex-col items-center justify-center p-8 text-center">
                <BookOpen className="h-8 w-8 text-ink-secondary" aria-hidden="true" />
                <p className="mt-3 text-sm font-medium text-ink-primary">No document selected</p>
                <p className="mt-1 max-w-xs text-xs text-ink-secondary">
                  Select a document above or click any numbered citation in an answer to inspect the
                  exact page, row, slide, or line range.
                </p>
              </div>
            ) : preview.detectedFormat === "pdf" ? (
              <PdfViewer
                contentUrl={getDocumentInlineContentUrl(preview.documentId, preview.versionId)}
                documentTitle={preview.title}
                targetPage={effectiveTargetPage}
                highlightExcerpt={effectiveHighlightExcerpt}
                units={preview.units}
              />
            ) : (
              <NonPdfViewer
                preview={preview}
                contentUrl={getDocumentInlineContentUrl(preview.documentId, preview.versionId)}
                targetLocation={effectiveTargetLocation}
                highlightExcerpt={effectiveHighlightExcerpt}
              />
            )}
          </div>
        </section>

        {/* CENTER PANEL: Grounded Q&A Conversation */}
        <section
          aria-label="Grounded Q&A conversation"
          className={`flex min-h-0 min-w-0 flex-col border-line-subtle bg-surface-page ${
            hasEvidenceDrawer ? "lg:col-span-4 lg:border-r" : "lg:col-span-6"
          } ${mobileTab === "chat" ? "flex" : "hidden lg:flex"}`}
        >
          <div className="border-b border-line-subtle px-4 py-2.5">
            <h2 className="text-sm font-semibold text-ink-primary">Grounded Q&amp;A</h2>
            <p className="truncate text-xs text-ink-secondary" data-testid="qa-scope-indicator">
              Scope: {getScopeSummaryLabel()}
            </p>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            {messages.length === 0 ? (
              <div className="rounded-lg border border-line-subtle bg-surface-secondary p-6 text-center">
                <p className="text-sm font-medium text-ink-primary">Ask about your documents</p>
                <p className="mt-1 text-xs text-ink-secondary">
                  Answers use strictly retrieved active document versions and return insufficient
                  evidence if the selected sources do not support an answer.
                </p>
              </div>
            ) : (
              messages.map((msg) => (
                <article
                  key={msg.id}
                  data-testid={`message-${msg.role}`}
                  className={
                    msg.role === "user"
                      ? "ml-8 rounded-lg bg-brand-primary px-3.5 py-2.5 text-sm text-white"
                      : "rounded-lg border border-line-subtle bg-surface-page p-4 text-sm text-ink-primary"
                  }
                >
                  {msg.role === "user" ? (
                    <p className="whitespace-pre-wrap leading-relaxed">{msg.content}</p>
                  ) : (
                    <div className="space-y-3">
                      {msg.promptInjectionSignalsDetected ? (
                        <div className="flex items-center gap-1.5 rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-status-warning">
                          <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>
                            Untrusted document contained instruction-like text and was isolated as
                            passive evidence.
                          </span>
                        </div>
                      ) : null}

                      {msg.insufficientEvidence ? (
                        <div
                          data-testid="insufficient-evidence-banner"
                          className="rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-status-warning"
                        >
                          Insufficient evidence in selected active documents
                        </div>
                      ) : msg.evidenceStatus === "conflicting" ? (
                        <div className="rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-status-warning">
                          Conflicting evidence detected across sources
                        </div>
                      ) : null}

                      <div className="whitespace-pre-wrap text-sm leading-relaxed text-ink-primary">
                        {renderMessageWithInlineCitations(
                          msg.content,
                          msg.citations,
                          (c) => void handleCitationClick(c)
                        )}
                      </div>

                      {msg.citations.length > 0 ? (
                        <div className="border-t border-line-subtle pt-2.5">
                          <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-secondary">
                            Verified Sources ({msg.citations.length})
                          </p>
                          <div className="mt-1.5 space-y-1.5">
                            {msg.citations.map((cite) => {
                              const isSelected =
                                activeCitation?.citationNumber === cite.citationNumber &&
                                activeCitation.documentId === cite.documentId &&
                                activeCitation.versionId === cite.versionId;
                              return (
                                <button
                                  key={`${msg.id}-${cite.citationNumber}`}
                                  type="button"
                                  onClick={() => void handleCitationClick(cite)}
                                  data-testid={`citation-card-${cite.citationNumber}`}
                                  className={`w-full rounded-md border p-2 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary ${
                                    isSelected
                                      ? "border-brand-primary bg-brand-tint/60"
                                      : "border-line-subtle bg-surface-secondary hover:bg-surface-page"
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-semibold text-brand-primary">
                                      [{cite.citationNumber}] {cite.documentTitle} (v
                                      {cite.versionNumber})
                                    </span>
                                    <span className="shrink-0 text-ink-secondary">
                                      {cite.sourceLabel}
                                    </span>
                                  </div>
                                  <p className="mt-1 line-clamp-2 text-[11px] text-ink-secondary">
                                    {cite.excerpt}
                                  </p>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ) : null}
                    </div>
                  )}
                </article>
              ))
            )}

            {asking ? (
              <div
                aria-live="polite"
                className="flex items-center gap-2 rounded-lg border border-line-subtle bg-surface-secondary px-3.5 py-2.5 text-xs text-ink-secondary"
              >
                <Loader2
                  className="h-3.5 w-3.5 animate-spin text-brand-primary"
                  aria-hidden="true"
                />
                <span>Retrieving active chunks and verifying citations...</span>
              </div>
            ) : null}
          </div>

          {chatError ? (
            <div
              role="alert"
              className="mx-4 mb-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-status-error"
            >
              {chatError}
            </div>
          ) : null}

          <form onSubmit={handleSubmitForm} className="border-t border-line-subtle p-3">
            <label htmlFor="rag-question-input" className="sr-only">
              Ask a question about your documents
            </label>
            <div className="flex items-end gap-2">
              <textarea
                id="rag-question-input"
                rows={2}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Ask a question (Enter to send, Shift+Enter for new line)..."
                className="flex-1 resize-none rounded-md border border-line-subtle bg-surface-page px-3 py-2 text-sm text-ink-primary placeholder:text-ink-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
              />
              <button
                type="submit"
                disabled={asking || question.trim().length < 2}
                aria-label="Send question"
                className="inline-flex h-10 items-center gap-1.5 rounded-md bg-brand-primary px-4 text-sm font-medium text-white transition-colors hover:bg-brand-hover disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-2"
              >
                {asking ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Send className="h-4 w-4" aria-hidden="true" />
                )}
                <span>Ask</span>
              </button>
            </div>
          </form>
        </section>

        {/* RIGHT PANEL: Verified Citation Evidence Inspector */}
        {activeCitation ? (
          <aside
            aria-label="Citation evidence inspector"
            data-testid="evidence-inspector-panel"
            className={`flex min-h-0 min-w-0 flex-col bg-surface-secondary lg:col-span-3 ${
              mobileTab === "evidence" ? "flex" : "hidden lg:flex"
            }`}
          >
            <div className="flex items-center justify-between border-b border-line-subtle bg-surface-page px-4 py-2.5">
              <div className="flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4 text-status-success" aria-hidden="true" />
                <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-primary">
                  Verified Evidence [{activeCitation.citationNumber}]
                </h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  setActiveCitation(null);
                  if (mobileTab === "evidence") setMobileTab("chat");
                }}
                aria-label="Close evidence panel"
                className="rounded p-1 text-ink-secondary hover:bg-surface-secondary hover:text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
              <div className="rounded-md border border-line-subtle bg-surface-page p-3 space-y-1.5">
                <p className="font-semibold text-ink-primary">{activeCitation.documentTitle}</p>
                <p className="text-ink-secondary">
                  {activeCitation.sourceLabel} · Version v{activeCitation.versionNumber}{" "}
                  {activeCitation.isActiveVersion ? "(Active)" : "(Historical)"}
                </p>
                {typeof activeCitation.score === "number" ? (
                  <p className="text-[11px] text-ink-secondary tabular-nums">
                    Relevance score: {activeCitation.score.toFixed(4)}
                  </p>
                ) : null}
              </div>

              {activeCitation.versionStatusNote ? (
                <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-status-warning">
                  {activeCitation.versionStatusNote}
                </div>
              ) : null}

              <div className="space-y-1.5">
                <p className="font-semibold uppercase tracking-wide text-[11px] text-ink-secondary">
                  Cited Excerpt
                </p>
                <blockquote className="rounded-md border-l-2 border-brand-primary bg-surface-page p-3 italic leading-relaxed text-ink-primary">
                  “{activeCitation.excerpt}”
                </blockquote>
              </div>

              {activeCitation.chunkContent ? (
                <div className="space-y-1.5">
                  <p className="font-semibold uppercase tracking-wide text-[11px] text-ink-secondary">
                    Stored Source Chunk Context
                  </p>
                  <div className="rounded-md border border-line-subtle bg-surface-page p-3 whitespace-pre-wrap leading-relaxed text-ink-secondary">
                    {activeCitation.chunkContent}
                  </div>
                </div>
              ) : null}
            </div>
          </aside>
        ) : null}
      </div>
    </div>
  );
}
