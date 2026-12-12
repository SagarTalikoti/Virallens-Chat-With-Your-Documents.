"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import Link from "next/link";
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
  BookOpen,
  Check,
  Copy,
  Download,
  FileText,
  Filter,
  Loader2,
  MessageSquare,
  Plus,
  Send,
  ShieldAlert,
  Upload,
} from "lucide-react";
import {
  ApiRequestError,
  askRagQuestion,
  getAuthToken,
  getConversationDetail,
  getDocumentDownloadEndpoint,
  getDocumentInlineContentUrl,
  getDocumentPreview,
  getVerifiedCitationDetail,
  listConversations,
  listDocuments,
} from "@/lib/api-client";
import { AssistantAvatar } from "./brand-icons";
import { ThinkingDotsLottie } from "./lottie-animations";
import { RichMessageContent } from "./rich-message-text";
import { LenisScrollContainer } from "./smooth-scroll-provider";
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
  const [justArrivedMessageId, setJustArrivedMessageId] = useState<string | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);

  const [mobileTab, setMobileTab] = useState<"chat" | "viewer">("chat");

  const scrollChatToBottom = useCallback(() => {
    if (typeof window === "undefined") return;
    window.requestAnimationFrame(() => {
      const el = chatScrollRef.current;
      if (el) {
        el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
      }
    });
  }, []);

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

  async function handleCitationClick(
    cite: CitationReference,
    opts: { switchToViewerOnMobile?: boolean } = {}
  ) {
    const fallbackTarget: UiCitationTarget = {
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

    const shouldReloadPreview =
      !preview ||
      preview.documentId !== fallbackTarget.documentId ||
      preview.versionId !== fallbackTarget.versionId;

    if (shouldReloadPreview) {
      setCitationLoading(true);
    }
    setPreviewError(null);

    try {
      let verifiedTarget: UiCitationTarget = fallbackTarget;
      if (cite.citationId) {
        const verified: VerifiedCitationDetail = await getVerifiedCitationDetail(cite.citationId);
        verifiedTarget = {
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
      }

      setActiveCitation(verifiedTarget);
      setSelectedDocId(verifiedTarget.documentId);
      if (opts.switchToViewerOnMobile !== false) {
        setMobileTab("viewer");
      }

      if (verifiedTarget.isDeletedDocument) {
        setPreview(null);
        return;
      }

      if (
        !preview ||
        preview.documentId !== verifiedTarget.documentId ||
        preview.versionId !== verifiedTarget.versionId
      ) {
        const docPreview = await getDocumentPreview(
          verifiedTarget.documentId,
          verifiedTarget.versionId
        );
        setPreview(docPreview);
      }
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

  async function submitQuestion(overrideQuestion?: string) {
    const trimmed = (overrideQuestion ?? question).trim();
    if (trimmed.length < 2 || asking) return;

    // Immediately clear composer and show optimistic user bubble for snappy responsiveness
    if (!overrideQuestion) {
      setQuestion("");
    }
    const optimisticId = `optimistic-user-${Date.now()}`;
    const optimisticMsg: ConversationMessageDto = {
      id: optimisticId,
      role: "user",
      content: trimmed,
      evidenceStatus: "sufficient",
      insufficientEvidence: false,
      model: null,
      promptInjectionSignalsDetected: false,
      citations: [],
      createdAt: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, optimisticMsg]);
    setAsking(true);
    setChatError(null);
    scrollChatToBottom();

    try {
      const documentIds = resolveScopedDocumentIds();
      const res = await askRagQuestion({
        question: trimmed,
        documentIds,
        conversationId: activeConversationId ?? undefined,
      });

      setActiveConversationId(res.conversationId);
      setJustArrivedMessageId(res.messageId);

      const [detail, convList] = await Promise.all([
        getConversationDetail(res.conversationId),
        listConversations(),
      ]);
      setMessages(detail.messages);
      setConversations(convList.conversations);
      scrollChatToBottom();

      const firstCite = res.citations[0];
      if (firstCite) {
        await handleCitationClick(firstCite, { switchToViewerOnMobile: false });
      }
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticId));
      if (!overrideQuestion) {
        setQuestion(trimmed);
      }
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

  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);

  function handleCopyAnswer(msgId: string, content: string) {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(content).then(() => {
        setCopiedMessageId(msgId);
        setTimeout(() => {
          setCopiedMessageId((cur) => (cur === msgId ? null : cur));
        }, 1800);
      });
    }
  }

  async function handleDownloadActivePreview() {
    if (!preview) return;
    try {
      const token = await getAuthToken();
      const res = await fetch(getDocumentDownloadEndpoint(preview.documentId, preview.versionId), {
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      if (!res.ok) return;
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = preview.title;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      // Non-fatal download error
    }
  }

  return (
    <div className="flex min-h-0 w-full max-w-full flex-1 flex-col overflow-x-hidden bg-surface-page lg:h-full">
      {/* Compact Mobile Tab Bar (< lg) */}
      <div className="flex items-center justify-between border-b border-line-subtle bg-surface-page px-3 py-2 lg:hidden">
        <span className="truncate text-xs font-semibold text-ink-primary">
          {preview?.title ?? "Workspace"}
        </span>
        <div className="flex rounded-lg border border-line-subtle bg-surface-secondary p-0.5">
          <button
            type="button"
            onClick={() => setMobileTab("chat")}
            data-testid="mobile-tab-chat"
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium ${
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
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium ${
              mobileTab === "viewer"
                ? "bg-surface-page text-brand-primary shadow-sm"
                : "text-ink-secondary"
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Document</span>
          </button>
        </div>
      </div>

      {/* Two-Column Split Workspace (Left: Document Viewer, Right: Conversation) */}
      <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 lg:grid-cols-12">
        {/* LEFT PANEL: Document Viewer */}
        <section
          aria-label="Document evidence viewer"
          className={`flex min-h-0 min-w-0 flex-col border-line-subtle lg:col-span-6 lg:border-r ${
            mobileTab === "viewer" ? "flex" : "hidden lg:flex"
          }`}
        >
          {/* Slim Single-Row Document Header */}
          {preview ? (
            <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-line-subtle bg-surface-page px-3.5 text-xs">
              <div className="flex min-w-0 items-center gap-2">
                <FileText className="h-3.5 w-3.5 shrink-0 text-ink-secondary" aria-hidden="true" />
                <span className="truncate font-semibold text-ink-primary">{preview.title}</span>
                <span className="shrink-0 rounded bg-surface-secondary px-1.5 py-0.5 text-[10px] font-medium uppercase text-ink-secondary">
                  {preview.detectedFormat}
                </span>
                <span
                  data-testid="viewer-version-badge"
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                    preview.isActiveVersion
                      ? "bg-emerald-50 text-status-success"
                      : "bg-amber-50 text-status-warning"
                  }`}
                >
                  v{preview.versionNumber}
                </span>
              </div>

              <button
                type="button"
                onClick={() => void handleDownloadActivePreview()}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-line-subtle px-2.5 py-1 text-[11px] font-medium text-ink-primary transition-colors hover:bg-surface-secondary"
              >
                <Download className="h-3 w-3" aria-hidden="true" />
                <span>Download</span>
              </button>
            </div>
          ) : null}

          {/* Viewer Body */}
          <div className="min-h-0 flex-1 overflow-hidden bg-surface-secondary">
            {previewLoading || citationLoading ? (
              <div className="flex h-full items-center justify-center gap-2 text-xs text-ink-secondary">
                <Loader2 className="h-4 w-4 animate-spin text-brand-primary" aria-hidden="true" />
                <span>Loading document...</span>
              </div>
            ) : activeCitation?.isDeletedDocument ? (
              <div className="mx-auto mt-10 max-w-md rounded-xl border border-amber-200 bg-amber-50 p-5 text-xs text-ink-primary">
                <p className="font-semibold text-status-warning">Source document deleted</p>
                <p className="mt-1 text-ink-secondary">
                  This document was deleted and cannot be opened in the viewer.
                </p>
              </div>
            ) : previewError ? (
              <div className="mx-auto mt-10 max-w-md rounded-xl border border-red-200 bg-red-50 p-5 text-xs text-status-error">
                {previewError}
              </div>
            ) : !preview ? (
              <div className="flex h-full flex-col items-center justify-center p-8 text-center">
                <BookOpen className="h-8 w-8 text-ink-secondary/70" aria-hidden="true" />
                <p className="mt-3 text-sm font-medium text-ink-primary">No document selected</p>
                <p className="mt-1 max-w-xs text-xs text-ink-secondary">
                  Choose a document from the top selector or upload a file from Home.
                </p>
              </div>
            ) : preview.detectedFormat === "pdf" ? (
              <PdfViewer
                contentUrl={getDocumentInlineContentUrl(preview.documentId, preview.versionId)}
                documentTitle={preview.title}
                targetPage={effectiveTargetPage}
                highlightExcerpt={null}
                units={preview.units}
              />
            ) : (
              <NonPdfViewer
                preview={preview}
                contentUrl={getDocumentInlineContentUrl(preview.documentId, preview.versionId)}
                targetLocation={effectiveTargetLocation}
                highlightExcerpt={null}
              />
            )}
          </div>
        </section>

        {/* RIGHT PANEL: Chat Conversation */}
        <section
          aria-label="Document conversation"
          className={`flex min-h-0 min-w-0 flex-col bg-surface-page lg:col-span-6 ${
            mobileTab === "chat" ? "flex" : "hidden lg:flex"
          }`}
        >
          {/* Single Clean Chat Control Bar */}
          <div className="border-b border-line-subtle bg-surface-page px-3 py-2 sm:px-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                <select
                  id="workspace-doc-select"
                  aria-label="Active document scope"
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
                  className="min-w-0 max-w-[190px] truncate rounded-lg border border-line-subtle bg-surface-page px-2.5 py-1 text-xs font-medium text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
                >
                  <option value="__ALL__">All documents ({readyDocs.length})</option>
                  {documents.map((doc) => (
                    <option key={doc.id} value={doc.id}>
                      {doc.title}
                    </option>
                  ))}
                </select>

                {readyDocs.length > 1 ? (
                  <button
                    type="button"
                    onClick={() => setShowScopeFilter((prev) => !prev)}
                    data-testid="toggle-scope-filter"
                    aria-expanded={showScopeFilter}
                    className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-xs font-medium transition-colors ${
                      scopeMode === "multi"
                        ? "border-brand-primary bg-brand-tint text-brand-primary"
                        : "border-line-subtle bg-surface-page text-ink-secondary hover:bg-surface-secondary"
                    }`}
                  >
                    <Filter className="h-3 w-3" aria-hidden="true" />
                    <span>{scopeMode === "multi" ? `${multiDocIds.length}` : "Scope"}</span>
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
                  className="min-w-0 max-w-[165px] truncate rounded-lg border border-line-subtle bg-surface-page px-2.5 py-1 text-xs text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
                >
                  <option value="">History</option>
                  {conversations.map((conv) => (
                    <option key={conv.id} value={conv.id}>
                      {conv.title}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                onClick={handleNewConversation}
                data-testid="new-conversation-btn"
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-line-subtle bg-surface-secondary px-2.5 py-1 text-xs font-medium text-ink-primary transition-colors hover:bg-surface-page"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>New chat</span>
              </button>
            </div>

            <span className="sr-only" data-testid="qa-scope-indicator">
              {getScopeSummaryLabel()}
            </span>

            {showScopeFilter ? (
              <div
                data-testid="multi-doc-scope-picker"
                className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-line-subtle pt-2 text-xs"
              >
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
                      <span className="max-w-[140px] truncate">{doc.title}</span>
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

          <LenisScrollContainer
            containerRef={chatScrollRef}
            className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6"
          >
            <div className="space-y-5">
              {messages.length === 0 && !asking ? (
                <div className="mx-auto mt-10 max-w-md space-y-4 rounded-2xl border border-line-subtle bg-surface-secondary/35 p-6 text-center animate-vl-fade-up">
                  <div className="flex justify-center">
                    <AssistantAvatar />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-ink-primary">
                      Ask a question about {preview ? preview.title : "your document"}
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
                      Answers come strictly from the uploaded text with page citations.
                    </p>
                  </div>
                  {readyDocs.length > 0 ? (
                    <div className="flex flex-wrap justify-center gap-2 pt-1">
                      {[
                        "Summarize the key points",
                        "List important dates, numbers & requirements",
                      ].map((starter) => (
                        <button
                          key={starter}
                          type="button"
                          onClick={() => void submitQuestion(starter)}
                          className="rounded-full border border-line-subtle bg-white px-3.5 py-1.5 text-xs font-medium text-ink-primary shadow-2xs transition-all hover:border-brand-primary/50 hover:bg-brand-tint/50 hover:text-brand-primary"
                        >
                          {starter}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : (
                messages.map((msg) => (
                  <article
                    key={msg.id}
                    data-testid={`message-${msg.role}`}
                    className={
                      msg.role === "user"
                        ? "ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-sm bg-[#F2F3F8] px-4 py-2.5 text-[13.5px] font-medium text-ink-primary animate-vl-msg-in"
                        : "space-y-3 py-1 text-ink-primary"
                    }
                  >
                    {msg.role === "user" ? (
                      <p className="whitespace-pre-wrap leading-relaxed">{msg.content}</p>
                    ) : (
                      <div className="space-y-2.5">
                        <div className="flex items-center gap-2">
                          <AssistantAvatar />
                          <span className="text-xs font-semibold text-ink-primary">ViralLens</span>
                        </div>

                        {msg.promptInjectionSignalsDetected ? (
                          <div className="flex items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-status-warning">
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
                            className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-status-warning"
                          >
                            Insufficient evidence in selected active documents
                          </div>
                        ) : msg.evidenceStatus === "conflicting" ? (
                          <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-status-warning">
                            Conflicting evidence detected across sources
                          </div>
                        ) : null}

                        <RichMessageContent
                          text={msg.content}
                          citations={msg.citations}
                          onSelectCitation={(c) => void handleCitationClick(c)}
                          animate={msg.id === justArrivedMessageId}
                        />

                        <div className="flex items-center gap-2 pt-0.5 text-xs text-ink-secondary">
                          <button
                            type="button"
                            onClick={() => handleCopyAnswer(msg.id, msg.content)}
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-ink-secondary transition-colors hover:bg-surface-secondary hover:text-ink-primary"
                          >
                            {copiedMessageId === msg.id ? (
                              <>
                                <Check className="h-3 w-3 text-status-success" aria-hidden="true" />
                                <span className="text-status-success">Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" aria-hidden="true" />
                                <span>Copy</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    )}
                  </article>
                ))
              )}

              {asking ? (
                <div
                  aria-live="polite"
                  data-testid="rag-thinking-indicator"
                  className="flex items-center gap-2.5 py-2 text-xs text-ink-secondary animate-vl-fade-up"
                >
                  <AssistantAvatar />
                  <ThinkingDotsLottie />
                </div>
              ) : null}
            </div>
          </LenisScrollContainer>

          {chatError ? (
            <div
              role="alert"
              className="mx-4 mb-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-status-error"
            >
              {chatError}
            </div>
          ) : null}

          <form onSubmit={handleSubmitForm} className="px-4 pb-4 pt-2">
            <label htmlFor="rag-question-input" className="sr-only">
              Ask a question about your documents
            </label>
            <div className="rounded-2xl border border-line-subtle bg-white p-3 shadow-[0_6px_22px_rgba(15,23,42,0.05)] transition-all focus-within:border-brand-primary focus-within:ring-2 focus-within:ring-brand-primary/15">
              <textarea
                id="rag-question-input"
                rows={2}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Ask a question..."
                className="w-full resize-none bg-transparent text-[13.5px] text-ink-primary placeholder:text-ink-secondary focus:outline-none"
              />
              <div className="mt-1.5 flex items-center justify-between gap-2 pt-1">
                <span className="text-[11px] text-ink-secondary/80">
                  Press Enter to send · Shift+Enter for new line
                </span>

                <div className="flex items-center gap-1.5">
                  <Link
                    href="/dashboard"
                    title="Upload new document"
                    aria-label="Upload new document"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-full text-ink-secondary transition-colors hover:bg-surface-secondary hover:text-ink-primary"
                  >
                    <Upload className="h-4 w-4" aria-hidden="true" />
                  </Link>
                  <button
                    type="submit"
                    disabled={asking || question.trim().length < 2}
                    aria-label="Send question"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-vl-gradient text-white shadow-[0_4px_12px_rgba(99,91,255,0.28)] transition-all hover:scale-105 disabled:opacity-40 disabled:hover:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-1"
                  >
                    {asking ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Send className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>
            </div>
          </form>
        </section>
      </div>
    </div>
  );
}
