"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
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
  ArrowUp,
  BookOpen,
  Check,
  Copy,
  Download,
  FileText,
  Filter,
  Loader2,
  MessageSquare,
  Plus,
  ShieldAlert,
} from "lucide-react";
import {
  ApiRequestError,
  askRagQuestion,
  getAuthToken,
  getCachedConversationsList,
  getCachedDocumentPreview,
  getCachedDocumentsList,
  getConversationDetail,
  getDocumentDownloadEndpoint,
  getDocumentInlineContentUrl,
  getDocumentPreview,
  getVerifiedCitationDetail,
  listConversations,
  listDocuments,
  seedConversationsCache,
  seedDocumentsCache,
} from "@/lib/api-client";
import { AssistantAvatar, ViralLensWordmark } from "./brand-icons";
import { ThinkingDotsLottie } from "./lottie-animations";
import { DocumentViewerSkeleton } from "./page-skeletons";
import { usePortalContext } from "./portal-context";
import { RichMessageContent } from "./rich-message-text";
import { LenisScrollContainer } from "./smooth-scroll-provider";
import { NonPdfViewer } from "./viewers/non-pdf-viewer";
import { PdfViewer } from "./viewers/pdf-viewer";

export interface RagWorkspaceProps {
  initialDocuments?: DocumentListItem[];
  initialConversations?: ConversationSummary[];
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
  const portalCtx = usePortalContext();
  const resolvedInitialDocs =
    initialDocuments ?? portalCtx?.documents ?? getCachedDocumentsList() ?? [];
  const resolvedInitialConvs = initialConversations ?? getCachedConversationsList() ?? [];

  const [documents, setDocuments] = useState<DocumentListItem[]>(resolvedInitialDocs);
  const readyDocs = documents.filter(
    (d) =>
      (d.activeVersion?.processingStage === "ready" &&
        d.activeVersion.embeddingStatus === "succeeded") ||
      (d.latestVersion.processingStage === "ready" &&
        d.latestVersion.embeddingStatus === "succeeded")
  );

  const [selectedDocId, setSelectedDocId] = useState<string>(
    initialDocumentId && resolvedInitialDocs.some((d) => d.id === initialDocumentId)
      ? initialDocumentId
      : (initialDocumentId ?? readyDocs[0]?.id ?? resolvedInitialDocs[0]?.id ?? "")
  );
  const [scopeMode, setScopeMode] = useState<"selected" | "multi" | "all">(
    initialDocumentId ? "selected" : "all"
  );
  const [multiDocIds, setMultiDocIds] = useState<string[]>(() =>
    initialDocumentId ? [initialDocumentId] : []
  );
  const [showScopeFilter, setShowScopeFilter] = useState(false);

  const [conversations, setConversations] = useState<ConversationSummary[]>(resolvedInitialConvs);
  const prevInitialDocIdRef = useRef<string | null | undefined>(initialDocumentId);

  const switchActiveDocument = useCallback((docId: string) => {
    if (!docId) return;
    setActiveCitation(null);
    setPreviewError(null);
    setScopeMode("selected");
    setSelectedDocId(docId);
    setMultiDocIds([docId]);
  }, []);

  useEffect(() => {
    if (initialDocuments && initialDocuments.length > 0) {
      setDocuments(initialDocuments);
      seedDocumentsCache(initialDocuments);
    } else if (portalCtx?.documents && portalCtx.documents.length > 0) {
      setDocuments((prev) => (prev.length > 0 ? prev : portalCtx.documents));
    }
  }, [initialDocuments, portalCtx?.documents]);

  useEffect(() => {
    if (initialConversations && initialConversations.length > 0) {
      setConversations(initialConversations);
      seedConversationsCache(initialConversations);
    }
  }, [initialConversations]);

  // Keep AppShell sidebar selection highlighted in sync with active workspace document
  useEffect(() => {
    if (!selectedDocId) return;
    window.dispatchEvent(
      new CustomEvent("virallens:select-document", {
        detail: { documentId: selectedDocId },
      })
    );
  }, [selectedDocId]);

