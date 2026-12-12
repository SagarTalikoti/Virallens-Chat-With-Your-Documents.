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
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  BookOpen,
  Check,
  ChevronDown,
  Copy,
  FileText,
  History,
  Layers,
  Loader2,
  MessageSquare,
  Plus,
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
import { AssistantAvatar, FileTypeBadge, ViralLensWordmark } from "./brand-icons";
import { ThinkingDotsLottie } from "./lottie-animations";
import { ChatConversationSkeleton, DocumentViewerSkeleton } from "./page-skeletons";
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
  citationId?: string;
  citationNumber: number;
  chunkId?: string;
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

  const initialResolvedDocId =
    initialDocumentId && resolvedInitialDocs.some((d) => d.id === initialDocumentId)
      ? initialDocumentId
      : (initialDocumentId ?? readyDocs[0]?.id ?? resolvedInitialDocs[0]?.id ?? "");

  const [selectedDocId, setSelectedDocId] = useState<string>(initialResolvedDocId);
  const [scopeMode, setScopeMode] = useState<"selected" | "multi" | "all">(
    initialResolvedDocId ? "selected" : "all"
  );
  const [multiDocIds, setMultiDocIds] = useState<string[]>(() =>
    initialResolvedDocId ? [initialResolvedDocId] : []
  );
  const [docMenuOpen, setDocMenuOpen] = useState(false);
  const [historyMenuOpen, setHistoryMenuOpen] = useState(false);
  const docMenuRef = useRef<HTMLDivElement | null>(null);
  const historyMenuRef = useRef<HTMLDivElement | null>(null);

  const [conversations, setConversations] = useState<ConversationSummary[]>(resolvedInitialConvs);
  const prevInitialDocIdRef = useRef<string | null | undefined>(initialDocumentId);

  const [activeConversationId, setActiveConversationId] = useState<string | null>(
    initialConversationId ?? null
  );
  const [messages, setMessages] = useState<ConversationMessageDto[]>([]);

  const [preview, setPreview] = useState<DocumentPreviewResponse | null>(null);
  const [previewLoading, setPreviewLoading] = useState<boolean>(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [switchingDoc, setSwitchingDoc] = useState<boolean>(false);
  const [pdfLoading, setPdfLoading] = useState<boolean>(false);

  const [activeCitation, setActiveCitation] = useState<UiCitationTarget | null>(null);
  const [citationLoading, setCitationLoading] = useState<boolean>(false);
  const [citationNavTrigger, setCitationNavTrigger] = useState<number>(0);

  const handlePdfLoadingChange = useCallback((loading: boolean) => {
    setPdfLoading(loading);
  }, []);

  const switchActiveDocument = useCallback(
    (docId: string) => {
      if (!docId) return;
      if (docId !== selectedDocId) {
        setSwitchingDoc(true);
        const targetMeta = documents.find((d) => d.id === docId);
        if (targetMeta?.latestVersion.detectedFormat === "pdf") {
          setPdfLoading(true);
        } else {
          setPdfLoading(false);
        }
      }
      setActiveCitation(null);
      setPreviewError(null);
      setScopeMode("selected");
      setSelectedDocId(docId);
      setMultiDocIds([docId]);
      setDocMenuOpen(false);
      setHistoryMenuOpen(false);
      // Start cleanly scoped to the selected document instead of carrying over previous PDF history
      if (activeConversationId) {
        const conv = conversations.find((c) => c.id === activeConversationId);
        const belongs =
          conv && (conv.documentId === docId || conv.selectedDocumentIds.includes(docId));
        if (!belongs) {
          setActiveConversationId(null);
          setMessages([]);
        }
      }
    },
    [activeConversationId, conversations, documents, selectedDocId]
  );

  useEffect(() => {
    if (!switchingDoc) return;
    if (previewError) {
      setSwitchingDoc(false);
      return;
    }
    const targetMeta = documents.find((d) => d.id === selectedDocId);
    const isPdf = targetMeta?.latestVersion.detectedFormat === "pdf";
    const previewReady = isPdf ? true : !previewLoading && preview?.documentId === selectedDocId;
    const pdfReady = isPdf ? !pdfLoading : true;
    if (previewReady && pdfReady) {
      setSwitchingDoc(false);
    }
  }, [
    switchingDoc,
    previewLoading,
    pdfLoading,
    previewError,
    preview?.documentId,
    selectedDocId,
    documents,
  ]);

  useEffect(() => {
    if (!docMenuOpen && !historyMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (docMenuRef.current && target && !docMenuRef.current.contains(target)) {
        setDocMenuOpen(false);
      }
      if (historyMenuRef.current && target && !historyMenuRef.current.contains(target)) {
        setHistoryMenuOpen(false);
      }
    };
    const handleKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        setDocMenuOpen(false);
        setHistoryMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleKey);
    return () => {
      window.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleKey);
    };
  }, [docMenuOpen, historyMenuOpen]);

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
  // Keep RagWorkspace synchronized immediately whenever any document is uploaded or deleted
  useEffect(() => {
    const onDocsUpdated = (event: Event) => {
      const custom = event as CustomEvent<{ deletedId?: string }>;
      const deletedId = custom.detail?.deletedId;
      if (deletedId) {
        setDocuments((prev) => prev.filter((d) => d.id !== deletedId));
        setMultiDocIds((prev) => prev.filter((id) => id !== deletedId));
        setActiveCitation((prev) => (prev?.documentId === deletedId ? null : prev));
        setPreview((prev) => (prev?.documentId === deletedId ? null : prev));
        setSelectedDocId((prev) => (prev === deletedId ? "" : prev));
        setConversations((prev) =>
          prev.filter(
            (c) =>
              c.documentId !== deletedId &&
              !(c.selectedDocumentIds.length === 1 && c.selectedDocumentIds[0] === deletedId)
          )
        );
        if (activeConversationId) {
          const activeConv = conversations.find((c) => c.id === activeConversationId);
          if (
            activeConv &&
            (activeConv.documentId === deletedId ||
              activeConv.selectedDocumentIds.includes(deletedId))
          ) {
            setActiveConversationId(null);
            setMessages([]);
          }
        }
      }

      void Promise.all([
        listDocuments({}, { bypassCache: true }),
        listConversations({ bypassCache: true }),
      ])
        .then(([docsRes, convRes]) => {
          setDocuments(docsRes.documents);
          setConversations(convRes.conversations);
          setSelectedDocId((prev) => {
            if (prev && docsRes.documents.some((d) => d.id === prev)) return prev;
            const nextDoc =
              docsRes.documents.find((d) => d.activeVersion?.processingStage === "ready") ??
              docsRes.documents[0];
            return nextDoc?.id ?? "";
          });
        })
        .catch(() => undefined);
    };

    window.addEventListener("virallens:documents-updated", onDocsUpdated);
    return () => window.removeEventListener("virallens:documents-updated", onDocsUpdated);
  }, [activeConversationId, conversations]);

  const [question, setQuestion] = useState<string>("");
  const [asking, setAsking] = useState<boolean>(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [justArrivedMessageId, setJustArrivedMessageId] = useState<string | null>(null);
  const [showScrollToBottom, setShowScrollToBottom] = useState<boolean>(false);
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
      setShowScrollToBottom(distanceFromBottom > 90 && el.scrollHeight > el.clientHeight + 40);
    };
    el.addEventListener("scroll", handleScroll, { passive: true });
    return () => el.removeEventListener("scroll", handleScroll);
  }, []);

  useEffect(() => {
    const el = chatScrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowScrollToBottom(
      messages.length > 0 && distanceFromBottom > 90 && el.scrollHeight > el.clientHeight + 40
    );
  }, [messages.length, asking]);

  const scrollChatToBottom = useCallback(() => {
    if (typeof window === "undefined") return;
    autoFollowRef.current = true;
    setShowScrollToBottom(false);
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
      citationId: cite.citationId,
      citationNumber: cite.citationNumber,
      chunkId: cite.chunkId,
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
          citationId: verified.citationId,
          citationNumber: verified.citationNumber,
          chunkId: verified.chunkId,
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
      setCitationNavTrigger((n) => n + 1);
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
          citationId: firstCite.citationId,
          citationNumber: firstCite.citationNumber,
          chunkId: firstCite.chunkId,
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
        setCitationNavTrigger((n) => n + 1);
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

  const effectiveTargetPage =
    activeCitation && preview && activeCitation.documentId === preview.documentId
      ? activeCitation.pageNumber
      : 1;
  const effectiveTargetLocation =
    activeCitation && preview && activeCitation.documentId === preview.documentId
      ? activeCitation.sourceLocation
      : null;
  const effectiveHighlightExcerpt =
    activeCitation &&
    preview &&
    activeCitation.documentId === preview.documentId &&
    activeCitation.versionId === preview.versionId
      ? activeCitation.excerpt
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

  const showSplitPreparingOverlay =
    switchingDoc &&
    messages.length === 0 &&
    !asking &&
    !chatError &&
    (previewLoading || pdfLoading || preview?.documentId !== selectedDocId);

  return (
    <div className="flex h-full min-h-0 w-full max-w-full flex-1 flex-col overflow-hidden bg-surface-page">
      {/* Compact Mobile Tab Bar (< lg) */}
      <div className="flex shrink-0 items-center justify-between border-b border-line-subtle bg-surface-page px-3 py-1.5 lg:hidden">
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
      <div className="relative grid min-h-0 min-w-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)] overflow-hidden lg:grid-cols-12">
        {showSplitPreparingOverlay ? (
          <div
            data-testid="workspace-preparing-overlay"
            className="absolute inset-0 z-30 grid grid-cols-1 bg-white lg:grid-cols-12"
          >
            <div className="flex min-h-0 flex-col border-b border-line-subtle bg-white lg:col-span-6 lg:border-b-0 lg:border-r">
              <DocumentViewerSkeleton label="Preparing..." />
            </div>
            <div className="hidden min-h-0 flex-col bg-white lg:col-span-6 lg:flex">
              <ChatConversationSkeleton />
            </div>
          </div>
        ) : null}
        {/* LEFT PANEL: Document Viewer */}
        <section
          aria-label="Document evidence viewer"
          className={`flex h-full min-h-0 min-w-0 flex-col border-line-subtle lg:col-span-6 lg:border-r ${
            mobileTab === "viewer" ? "flex" : "hidden lg:flex"
          }`}
        >
          {/* Aligned 56px Top Document Header */}
          <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-line-subtle bg-surface-page px-4 text-xs">
            {activeHeaderDoc ? (
              <>
                <div className="flex min-w-0 items-center gap-2">
                  <FileText
                    className="h-3.5 w-3.5 shrink-0 text-ink-secondary"
                    aria-hidden="true"
                  />
                  <span className="truncate text-[13px] font-semibold text-ink-primary">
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
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl border border-line-subtle bg-white px-3 text-xs font-medium text-ink-primary transition-colors hover:bg-surface-secondary disabled:opacity-50"
                >
                  <ArrowDownToLine
                    className="h-3.5 w-3.5 text-ink-secondary"
                    strokeWidth={1.8}
                    aria-hidden="true"
                  />
                  <span>Download</span>
                </button>
              </>
            ) : (
              <span className="text-[13px] font-medium text-ink-secondary">Document Preview</span>
            )}
          </div>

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
                  highlightExcerpt={effectiveHighlightExcerpt}
                  navigationTrigger={citationNavTrigger}
                  units={preview.units}
                  onLoadingStateChange={handlePdfLoadingChange}
                />
              ) : (
                <NonPdfViewer
                  key={preview.versionId}
                  preview={preview}
                  contentUrl={getDocumentInlineContentUrl(preview.documentId, preview.versionId)}
                  targetLocation={effectiveTargetLocation}
                  highlightExcerpt={effectiveHighlightExcerpt}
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
                onLoadingStateChange={handlePdfLoadingChange}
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
          className={`relative flex h-full min-h-0 min-w-0 flex-col bg-surface-page lg:col-span-6 ${
            mobileTab === "chat" ? "flex" : "hidden lg:flex"
          }`}
        >
          {/* Aligned 56px Top Chat Control Bar */}
          <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-line-subtle bg-surface-page px-4">
            <div className="flex min-w-0 items-center gap-2">
              {/* Custom Neat Document Dropdown */}
              <div ref={docMenuRef} className="relative">
                <button
                  id="workspace-doc-select"
                  type="button"
                  aria-haspopup="listbox"
                  aria-expanded={docMenuOpen}
                  aria-label="Active document scope"
                  onClick={() => {
                    setDocMenuOpen((prev) => !prev);
                    setHistoryMenuOpen(false);
                  }}
                  className={`inline-flex h-8 max-w-[230px] items-center gap-2 rounded-xl border px-2.5 text-xs font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4312EE]/40 ${
                    docMenuOpen
                      ? "border-[#4312EE]/50 bg-[#F7F6FF] text-ink-primary shadow-2xs"
                      : "border-line-subtle bg-white text-ink-primary hover:border-[#CFD5E6] hover:bg-surface-secondary/50"
                  }`}
                >
                  {scopeMode === "all" || !selectedDocMeta ? (
                    <Layers className="h-3.5 w-3.5 shrink-0 text-[#4312EE]" aria-hidden="true" />
                  ) : (
                    <FileTypeBadge
                      formatCategory={selectedDocMeta.latestVersion.formatCategory}
                      detectedFormat={selectedDocMeta.latestVersion.detectedFormat}
                      size="sm"
                    />
                  )}
                  <span className="truncate">
                    {scopeMode === "all"
                      ? `All documents (${readyDocs.length})`
                      : (selectedDocMeta?.title ?? "Select document")}
                  </span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 shrink-0 text-ink-secondary transition-transform duration-150 ${
                      docMenuOpen ? "rotate-180 text-[#4312EE]" : ""
                    }`}
                    aria-hidden="true"
                  />
                </button>

                {docMenuOpen ? (
                  <div
                    role="listbox"
                    aria-label="Choose active document"
                    className="absolute left-0 top-10 z-40 w-64 rounded-2xl border border-[#E3E7F2] bg-white/95 p-1.5 shadow-[0_14px_36px_rgba(15,23,42,0.12)] backdrop-blur-xl animate-vl-fade-up"
                  >
                    <button
                      type="button"
                      role="option"
                      aria-selected={scopeMode === "all"}
                      onClick={() => {
                        setActiveCitation(null);
                        setScopeMode("all");
                        setDocMenuOpen(false);
                      }}
                      className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs transition-colors ${
                        scopeMode === "all"
                          ? "bg-[#F3F1FF] font-semibold text-[#4312EE]"
                          : "text-ink-primary hover:bg-surface-secondary"
                      }`}
                    >
                      <Layers className="h-3.5 w-3.5 shrink-0 text-[#4312EE]" aria-hidden="true" />
                      <span className="flex-1 truncate">All documents ({readyDocs.length})</span>
                      {scopeMode === "all" ? (
                        <Check className="h-3.5 w-3.5 shrink-0 text-[#4312EE]" aria-hidden="true" />
                      ) : null}
                    </button>

                    {documents.length > 0 ? (
                      <div className="my-1 border-t border-line-subtle/70" />
                    ) : null}

                    <div className="max-h-60 space-y-0.5 overflow-y-auto">
                      {documents.map((doc) => {
                        const isCurrent = scopeMode === "selected" && selectedDocId === doc.id;
                        return (
                          <button
                            key={doc.id}
                            type="button"
                            role="option"
                            aria-selected={isCurrent}
                            onClick={() => {
                              switchActiveDocument(doc.id);
                              if (typeof window !== "undefined") {
                                window.history.replaceState(
                                  null,
                                  "",
                                  `/workspace?documentId=${encodeURIComponent(doc.id)}`
                                );
                                window.dispatchEvent(
                                  new CustomEvent("virallens:select-document", {
                                    detail: { documentId: doc.id },
                                  })
                                );
                              }
                            }}
                            className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs transition-colors ${
                              isCurrent
                                ? "bg-[#F3F1FF] font-semibold text-[#4312EE]"
                                : "text-ink-primary hover:bg-surface-secondary"
                            }`}
                          >
                            <FileTypeBadge
                              formatCategory={doc.latestVersion.formatCategory}
                              detectedFormat={doc.latestVersion.detectedFormat}
                              size="sm"
                            />
                            <span className="flex-1 truncate">{doc.title}</span>
                            {isCurrent ? (
                              <Check
                                className="h-3.5 w-3.5 shrink-0 text-[#4312EE]"
                                aria-hidden="true"
                              />
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </div>

              {/* Custom Neat History Dropdown */}
              <div ref={historyMenuRef} className="relative">
                <button
                  type="button"
                  aria-haspopup="listbox"
                  aria-expanded={historyMenuOpen}
                  aria-label="Conversation history"
                  onClick={() => {
                    setHistoryMenuOpen((prev) => !prev);
                    setDocMenuOpen(false);
                  }}
                  className={`inline-flex h-8 max-w-[190px] items-center gap-2 rounded-xl border px-2.5 text-xs font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4312EE]/40 ${
                    historyMenuOpen
                      ? "border-[#4312EE]/50 bg-[#F7F6FF] text-ink-primary shadow-2xs"
                      : "border-line-subtle bg-white text-ink-secondary hover:border-[#CFD5E6] hover:bg-surface-secondary/50 hover:text-ink-primary"
                  }`}
                >
                  <History className="h-3.5 w-3.5 shrink-0 text-ink-secondary" aria-hidden="true" />
                  <span className="truncate">
                    {activeConversationId
                      ? (conversations.find((c) => c.id === activeConversationId)?.title ??
                        "Conversation")
                      : "History"}
                  </span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 shrink-0 text-ink-secondary transition-transform duration-150 ${
                      historyMenuOpen ? "rotate-180 text-[#4312EE]" : ""
                    }`}
                    aria-hidden="true"
                  />
                </button>

                {historyMenuOpen ? (
                  <div
                    role="listbox"
                    aria-label="Past conversations"
                    className="absolute left-0 top-10 z-40 w-64 rounded-2xl border border-[#E3E7F2] bg-white/95 p-1.5 shadow-[0_14px_36px_rgba(15,23,42,0.12)] backdrop-blur-xl animate-vl-fade-up"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        handleNewConversation();
                        setHistoryMenuOpen(false);
                      }}
                      className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-medium text-[#4312EE] transition-colors hover:bg-[#F3F1FF]"
                    >
                      <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Start fresh conversation</span>
                    </button>

                    {conversations.length > 0 ? (
                      <>
                        <div className="my-1 border-t border-line-subtle/70" />
                        <div className="max-h-56 space-y-0.5 overflow-y-auto">
                          {conversations.map((conv) => {
                            const isCurrentConv = activeConversationId === conv.id;
                            return (
                              <button
                                key={conv.id}
                                type="button"
                                role="option"
                                aria-selected={isCurrentConv}
                                onClick={() => {
                                  setHistoryMenuOpen(false);
                                  void loadConversation(conv.id);
                                }}
                                className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition-colors ${
                                  isCurrentConv
                                    ? "bg-[#F3F1FF] font-semibold text-[#4312EE]"
                                    : "text-ink-primary hover:bg-surface-secondary"
                                }`}
                              >
                                <span className="flex-1 truncate">{conv.title}</span>
                                {isCurrentConv ? (
                                  <Check
                                    className="h-3.5 w-3.5 shrink-0 text-[#4312EE]"
                                    aria-hidden="true"
                                  />
                                ) : null}
                              </button>
                            );
                          })}
                        </div>
                      </>
                    ) : (
                      <p className="px-2.5 py-2 text-[11px] text-ink-secondary">
                        No saved conversations yet.
                      </p>
                    )}
                  </div>
                ) : null}
              </div>
            </div>

            <span className="sr-only" data-testid="qa-scope-indicator">
              {getScopeSummaryLabel()}
            </span>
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

                        {!msg.insufficientEvidence && msg.citations.length > 0
                          ? (() => {
                              const seenSources = new Set<string>();
                              const uniqueCitations = msg.citations.filter((cite) => {
                                const key = `${cite.documentId}:${cite.versionId}:${cite.pageNumber}:${cite.sourceLabel}`;
                                if (seenSources.has(key)) return false;
                                seenSources.add(key);
                                return true;
                              });
                              return (
                                <div data-testid={`message-sources-${msg.id}`} className="pt-1">
                                  <p className="text-[11px] font-semibold text-[#475467]">
                                    Sources
                                  </p>
                                  <div className="mt-1 flex flex-col items-start gap-1">
                                    {uniqueCitations.map((cite) => {
                                      const filename =
                                        cite.originalFilename ??
                                        documents.find((d) => d.id === cite.documentId)
                                          ?.originalFilename ??
                                        cite.documentTitle;
                                      const locationText =
                                        cite.sourceLocation.kind === "page"
                                          ? `Page ${cite.pageNumber}`
                                          : cite.sourceLabel || `Page ${cite.pageNumber}`;
                                      const isActive =
                                        activeCitation !== null &&
                                        ((cite.citationId &&
                                          activeCitation.citationId === cite.citationId) ||
                                          (activeCitation.chunkId === cite.chunkId &&
                                            activeCitation.pageNumber === cite.pageNumber));
                                      return (
                                        <button
                                          key={cite.citationId ?? cite.chunkId}
                                          type="button"
                                          data-testid={`inline-citation-${cite.citationNumber}`}
                                          onClick={() => void handleCitationClick(cite)}
                                          className={`flex max-w-full flex-col gap-0.5 rounded-lg border px-2.5 py-1.5 text-left transition-colors ${
                                            isActive
                                              ? "border-[#5B21F6]/40 bg-[#F3EFFF] text-[#4C1D95]"
                                              : "border-line-subtle bg-white text-[#334155] hover:border-[#5B21F6]/30 hover:bg-[#F8F5FF] hover:text-[#4C1D95]"
                                          }`}
                                        >
                                          <span className="inline-flex max-w-full items-center gap-1.5 text-xs font-medium">
                                            <FileText
                                              className={`h-3.5 w-3.5 shrink-0 ${
                                                isActive ? "text-[#5B21F6]" : "text-[#64748B]"
                                              }`}
                                              aria-hidden="true"
                                            />
                                            <span className="inline-flex h-4 min-w-[16px] shrink-0 items-center justify-center rounded-full bg-[#F3EFFF] px-1 text-[10px] font-bold text-[#5B21F6]">
                                              {cite.citationNumber}
                                            </span>
                                            <span className="truncate">{filename}</span>
                                            <span className="shrink-0 text-[#94A3B8]">·</span>
                                            <span className="shrink-0 whitespace-nowrap">
                                              {locationText}
                                            </span>
                                          </span>
                                          {cite.excerpt ? (
                                            <span className="line-clamp-1 pl-5 text-[11px] font-normal text-[#64748B]">
                                              &ldquo;{cite.excerpt}&rdquo;
                                            </span>
                                          ) : null}
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>
                              );
                            })()
                          : null}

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

          <div className="relative px-4 pb-4 pt-2 sm:px-6">
            {showScrollToBottom ? (
              <div className="pointer-events-none absolute -top-11 left-0 right-0 z-20 flex justify-center">
                <button
                  type="button"
                  onClick={scrollChatToBottom}
                  data-testid="chat-scroll-to-bottom"
                  aria-label="Scroll to latest message"
                  title="Scroll to latest"
                  className="pointer-events-auto inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#E2E6F2] bg-white/95 text-[#4312EE] shadow-[0_8px_24px_rgba(15,23,42,0.12)] backdrop-blur-md transition-all hover:scale-105 hover:border-[#4312EE]/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4312EE]"
                >
                  <ArrowDown className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
                </button>
              </div>
            ) : null}

            <form onSubmit={handleSubmitForm}>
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
          </div>
        </section>
      </div>
    </div>
  );
}
