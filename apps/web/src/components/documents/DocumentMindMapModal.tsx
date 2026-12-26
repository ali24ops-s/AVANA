import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { X, Loader2, AlertCircle, Network, ArrowRight } from "lucide-react";
import { computeEffectiveMindMap } from "@avana/domain";
import type { MindMapDto, MindMapPayload } from "@avana/contracts";
import { createApiClient, getApiBaseUrl } from "../../lib/api/client.js";
import { createGenerationApi } from "../../lib/api/generation.js";
import type { useMindMap } from "../../hooks/useMindMap.js";
import { MindMapCanvas } from "../mindmap/MindMapCanvas.js";

export interface DocumentMindMapModalProps {
  isOpen: boolean;
  onClose: () => void;
  organizationId: string;
  documentId: string;
  courseId?: string | null;
  documentName: string;
}

export function DocumentMindMapModal({
  isOpen,
  onClose,
  organizationId,
  documentId,
  courseId,
  documentName,
}: DocumentMindMapModalProps) {
  const apiClient = useMemo(() => createApiClient({ baseUrl: getApiBaseUrl() }), []);
  const genApi = useMemo(() => createGenerationApi(apiClient), [apiClient]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState("");

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, onClose]);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["document-mind-map", organizationId, documentId],
    queryFn: () => genApi.getDocumentMindMap(organizationId, documentId, courseId),
    enabled: Boolean(isOpen && organizationId && documentId),
    staleTime: 30_000,
  });

  const payload = useMemo<MindMapPayload | null>(() => {
    if (!data?.has_mind_map || !data.mind_map?.aiBase) return null;
    return {
      kind: "mind_map",
      version: 1,
      sourceType: "reference_document",
      sourceId: documentId,
      updatedAt: data.mind_map.updated_at,
      aiBase: data.mind_map.aiBase,
      userModifications: {
        deletedNodeIds: [],
        overrides: {},
        customNodes: {},
        customEdges: [],
        deletedEdgeIds: [],
      },
      userNotes: {},
    };
  }, [data, documentId]);

  const effectiveTree = useMemo(() => {
    if (!payload) return null;
    return computeEffectiveMindMap(payload);
  }, [payload]);

  const mindMapDto = useMemo<MindMapDto | null>(() => {
    if (!data?.mind_map || !payload) return null;
    return {
      id: data.mind_map.id,
      userId: "",
      courseId: data.mind_map.course_id ?? "",
      moduleId: documentId,
      version: 1,
      status: "completed",
      payload,
      costToman: 0,
      createdAt: data.mind_map.created_at,
      updatedAt: data.mind_map.updated_at,
    };
  }, [data, payload, documentId]);

  const readOnlyHook = useMemo(
    () =>
      ({
        mindMapDto,
        mindMap: mindMapDto,
        payload,
        effectiveTree,
        hasMindMap: Boolean(payload && effectiveTree),
        sourceAvailable: true,
        sourceType: "reference_document" as const,
        isLoading,
        isError,
        error: null,
        refetch,
        generateMutation: { mutate: () => {}, mutateAsync: async () => undefined, isPending: false },
        generateMindMap: async () => undefined,
        isPaid: true,
        costToman: 0,
        isGenerating: false,
        isSaving: false,
        saveStatus: "saved" as const,
        isDirty: false,
        retrySave: () => {},
        expandNode: async () => undefined,
        isExpanding: false,
        resetToAiBase: async () => undefined,
        isResetting: false,
        versions: [],
        currentVersion: 1,
        isLoadingVersions: false,
        refetchVersions: async () => undefined,
        restoreVersion: async () => undefined,
        isRestoring: false,
        applyModification: () => {},
        undo: () => {},
        redo: () => {},
        canUndo: false,
        canRedo: false,
        isToolbarOpen: false,
        selectedNodeId,
        setSelectedNodeId,
        searchTerm,
        setSearchTerm,
      }) as unknown as ReturnType<typeof useMindMap>,
    [mindMapDto, payload, effectiveTree, isLoading, isError, refetch, selectedNodeId, searchTerm],
  );

  if (!isOpen) return null;

  const modal = (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 backdrop-blur-xs p-2 sm:p-4 pt-[calc(0.5rem+env(safe-area-inset-top,0px))] pb-[calc(0.5rem+env(safe-area-inset-bottom,0px))] ps-[calc(0.5rem+env(safe-area-inset-left,0px))] pe-[calc(0.5rem+env(safe-area-inset-right,0px))] sm:pt-[calc(1rem+env(safe-area-inset-top,0px))] sm:pb-[calc(1rem+env(safe-area-inset-bottom,0px))] overscroll-contain"
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-label="مشاهده مایندمپ سند"
      data-testid="document-mind-map-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full h-full max-h-[calc(100dvh-1rem-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px))] sm:max-h-[calc(100dvh-2rem-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px))] flex flex-col rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] shadow-xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-2.5 sm:gap-3 px-3.5 sm:px-4 py-2.5 sm:py-3 border-b border-[var(--color-border)] bg-[var(--color-surface)] shrink-0">
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200/80 dark:border-sky-800/40 text-sky-700 dark:text-sky-400 flex items-center justify-center shrink-0">
              <Network className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-[var(--color-text)] truncate">
                {data?.mind_map?.title || "نقشه ذهنی سند"}
              </h2>
              <p className="text-[11px] text-[var(--color-text-muted)] truncate" dir="ltr">
                {documentName}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 min-h-[40px] sm:min-h-0 px-3 py-1.5 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] hover:bg-[var(--color-surface-warm)] text-xs font-bold text-[var(--color-text)] transition-colors shrink-0 whitespace-nowrap"
            data-testid="close-document-mind-map"
          >
            <ArrowRight className="w-3.5 h-3.5 shrink-0" />
            <span>بازگشت به فایل</span>
            <X className="w-3.5 h-3.5 opacity-60 shrink-0" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain relative bg-[var(--color-bg)]">
          {isLoading ? (
            <div className="h-full min-h-[200px] flex flex-col items-center justify-center gap-3 text-[var(--color-text-muted)]">
              <Loader2 className="w-7 h-7 animate-spin text-[#008080]" />
              <span className="text-xs">در حال بارگذاری نقشه ذهنی...</span>
            </div>
          ) : isError ? (
            <div className="h-full min-h-[200px] flex flex-col items-center justify-center gap-3 text-rose-600 p-4 text-center">
              <AlertCircle className="w-7 h-7" />
              <span className="text-xs font-bold">خطا در دریافت نقشه ذهنی سند</span>
              <button
                type="button"
                onClick={() => void refetch()}
                className="min-h-[40px] sm:min-h-0 px-3.5 py-1.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold hover:bg-rose-100"
              >
                تلاش مجدد
              </button>
            </div>
          ) : !payload || !effectiveTree ? (
            <div className="h-full min-h-[200px] flex flex-col items-center justify-center gap-2 text-[var(--color-text-muted)] p-4 text-center">
              <Network className="w-8 h-8 opacity-40" />
              <span className="text-xs">هنوز نقشه ذهنی برای این سند تولید نشده است.</span>
            </div>
          ) : (
            <MindMapCanvas
              mindMapHook={readOnlyHook}
              chapterTitle={data?.mind_map?.title || documentName}
              fillContainer
              readOnly
            />
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== "undefined"
    ? createPortal(modal, document.body)
    : modal;
}