  // Sync URL/prop changes when switching recent documents cleanly
  useEffect(() => {
    if (initialDocumentId === prevInitialDocIdRef.current) return;
    prevInitialDocIdRef.current = initialDocumentId;
    if (initialDocumentId) {
      switchActiveDocument(initialDocumentId);
    }
  }, [initialDocumentId, switchActiveDocument]);

  // Instant zero-reload document switching from the AppShell sidebar
  useEffect(() => {
    const onSelectDoc = (event: Event) => {
      const custom = event as CustomEvent<{ documentId?: string }>;
      if (custom.detail?.documentId) {
        switchActiveDocument(custom.detail.documentId);
      }
    };
    window.addEventListener("virallens:select-document", onSelectDoc);
    return () => window.removeEventListener("virallens:select-document", onSelectDoc);
  }, [switchActiveDocument]);

  useEffect(() => {
    const hasDocs = resolvedInitialDocs.length > 0;
    const hasConvs = resolvedInitialConvs.length > 0;
    if (hasDocs && hasConvs) {
      return;
    }
    let cancelled = false;
    void Promise.all([
      hasDocs
        ? Promise.resolve({ documents: resolvedInitialDocs, total: resolvedInitialDocs.length })
        : listDocuments(),
      hasConvs
        ? Promise.resolve({
            conversations: resolvedInitialConvs,
            total: resolvedInitialConvs.length,
          })
        : listConversations(),
    ])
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
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const autoFollowRef = useRef<boolean>(true);

  const [mobileTab, setMobileTab] = useState<"chat" | "viewer">("chat");

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(156, Math.max(44, el.scrollHeight))}px`;
  }, [question]);

  useEffect(() => {
    const el = chatScrollRef.current;
    if (!el) return;
    const handleScroll = () => {
      const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
      autoFollowRef.current = distanceFromBottom < 110;
    };
    el.addEventListener("scroll", handleScroll, { passive: true });
    return () => el.removeEventListener("scroll", handleScroll);
  }, []);

  const scrollChatToBottom = useCallback(() => {
    if (typeof window === "undefined") return;
    autoFollowRef.current = true;
    window.requestAnimationFrame(() => {
      const el = chatScrollRef.current;
      if (el) {
        el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
      }
    });
  }, []);

  const followGeneratingAnswer = useCallback(() => {
    if (!autoFollowRef.current) return;
    const el = chatScrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, []);

  // Load selected document preview on initial render or document switch
  useEffect(() => {
    if (!selectedDocId) {
      setPreview(null);
      setPreviewLoading(false);
      return;
    }
    if (activeCitation && activeCitation.documentId === selectedDocId) {
      return;
    }

    const cached = getCachedDocumentPreview(selectedDocId);
    if (cached) {
      setPreview(cached);
      setPreviewError(null);
      setPreviewLoading(false);
      return;
    }

    let cancelled = false;
    setPreview(null);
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

      const assistantMsg: ConversationMessageDto = {
        id: res.messageId,
        role: "assistant",
        content: res.answer,
        evidenceStatus: res.evidenceStatus,
        insufficientEvidence: res.insufficientEvidence,
        model: res.model,
        promptInjectionSignalsDetected: res.promptInjectionSignalsDetected,
        citations: res.citations,
        createdAt: new Date().toISOString(),
      };

      setActiveConversationId(res.conversationId);
      setJustArrivedMessageId(res.messageId);
      setMessages((prev) => [...prev, assistantMsg]);
      setAsking(false);
      scrollChatToBottom();

      // Refresh sidebar/history and jump document viewer concurrently without delaying answer reveal
      void listConversations()
        .then((convList) => setConversations(convList.conversations))
        .catch(() => undefined);

      const firstCite = res.citations[0];
      if (firstCite) {
        setActiveCitation({
          citationNumber: firstCite.citationNumber,
          documentId: firstCite.documentId,
          versionId: firstCite.versionId,
          versionNumber: firstCite.versionNumber,
          documentTitle: firstCite.documentTitle,
          pageNumber: firstCite.pageNumber,
          sourceLocation: firstCite.sourceLocation,
          sourceLabel: firstCite.sourceLabel,
          excerpt: firstCite.excerpt,
          score: firstCite.score,
          isActiveVersion: true,
          isDeletedDocument: false,
          versionStatusNote: null,
        });
        if (firstCite.documentId !== selectedDocId) {
          setSelectedDocId(firstCite.documentId);
        }
        if (
          !preview ||
          preview.documentId !== firstCite.documentId ||
          preview.versionId !== firstCite.versionId
        ) {
          void getDocumentPreview(firstCite.documentId, firstCite.versionId)
            .then((docPreview) => setPreview(docPreview))
            .catch(() => undefined);
        }
      }
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticId));
      if (!overrideQuestion) {
        setQuestion(trimmed);
      }
      setAsking(false);
      setChatError(
        err instanceof ApiRequestError
          ? err.message
          : "Unable to generate a grounded answer right now."
      );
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

  const selectedDocMeta = documents.find((d) => d.id === selectedDocId) ?? null;
  const optimisticPdfVersionId =
    !activeCitation && selectedDocMeta && selectedDocMeta.latestVersion.detectedFormat === "pdf"
      ? (selectedDocMeta.activeVersionId ?? selectedDocMeta.latestVersion.id)
      : null;
  const activeHeaderDoc = preview
    ? {
        title: preview.title,
        detectedFormat: preview.detectedFormat,
        versionNumber: preview.versionNumber,
        isActiveVersion: preview.isActiveVersion,
      }
    : optimisticPdfVersionId && selectedDocMeta
      ? {
          title: selectedDocMeta.title,
          detectedFormat: selectedDocMeta.latestVersion.detectedFormat,
          versionNumber:
            selectedDocMeta.activeVersion?.versionNumber ??
            selectedDocMeta.latestVersion.versionNumber,
          isActiveVersion: true,
        }
      : null;

  return (
    <div className="flex min-h-0 w-full max-w-full flex-1 flex-col overflow-x-hidden bg-surface-page lg:h-full">
      {/* Compact Mobile Tab Bar (< lg) */}
      <div className="flex items-center justify-between border-b border-line-subtle bg-surface-page px-3 py-2 lg:hidden">
        <span className="truncate text-xs font-semibold text-ink-primary">
          {activeHeaderDoc?.title ?? "Workspace"}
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
      <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 lg:grid-cols-12 lg:grid-rows-[minmax(0,1fr)] lg:overflow-hidden">
        {/* LEFT PANEL: Document Viewer */}
        <section
          aria-label="Document evidence viewer"
          className={`flex h-full min-h-0 min-w-0 flex-col border-line-subtle lg:col-span-6 lg:border-r ${
            mobileTab === "viewer" ? "flex" : "hidden lg:flex"
          }`}
        >
          {/* Slim Single-Row Document Header */}
          {activeHeaderDoc ? (
            <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-line-subtle bg-surface-page px-3.5 text-xs">
              <div className="flex min-w-0 items-center gap-2">
                <FileText className="h-3.5 w-3.5 shrink-0 text-ink-secondary" aria-hidden="true" />
                <span className="truncate font-semibold text-ink-primary">
                  {activeHeaderDoc.title}
                </span>
                <span className="shrink-0 rounded bg-surface-secondary px-1.5 py-0.5 text-[10px] font-medium uppercase text-ink-secondary">
                  {activeHeaderDoc.detectedFormat}
                </span>
                <span
                  data-testid="viewer-version-badge"
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                    activeHeaderDoc.isActiveVersion
                      ? "bg-emerald-50 text-status-success"
                      : "bg-amber-50 text-status-warning"
                  }`}
                >
                  v{activeHeaderDoc.versionNumber}
                </span>
              </div>

              <button
                type="button"
                onClick={() => void handleDownloadActivePreview()}
                disabled={!preview}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-line-subtle px-2.5 py-1 text-[11px] font-medium text-ink-primary transition-colors hover:bg-surface-secondary disabled:opacity-50"
              >
                <Download className="h-3 w-3" aria-hidden="true" />
                <span>Download</span>
              </button>
            </div>
          ) : null}

          {/* Viewer Body */}
          <div
            data-lenis-prevent="true"
            className="min-h-0 flex-1 overflow-hidden bg-surface-secondary"
          >
            {activeCitation?.isDeletedDocument ? (
              <div className="mx-auto mt-10 max-w-md rounded-xl border border-amber-200 bg-amber-50 p-5 text-xs text-ink-primary">
                <p className="font-semibold text-status-warning">Source document deleted</p>
                <p className="mt-1 text-ink-secondary">
                  This document was deleted and cannot be opened in the viewer.
                </p>
              </div>
            ) : previewError && !optimisticPdfVersionId ? (
              <div className="mx-auto mt-10 max-w-md rounded-xl border border-red-200 bg-red-50 p-5 text-xs text-status-error">
                {previewError}
              </div>
            ) : preview ? (
              preview.detectedFormat === "pdf" ? (
                <PdfViewer
                  key={preview.versionId}
                  contentUrl={getDocumentInlineContentUrl(preview.documentId, preview.versionId)}
                  documentTitle={preview.title}
                  targetPage={effectiveTargetPage}
                  highlightExcerpt={null}
                  units={preview.units}
                />
              ) : (
                <NonPdfViewer
                  key={preview.versionId}
                  preview={preview}
                  contentUrl={getDocumentInlineContentUrl(preview.documentId, preview.versionId)}
                  targetLocation={effectiveTargetLocation}
                  highlightExcerpt={null}
                />
              )
            ) : optimisticPdfVersionId && selectedDocMeta ? (
              <PdfViewer
                key={optimisticPdfVersionId}
                contentUrl={getDocumentInlineContentUrl(selectedDocMeta.id, optimisticPdfVersionId)}
                documentTitle={selectedDocMeta.title}
                targetPage={effectiveTargetPage}
                highlightExcerpt={null}
                units={[]}
              />
            ) : previewLoading || citationLoading ? (
              <DocumentViewerSkeleton />
            ) : (
              <div className="flex h-full flex-col items-center justify-center p-8 text-center">
                <BookOpen className="h-8 w-8 text-ink-secondary/70" aria-hidden="true" />
                <p className="mt-3 text-sm font-medium text-ink-primary">No document selected</p>
                <p className="mt-1 max-w-xs text-xs text-ink-secondary">
                  Choose a document from the top selector or upload a file from Home.
                </p>
              </div>
            )}
          </div>
        </section>

        {/* RIGHT PANEL: Chat Conversation */}
        <section
          aria-label="Document conversation"
          className={`flex h-full min-h-0 min-w-0 flex-col bg-surface-page lg:col-span-6 ${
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
                      switchActiveDocument(val);
                      if (typeof window !== "undefined") {
                        window.history.replaceState(
                          null,
                          "",
                          `/workspace?documentId=${encodeURIComponent(val)}`
                        );
                        window.dispatchEvent(
                          new CustomEvent("virallens:select-document", {
                            detail: { documentId: val },
                          })
                        );
                      }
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
                <div className="mx-auto mt-10 max-w-md space-y-4 rounded-3xl border border-[#E4E7F2] vl-liquid-surface p-7 text-center shadow-[0_12px_36px_rgba(15,23,42,0.04)] animate-vl-liquid-in">
                  <div className="flex flex-col items-center justify-center gap-2">
                    <AssistantAvatar size={44} />
                    <ViralLensWordmark className="text-[18px]" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-ink-primary">
                      Ask anything about {preview ? preview.title : "your document"}
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
                      Fast, structured answers grounded directly in your uploaded files.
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
                          className="rounded-full border border-[#DFE4F0] bg-white px-3.5 py-1.5 text-xs font-medium text-ink-primary shadow-2xs transition-all hover:border-[#4312EE]/45 hover:bg-[#4312EE]/5 hover:text-[#4312EE]"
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
                        ? "ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-sm bg-[#F2F3F8] px-4 py-2.5 text-[13.5px] font-medium text-ink-primary shadow-2xs animate-vl-msg-in"
                        : "space-y-3 py-1 text-ink-primary"
                    }
                  >
                    {msg.role === "user" ? (
                      <p className="whitespace-pre-wrap leading-relaxed">{msg.content}</p>
                    ) : (
                      <div className="space-y-2.5">
                        <div className="flex items-center gap-2">
                          <AssistantAvatar size={24} />
                          <ViralLensWordmark className="text-[13px]" />
                        </div>

                        {msg.promptInjectionSignalsDetected ? (
                          <div className="flex items-center gap-1.5 rounded-xl border border-line-subtle bg-surface-secondary px-3 py-2 text-xs text-ink-secondary">
                            <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>
                              Document instructions were safely ignored; treated as passive source
                              text.
                            </span>
                          </div>
                        ) : null}

                        {msg.insufficientEvidence ? (
                          <p
                            data-testid="insufficient-evidence-message"
                            className="text-[13.5px] leading-[1.68] text-[#475467] animate-vl-liquid-in"
                          >
                            I couldn&apos;t find enough relevant information in the selected
                            documents to answer that question.
                          </p>
                        ) : (
                          <RichMessageContent
                            text={msg.content}
                            citations={msg.citations}
                            onSelectCitation={(c) => void handleCitationClick(c)}
                            animate={msg.id === justArrivedMessageId}
                            onStreamProgress={
                              msg.id === justArrivedMessageId ? followGeneratingAnswer : undefined
                            }
                          />
                        )}

                        {!msg.insufficientEvidence ? (
                          <div className="flex items-center gap-2 pt-0.5 text-xs text-ink-secondary">
                            <button
                              type="button"
                              onClick={() => handleCopyAnswer(msg.id, msg.content)}
                              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-ink-secondary transition-colors hover:bg-surface-secondary hover:text-ink-primary"
                            >
                              {copiedMessageId === msg.id ? (
                                <>
                                  <Check
                                    className="h-3 w-3 text-status-success"
                                    aria-hidden="true"
                                  />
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
                        ) : null}
                      </div>
                    )}
                  </article>
                ))
              )}

              {asking ? (
                <div
                  aria-live="polite"
                  data-testid="rag-thinking-indicator"
                  className="flex items-center gap-2 py-1 text-xs text-ink-secondary animate-vl-fade-up"
                >
                  <AssistantAvatar size={24} />
                  <ViralLensWordmark className="text-[13px]" />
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

          <form onSubmit={handleSubmitForm} className="px-4 pb-4 pt-2 sm:px-6">
            <label htmlFor="rag-question-input" className="sr-only">
              Ask a question about your documents
            </label>
            <div className="vl-travel-border-composer shadow-[0_10px_32px_rgba(15,23,42,0.06)] transition-shadow duration-200 focus-within:shadow-[0_14px_38px_rgba(67,18,238,0.12)]">
              <div className="rounded-[22.5px] bg-white/95 px-4 pb-3 pt-3.5 backdrop-blur-xl">
                <textarea
                  ref={textareaRef}
                  id="rag-question-input"
                  rows={1}
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="Ask anything about your document..."
                  className="min-h-[44px] max-h-[156px] w-full resize-none bg-transparent text-[13.5px] leading-relaxed text-ink-primary placeholder:text-ink-secondary/75 focus:outline-none"
                />
                <div className="mt-2 flex items-center justify-between gap-2 border-t border-[#ECEFF6] pt-2.5">
                  <span className="truncate text-[11px] text-ink-secondary/80">
                    Enter to send · Shift+Enter for new line
                  </span>

                  <button
                    type="submit"
                    disabled={asking || question.trim().length < 2}
                    aria-label="Send question"
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-vl-gradient text-white shadow-[0_4px_14px_rgba(67,18,238,0.28)] transition-all hover:scale-105 disabled:opacity-35 disabled:hover:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4312EE] focus-visible:ring-offset-1"
                  >
                    {asking ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <ArrowUp className="h-4 w-4" aria-hidden="true" />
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
