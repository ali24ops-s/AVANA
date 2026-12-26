import { useState, useEffect, useMemo, useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  FileText,
  Loader2,
  AlertCircle,
  CheckCircle2,
  Sparkles,
  RefreshCw,
  Trash2,
  UploadCloud,
  ChevronLeft,
  Package,
  X,
} from "lucide-react";
import {
  createApiClient,
  generateUUID,
  getApiBaseUrl,
} from "../../../lib/api/client.js";
import { createDocumentsApi } from "../../../lib/api/documents.js";
import { createGenerationApi, type DocumentContentStatusResponse } from "../../../lib/api/generation.js";
import type { OfficialCourse } from "../../../lib/api/admin.js";
import { useAdmin } from "../../../hooks/useAdmin.js";
import { useAuth } from "../../../providers/AuthProvider.js";
import { isContentManagerOrAdmin } from "../../../utils/generationPermissions.js";
import { DocumentUploader } from "../../documents/DocumentUploader.js";
import {
  isAudioDocument,
  formatExtractionErrorMessage,
} from "../../documents/DocumentStatusCard.js";
import { GenerateContentModal } from "../../documents/GenerateContentModal.js";
import { PurgeGeneratedContentModal } from "./PurgeGeneratedContentModal.js";
import {
  AvanaPackExportModal,
  type AvanaPackExportMode,
  type AvanaPackSectionKey,
  type AvanaPackSectionOption,
} from "./AvanaPackExportModal.js";
import type { DocumentResource, DocumentStatus } from "@avana/contracts";
import { formatPersianOf, toPersianDigits } from "@avana/domain";
import { getUserFriendlyErrorMessage } from "../../../lib/api/error-mapper.js";
import { downloadBlob, sanitizeFilename } from "../../mindmap/export/mindMapExportUtils.js";

export interface SourceProductionPanelProps {
  course: OfficialCourse;
  organizationId: string;
  onGenerationComplete?: () => void;
  onNavigateToReview?: () => void;
}

const TRANSIENT_STATUSES: ReadonlySet<DocumentStatus> = new Set<DocumentStatus>([
  "uploaded",
  "pending_validation",
  "validating",
  "pending_extraction",
  "extracting",
  "pending_chunking",
  "chunking",
  "pending_generation",
  "generating",
]);

function formatGenerationErrorMessage(errorMessage?: string | null): string {
  if (!errorMessage) {
    return "خطای ناشناخته در پردازش جاب. لطفاً دوباره تلاش کنید.";
  }
  return getUserFriendlyErrorMessage(errorMessage, { scope: "generation" });
}

export function SourceProductionPanel({
  course,
  organizationId,
  onGenerationComplete,
  onNavigateToReview,
}: SourceProductionPanelProps) {
  const effectiveOrgId =
    (organizationId && organizationId.trim().length > 0
      ? organizationId.trim()
      : course.organizationId) || "b4a0b464-16db-4087-92b7-163a1e6f6776";

  const adminApi = useAdmin();

  const [localDocs, setLocalDocs] = useState<DocumentResource[]>([]);

  // Clear local docs when switching course
  useEffect(() => {
    setLocalDocs([]);
  }, [course.id]);

  const [selectedDocForGeneration, setSelectedDocForGeneration] = useState<{
    doc: DocumentResource;
    contentStatus?: DocumentContentStatusResponse;
  } | null>(null);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [deleteConfirmDocId, setDeleteConfirmDocId] = useState<string | null>(
    null,
  );

  const queryClient = useQueryClient();
  const apiClient = createApiClient({ baseUrl: getApiBaseUrl() });
  const docsApi = createDocumentsApi(apiClient);

  // List documents exclusively for this course
  const docsQuery = useQuery({
    queryKey: ["course-documents", effectiveOrgId, course.id],
    queryFn: async () => {
      const courseRes = await docsApi.listDocuments(effectiveOrgId, {
        courseId: course.id,
        limit: 100,
      });
      return courseRes.items;
    },
    refetchInterval: (query) => {
      const docs = query.state.data ?? [];
      const hasTransient = docs.some((d) => TRANSIENT_STATUSES.has(d.status));
      return hasTransient ? 3000 : false;
    },
  });

  const serverDocs = docsQuery.data ?? [];
  const documents = useMemo(() => {
    const allDocsMap = new Map<string, DocumentResource>();
    for (const doc of localDocs) {
      if (!doc.course_id || doc.course_id === course.id) {
        allDocsMap.set(doc.id, doc);
      }
    }
    for (const doc of serverDocs) {
      if (!doc.course_id || doc.course_id === course.id) {
        allDocsMap.set(doc.id, doc);
      }
    }
    return Array.from(allDocsMap.values());
  }, [localDocs, serverDocs, course.id]);

  // Extract retry mutation
  const extractMutation = useMutation({
    mutationFn: (documentId: string) =>
      docsApi.triggerExtraction(effectiveOrgId, documentId),
    onSuccess: () => {
      setExtractError(null);
      void queryClient.invalidateQueries({
        queryKey: ["course-documents", effectiveOrgId, course.id],
      });
      void queryClient.invalidateQueries({
        queryKey: ["document-content-status"],
      });
    },
    onError: (err: Error) => {
      setExtractError(err.message || "خطا در استخراج مجدد متن سند");
    },
  });

  // Delete document mutation
  const deleteMutation = useMutation({
    mutationFn: (documentId: string) =>
      docsApi.deleteDocument(effectiveOrgId, documentId),
    onSuccess: (_, documentId) => {
      setDeleteConfirmDocId(null);
      setLocalDocs((prev) => prev.filter((d) => d.id !== documentId));
      void queryClient.invalidateQueries({
        queryKey: ["course-documents", effectiveOrgId, course.id],
      });
      void queryClient.invalidateQueries({
        queryKey: ["official-review-workspace", course.id],
      });
      void queryClient.invalidateQueries({
        queryKey: ["document-content-status"],
      });
    },
  });

  const { user, memberships } = useAuth();
  const canPurge = isContentManagerOrAdmin(user, memberships);

  const [purgeConfirmDoc, setPurgeConfirmDoc] = useState<DocumentResource | null>(null);
  const [purgeError, setPurgeError] = useState<string | null>(null);
  const [purgeSuccessMessage, setPurgeSuccessMessage] = useState<string | null>(null);

  // Purge generated content mutation
  const purgeMutation = useMutation({
    mutationFn: async (documentId: string) => {
      setPurgeError(null);
      return await adminApi.officialContentStudio.purgeGeneratedContent(
        course.id,
        documentId,
      );
    },
    onSuccess: (_, _documentId) => {
      const docName = purgeConfirmDoc?.original_name || "انتخاب‌شده";
      setPurgeConfirmDoc(null);
      setPurgeError(null);
      setPurgeSuccessMessage(
        `تمام محتوای تولیدشده از فایل «${docName}» با موفقیت حذف شد. فایل منبع حفظ گردید.`,
      );
      void queryClient.invalidateQueries({
        queryKey: ["course-documents", effectiveOrgId, course.id],
      });
      void queryClient.invalidateQueries({
        queryKey: ["official-review-workspace", course.id],
      });
      void queryClient.invalidateQueries({
        queryKey: ["document-content-status"],
      });
      void queryClient.invalidateQueries({
        queryKey: ["course-hierarchy", course.id],
      });
      void queryClient.invalidateQueries({
        queryKey: ["official-courses"],
      });
    },
    onError: (err: Error) => {
      setPurgeError(err.message || "خطا در حذف محتوای تولیدشده");
    },
  });

  // Generation mutation calling existing official generation endpoint
  const generateMutation = useMutation({
    mutationFn: async ({
      documentId,
      options,
    }: {
      documentId: string;
      options: {
        lesson: boolean;
        flashcards: boolean;
        exam: boolean;
        review_summary: boolean;
        force?: boolean;
        questionPatternId?: string | null;
        questionPatternVersion?: number | null;
        questionPatternIds?: string[] | null;
      };
    }) => {
      setGenerateError(null);
      return adminApi.officialContentStudio.triggerOfficialGeneration(course.id, {
        documentId,
        lesson: options.lesson,
        flashcards: options.flashcards,
        exam: options.exam,
        review_summary: options.review_summary,
        force: options.force,
        questionPatternId: options.questionPatternId,
        questionPatternVersion: options.questionPatternVersion,
        questionPatternIds: options.questionPatternIds,
      });
    },
    onSuccess: () => {
      setSelectedDocForGeneration(null);
      setGenerateError(null);
      void queryClient.invalidateQueries({
        queryKey: ["official-courses"],
      });
      void queryClient.invalidateQueries({
        queryKey: ["official-review-workspace", course.id],
      });
      void queryClient.invalidateQueries({
        queryKey: ["course-documents", effectiveOrgId, course.id],
      });
      void queryClient.invalidateQueries({
        queryKey: ["course-hierarchy", course.id],
      });
      void queryClient.invalidateQueries({
        queryKey: ["active-generations"],
      });
      void queryClient.invalidateQueries({
        queryKey: ["document-content-status"],
      });
      if (onGenerationComplete) onGenerationComplete();
    },
    onError: async (err: Error & { status?: number }) => {
      const isConflict =
        err.status === 409 ||
        Boolean(err.message && err.message.includes("در حال حاضر توسط پردازش فعال دیگری در حال اجراست"));
      const isDefinitiveClientError =
        err.status === 400 ||
        err.status === 401 ||
        err.status === 403 ||
        err.status === 404;

      if (isDefinitiveClientError && !isConflict) {
        setGenerateError(formatGenerationErrorMessage(err.message));
        return;
      }

      // Check authoritative status from course documents & course status before declaring failure
      try {
        const courseDocs = await docsApi.listDocuments(effectiveOrgId, {
          courseId: course.id,
          limit: 100,
        }).catch(() => null);

        const targetDoc = courseDocs?.items?.find(
          (d) => d.id === selectedDocForGeneration?.doc?.id,
        );

        const isDocOrCourseGenerating =
          course.status === "generating" ||
          targetDoc?.status === "generating" ||
          targetDoc?.status === "pending_generation";

        if (isDocOrCourseGenerating) {
          // Pipeline is confirmed active on server!
          setGenerateError(null);
          setSelectedDocForGeneration(null);
          void queryClient.invalidateQueries({
            queryKey: ["course-documents", organizationId, course.id],
          });
          void queryClient.invalidateQueries({
            queryKey: ["official-courses"],
          });
          void queryClient.invalidateQueries({
            queryKey: ["official-review-workspace", course.id],
          });
          void queryClient.invalidateQueries({
            queryKey: ["active-generations"],
          });
          if (onGenerationComplete) onGenerationComplete();
          return;
        }

        if (isConflict) {
          setGenerateError(err.message || "تولید محتوا برای این دوره هم‌اکنون توسط پردازش فعال دیگری در حال اجراست.");
          return;
        }
      } catch {
        // Fallback to error
      }

      setGenerateError(formatGenerationErrorMessage(err.message));
    },
  });

  const handleConfirmGenerate = (selected: {
    lesson: boolean;
    flashcards: boolean;
    exam: boolean;
    review_summary: boolean;
    questionPatternId?: string | null;
    questionPatternVersion?: number | null;
    questionPatternIds?: string[] | null;
  }) => {
    if (!selectedDocForGeneration) return;
    generateMutation.mutate({
      documentId: selectedDocForGeneration.doc.id,
      options: {
        lesson: selected.lesson,
        flashcards: selected.flashcards,
        exam: selected.exam,
        review_summary: selected.review_summary,
        force: false,
        questionPatternId: selected.questionPatternId,
        questionPatternVersion: selected.questionPatternVersion,
        questionPatternIds: selected.questionPatternIds,
      },
    });
  };

  return (
    <div className="space-y-6">
      {/* Source Document Uploader */}
      <div className="bg-[var(--color-surface)] rounded-2xl border border-[var(--color-border)] p-5 sm:p-6 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-[var(--color-text)] flex items-center gap-2">
              <UploadCloud className="w-5 h-5 text-[var(--color-primary-default)]" />
              <span>بارگذاری منابع درسی (Source Ingestion)</span>
            </h3>
            <p className="text-xs text-[var(--color-text-muted)] mt-1">
              جزوات، رفرنس‌ها و کتب درسی (PDF/DOCX) را برای استخراج و تولید هوشمند محتوا بارگذاری کنید.
            </p>
          </div>
          <span className="text-xs font-semibold text-[var(--color-text-muted)] bg-[var(--color-surface-warm)] px-3 py-1 rounded-full border border-[var(--color-border)] w-fit">
            سازمان رسمی: {effectiveOrgId.slice(0, 8)}...
          </span>
        </div>

        <DocumentUploader
          organizationId={effectiveOrgId}
          courseId={course.id}
          onUploaded={(newDoc) => {
            setLocalDocs((prev) => [newDoc, ...prev.filter((d) => d.id !== newDoc.id)]);
            void docsQuery.refetch();
          }}
        />
      </div>

      {/* Uploaded Documents List */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm sm:text-base font-bold text-[var(--color-text)] flex items-center gap-2">
            <FileText className="w-4 h-4 text-[var(--color-primary-default)]" />
            <span>اسناد و متون استخراج‌شده</span>
          </h3>
          <div className="flex items-center gap-2">
            {onNavigateToReview && (
              <button
                type="button"
                onClick={onNavigateToReview}
                className="text-xs text-[var(--color-primary-default)] hover:text-[var(--color-primary-hover)] font-bold px-3 py-1 bg-[var(--color-primary-default)]/10 border border-[var(--color-primary-default)]/20 rounded-xl transition-colors"
              >
                مشاهده پیش‌نویس‌ها ←
              </button>
            )}
            <span className="text-xs font-semibold text-[var(--color-text-muted)] bg-[var(--color-surface-warm)] px-3 py-1 rounded-full border border-[var(--color-border)]">
              {toPersianDigits(documents.length)} سند
            </span>
          </div>
        </div>

        {/* Purge Success Banner */}
        {purgeSuccessMessage && (
          <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-800 dark:text-emerald-200 text-xs flex items-center justify-between gap-3 animate-in fade-in">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span className="font-medium">{purgeSuccessMessage}</span>
            </div>
            <button
              type="button"
              onClick={() => setPurgeSuccessMessage(null)}
              className="p-1 text-emerald-700 hover:text-emerald-900 dark:text-emerald-300 rounded-lg transition-colors"
              aria-label="بستن پیام"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Global Error Banner */}
        {generateError && (
          <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-3">
            <AlertCircle className="w-5 h-5 shrink-0 text-rose-600 dark:text-rose-400" />
            <div className="space-y-0.5">
              <div className="font-bold">خطا در تولید هوشمند:</div>
              <div>{generateError}</div>
            </div>
          </div>
        )}

        {extractError && (
          <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-3">
            <AlertCircle className="w-5 h-5 shrink-0 text-rose-600 dark:text-rose-400" />
            <span>{extractError}</span>
          </div>
        )}

        {/* Loading state */}
        {docsQuery.isLoading && documents.length === 0 && (
          <div className="py-12 flex flex-col items-center justify-center gap-3 text-[var(--color-text-muted)] bg-[var(--color-surface)] rounded-2xl border border-[var(--color-border)]">
            <Loader2 className="w-6 h-6 animate-spin text-[var(--color-primary-default)]" />
            <p className="text-xs">در حال بارگذاری اسناد دوره...</p>
          </div>
        )}

        {/* Empty state */}
        {documents.length === 0 && !docsQuery.isLoading && (
          <div className="bg-[var(--color-surface)] rounded-2xl border border-[var(--color-border)] p-10 text-center space-y-3">
            <UploadCloud className="w-10 h-10 text-[var(--color-text-muted)] opacity-60 mx-auto" />
            <h4 className="text-sm font-bold text-[var(--color-text)]">
              هنوز سندی برای این دوره بارگذاری نشده است
            </h4>
            <p className="text-xs text-[var(--color-text-muted)] max-w-md mx-auto">
              برای آغاز فرآیند تولید هوشمند دوره رسمی، فایل PDF رفرنس درسی را از کادر بالا بارگذاری نمایید.
            </p>
          </div>
        )}

        {/* Document Cards */}
        <div className="grid gap-3 sm:gap-4">
          {documents.map((doc) => (
            <SourceDocumentCard
              key={doc.id}
              doc={doc}
              organizationId={effectiveOrgId}
              courseId={course.id}
              isGenerating={generateMutation.isPending && selectedDocForGeneration?.doc.id === doc.id}
              isCourseGenerating={course.status === "generating"}
              onSelectGenerate={(selectedDoc, status) => {
                setSelectedDocForGeneration({ doc: selectedDoc, contentStatus: status });
              }}
              onNavigateToReview={onNavigateToReview}
              isDeleteConfirmOpen={deleteConfirmDocId === doc.id}
              onOpenDeleteConfirm={() => setDeleteConfirmDocId(doc.id)}
              onCloseDeleteConfirm={() => setDeleteConfirmDocId(null)}
              onConfirmDelete={() => deleteMutation.mutate(doc.id)}
              isDeleting={deleteMutation.isPending}
              onOpenPurgeConfirm={(targetDoc) => {
                setPurgeError(null);
                setPurgeConfirmDoc(targetDoc);
              }}
              isPurging={purgeMutation.isPending && purgeConfirmDoc?.id === doc.id}
              canPurge={canPurge}
              onRetryExtract={() => extractMutation.mutate(doc.id)}
              isExtractingRetry={extractMutation.isPending}
            />
          ))}
        </div>
      </div>

      {/* Generation Modal */}
      {selectedDocForGeneration && (
        <GenerateContentModal
          isOpen={Boolean(selectedDocForGeneration)}
          onClose={() => setSelectedDocForGeneration(null)}
          documentName={selectedDocForGeneration.doc.original_name}
          documentId={selectedDocForGeneration.doc.id}
          organizationId={effectiveOrgId}
          courseId={course.id}
          contentStatus={selectedDocForGeneration.contentStatus}
          isGenerating={generateMutation.isPending}
          hideCostEstimate={true}
          onConfirmGenerate={handleConfirmGenerate}
        />
      )}

      {/* Purge Generated Content Confirmation Modal */}
      {purgeConfirmDoc && (
        <PurgeGeneratedContentModal
          isOpen={Boolean(purgeConfirmDoc)}
          onClose={() => {
            if (!purgeMutation.isPending) {
              setPurgeConfirmDoc(null);
              setPurgeError(null);
            }
          }}
          documentName={purgeConfirmDoc.original_name}
          onConfirm={() => purgeMutation.mutate(purgeConfirmDoc.id)}
          isPurging={purgeMutation.isPending}
          error={purgeError}
        />
      )}
    </div>
  );
}

function SourceDocumentCard({
  doc,
  organizationId,
  courseId,
  isGenerating,
  isCourseGenerating,
  onSelectGenerate,
  onNavigateToReview,
  isDeleteConfirmOpen,
  onOpenDeleteConfirm,
  onCloseDeleteConfirm,
  onConfirmDelete,
  isDeleting,
  onOpenPurgeConfirm,
  isPurging,
  canPurge,
  onRetryExtract,
  isExtractingRetry,
}: {
  doc: DocumentResource;
  organizationId: string;
  courseId: string;
  isGenerating: boolean;
  isCourseGenerating: boolean;
  onSelectGenerate: (doc: DocumentResource, contentStatus?: DocumentContentStatusResponse) => void;
  onNavigateToReview?: () => void;
  isDeleteConfirmOpen: boolean;
  onOpenDeleteConfirm: () => void;
  onCloseDeleteConfirm: () => void;
  onConfirmDelete: () => void;
  isDeleting: boolean;
  onOpenPurgeConfirm: (doc: DocumentResource) => void;
  isPurging: boolean;
  canPurge: boolean;
  onRetryExtract: () => void;
  isExtractingRetry: boolean;
}) {
  const apiClient = createApiClient({ baseUrl: getApiBaseUrl() });
  const genApi = createGenerationApi(apiClient);

  const contentStatusQuery = useQuery({
    queryKey: ["document-content-status", organizationId, doc.id, courseId],
    queryFn: () => genApi.getDocumentContentStatus(organizationId, doc.id, courseId),
    enabled: Boolean(organizationId && doc.id),
  });

  const contentStatus = contentStatusQuery.data;
  const isAllGenerated = Boolean(contentStatus?.all_generated);
  const hasReviewableContent = Boolean(
    contentStatus?.lesson?.generated ||
      contentStatus?.flashcards?.generated ||
      contentStatus?.exam?.generated ||
      contentStatus?.review_summary?.generated ||
      (contentStatus?.progress && contentStatus.progress.completed > 0) ||
      doc.status === "review_pending" ||
      doc.status === "ready",
  );
  const hasAnyGenerated = Boolean(
    contentStatus?.lesson?.generated ||
      contentStatus?.flashcards?.generated ||
      contentStatus?.exam?.generated ||
      contentStatus?.review_summary?.generated ||
      (contentStatus?.progress && contentStatus.progress.completed > 0) ||
      doc.status === "review_pending" ||
      doc.status === "ready",
  );

  const completedCount = [
    contentStatus?.lesson?.generated,
    contentStatus?.flashcards?.generated,
    contentStatus?.exam?.generated,
    contentStatus?.review_summary?.generated,
  ].filter(Boolean).length;

  const isWaiting =
    doc.status === "uploaded" ||
    doc.status === "pending_validation" ||
    doc.status === "pending_extraction" ||
    doc.status === "pending_chunking" ||
    doc.status === "pending_generation";
  const isExtracting =
    doc.status === "extracting" ||
    doc.status === "chunking" ||
    doc.status === "validating";
  const isExtracted =
    doc.status === "extracted" ||
    doc.status === "review_pending" ||
    doc.status === "ready";
  const isFailed = doc.status === "failed";
  const isAudio = isAudioDocument(doc);

  const isBusyGenerating = isGenerating || isCourseGenerating;

  const packSectionOptions = useMemo<AvanaPackSectionOption[]>(
    () => [
      {
        key: "lesson",
        label: "درسنامه",
        description: "متن کامل درسنامه و مفاهیم کلیدی فصل",
        ready: Boolean(contentStatus?.lesson?.generated),
      },
      {
        key: "flashcard",
        label: "فلش‌کارت",
        description: "کارت‌های مرور سریع برای تثبیت نکات مهم",
        ready: Boolean(contentStatus?.flashcards?.generated),
      },
      {
        key: "quiz",
        label: "آزمون",
        description: "سؤالات ارزیابی و سنجش یادگیری",
        ready: Boolean(contentStatus?.exam?.generated),
      },
      {
        key: "review_summary",
        label: "خلاصه مرور",
        description: "جمع‌بندی فشرده برای مرور پیش از آزمون",
        ready: Boolean(contentStatus?.review_summary?.generated),
      },
      {
        key: "mind_map",
        label: "نقشه ذهنی",
        description: "ساختار درختی و ارتباط مفهومی مباحث",
        ready: Boolean(contentStatus?.mind_map?.generated),
      },
    ],
    [contentStatus],
  );
  const readyPackKeys = useMemo(
    () => packSectionOptions.filter((o) => o.ready).map((o) => o.key),
    [packSectionOptions],
  );
  const readyPackKeysSignature = readyPackKeys.join(",");
  const hasAnyReadyOutput = readyPackKeys.length > 0;

  const [isPackModalOpen, setIsPackModalOpen] = useState(false);
  const [selectedPackTypes, setSelectedPackTypes] = useState<AvanaPackSectionKey[]>([]);
  const [packExportMode, setPackExportMode] = useState<AvanaPackExportMode>("standard");
  const [packClaimMode, setPackClaimMode] = useState<"assigned" | "first_claim">("first_claim");
  const [packOwnerUserId, setPackOwnerUserId] = useState("");
  const [packPassword, setPackPassword] = useState("");
  const [packConfirmPassword, setPackConfirmPassword] = useState("");
  const [isExportingPack, setIsExportingPack] = useState(false);
  const isExportingPackRef = useRef(false);
  const protectedIdempotencyKeyRef = useRef<string | null>(null);
  const [packExportError, setPackExportError] = useState<string | null>(null);

  useEffect(() => {
    setSelectedPackTypes(readyPackKeys);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readyPackKeysSignature]);

  const togglePackType = (key: AvanaPackSectionKey) => {
    const option = packSectionOptions.find((o) => o.key === key);
    if (!option?.ready) return;
    protectedIdempotencyKeyRef.current = null;
    setSelectedPackTypes((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  };

  const selectAllReadyPackTypes = () => {
    protectedIdempotencyKeyRef.current = null;
    setSelectedPackTypes(readyPackKeys);
  };

  const resetPackModalSensitiveState = () => {
    setPackPassword("");
    setPackConfirmPassword("");
    setPackOwnerUserId("");
    setPackClaimMode("first_claim");
    setPackExportError(null);
    protectedIdempotencyKeyRef.current = null;
  };

  const handleExportAvanaPack = async () => {
    if (
      isExportingPackRef.current ||
      isExportingPack ||
      !hasAnyReadyOutput ||
      selectedPackTypes.length === 0
    ) {
      return;
    }
    if (packExportMode === "protected" && packClaimMode === "first_claim") {
      if (packPassword.length < 8) {
        setPackExportError("رمز عبور بسته محافظت‌شده باید حداقل ۸ کاراکتر باشد.");
        return;
      }
      if (packPassword !== packConfirmPassword) {
        setPackExportError("رمز عبور و تکرار آن یکسان نیستند.");
        return;
      }
    }

    isExportingPackRef.current = true;
    setPackExportError(null);
    setIsExportingPack(true);
    try {
      const baseName = doc.original_name.replace(/\.[^.]+$/, "");
      if (packExportMode === "protected") {
        if (!protectedIdempotencyKeyRef.current) {
          protectedIdempotencyKeyRef.current = generateUUID();
        }
        const result = await genApi.exportProtectedAvanaPack(
          organizationId,
          doc.id,
          {
            courseId,
            types: selectedPackTypes,
            ...(packClaimMode === "first_claim" ? { password: packPassword } : {}),
            claimMode: packClaimMode,
            ...(packClaimMode === "assigned" && packOwnerUserId.trim()
              ? { ownerUserId: packOwnerUserId.trim() }
              : {}),
            idempotencyKey: protectedIdempotencyKeyRef.current,
          },
        );
        const fallbackName = sanitizeFilename(
          `${baseName}-protected`,
          "avana-pack-protected.html",
          "avana-pack-protected",
        );
        downloadBlob(result.blob, result.filename || fallbackName);
        resetPackModalSensitiveState();
        setIsPackModalOpen(false);
      } else {
        const result = await genApi.exportAvanaPack(
          organizationId,
          doc.id,
          courseId,
          selectedPackTypes,
        );
        const fallbackName = sanitizeFilename(
          baseName,
          "avana-pack.html",
          "avana-pack",
        );
        downloadBlob(result.blob, result.filename || fallbackName);
        setIsPackModalOpen(false);
      }
    } catch (err: unknown) {
      setPackExportError(
        getUserFriendlyErrorMessage(err, "خطا در آماده‌سازی بسته آموزشی آوانا رخ داد."),
      );
    } finally {
      isExportingPackRef.current = false;
      setIsExportingPack(false);
    }
  };

  return (
    <div className="bg-[var(--color-surface)] rounded-2xl border border-[var(--color-border)] p-4 sm:p-5 space-y-4 hover:border-[var(--color-border-hover,var(--color-border))] transition-all shadow-sm">
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-[var(--color-primary-default)]/10 border border-[var(--color-primary-default)]/20 text-[var(--color-primary-default)] flex items-center justify-center shrink-0">
            <FileText className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h4
              className="font-bold text-sm text-[var(--color-text)] truncate"
              dir="ltr"
            >
              {doc.original_name}
            </h4>
            <p className="text-xs text-[var(--color-text-muted)] mt-0.5">
              {toPersianDigits((doc.size_bytes / (1024 * 1024)).toFixed(2))} مگابایت • تاریخ بارگذاری:{" "}
              {new Date(doc.created_at).toLocaleDateString("fa-IR")}
            </p>
          </div>
        </div>

        {/* Status badge & top-level actions */}
        <div className="flex items-center gap-2 shrink-0">
          {isWaiting && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-[var(--color-surface-warm)] text-[var(--color-text-muted)] border border-[var(--color-border)]">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--color-text-muted)]" />
              <span>در انتظار پردازش</span>
            </span>
          )}
          {isExtracting && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-600 dark:text-amber-400" />
              <span>{isAudio ? "در حال تبدیل صوت به متن" : "در حال آماده‌سازی منبع"}</span>
            </span>
          )}
          {isFailed && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/20">
              <AlertCircle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
              <span>خطا در استخراج</span>
            </span>
          )}
          {!isWaiting && !isExtracting && !isFailed && isAllGenerated && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-teal-500/10 text-teal-700 dark:text-teal-300 border border-teal-500/20">
              <Sparkles className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
              <span>محتوا کامل تولید شده (در انتظار بازبینی)</span>
            </span>
          )}
          {!isWaiting && !isExtracting && !isFailed && !isAllGenerated && hasAnyGenerated && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20">
              <Sparkles className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              <span>تولید بخشی از محتوا ({formatPersianOf(completedCount, 4)})</span>
            </span>
          )}
          {!isWaiting && !isExtracting && !isFailed && !hasAnyGenerated && isExtracted && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>آماده برای کارگاه تولید</span>
            </span>
          )}

          <button
            type="button"
            onClick={onOpenDeleteConfirm}
            disabled={isDeleting}
            className="p-1.5 text-[var(--color-text-muted)] hover:text-rose-600 hover:bg-rose-500/10 rounded-xl transition-colors"
            title="حذف فایل منبع (حذف کل سند از سیستم)"
            aria-label="حذف فایل منبع"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Delete Source Document Confirmation Box */}
      {isDeleteConfirmOpen && (
        <div className="p-3.5 bg-rose-500/10 border border-rose-500/20 rounded-xl space-y-3">
          <p className="text-xs text-rose-700 dark:text-rose-300 font-bold">
            آیا از حذف کامل این فایل منبع از دوره اطمینان دارید؟ با حذف فایل، متن استخراج‌شده و تمام فایل اصلی از سیستم حذف خواهند شد.
          </p>
          <div className="flex items-center gap-2 justify-end">
            <button
              type="button"
              onClick={onCloseDeleteConfirm}
              className="px-3 py-1.5 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] text-xs font-bold text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
            >
              انصراف
            </button>
            <button
              type="button"
              onClick={onConfirmDelete}
              disabled={isDeleting}
              className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1.5"
            >
              {isDeleting && (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              )}
              <span>حذف فایل منبع</span>
            </button>
          </div>
        </div>
      )}

      {/* Failed extraction error reason */}
      {isFailed && (
        <div className="flex items-center gap-2 p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-700 dark:text-rose-300 text-xs">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{formatExtractionErrorMessage(doc.error_code, isAudio)}</span>
        </div>
      )}

      {/* Action Row */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-3 border-t border-[var(--color-border)]">
        <div className="text-xs text-[var(--color-text-muted)]">
          {doc.quality_score !== undefined && (
            <span className="flex items-center gap-1.5">
              <span>کیفیت استخراج:</span>
              <span
                className={`font-bold ${
                  doc.quality_level === "excellent"
                    ? "text-emerald-600 dark:text-emerald-400"
                    : doc.quality_level === "medium"
                    ? "text-amber-600 dark:text-amber-400"
                    : "text-rose-600 dark:text-rose-400"
                }`}
              >
                {toPersianDigits(doc.quality_score)}٪
              </span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          {isWaiting && (
            doc.status === "pending_extraction" ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--color-text-muted)]">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>در انتظار پردازش در صف...</span>
              </span>
            ) : (
              <button
                type="button"
                onClick={onRetryExtract}
                disabled={isExtractingRetry}
                className="px-4 py-2 bg-teal-500/10 hover:bg-teal-500/20 text-[var(--color-primary-default)] border border-[var(--color-primary-default)]/20 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${
                    isExtractingRetry ? "animate-spin" : ""
                  }`}
                />
                <span>{isAudio ? "شروع تبدیل صوت به متن" : "شروع استخراج متن"}</span>
              </button>
            )
          )}

          {isExtracting && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-300">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>
                {isAudio
                  ? "در حال تبدیل صوت به متن در پس‌زمینه..."
                  : "در حال استخراج و آماده‌سازی محتوا..."}
              </span>
            </span>
          )}

          {isFailed && (
            <button
              type="button"
              onClick={onRetryExtract}
              disabled={isExtractingRetry}
              className="px-4 py-2 bg-rose-500/10 hover:bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-500/20 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${
                  isExtractingRetry ? "animate-spin" : ""
                }`}
              />
              <span>تلاش مجدد استخراج</span>
            </button>
          )}

          {!isAllGenerated && isExtracted && (
            <button
              type="button"
              onClick={() => onSelectGenerate(doc, contentStatus)}
              disabled={Boolean(isBusyGenerating)}
              className="px-4 sm:px-5 py-2.5 rounded-xl bg-[var(--color-primary-default)] hover:bg-[var(--color-primary-hover)] active:bg-[var(--color-primary-active)] disabled:opacity-50 text-white text-xs font-bold flex items-center gap-2 shadow-sm transition-all"
            >
              {isBusyGenerating ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>پایپ‌لاین تولید در حال اجراست...</span>
                </>
              ) : hasAnyGenerated ? (
                <>
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>ادامه تولید هوشمند محتوا ({toPersianDigits(completedCount)} از ۴)</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>تولید هوشمند محتوای آموزشی (AI Generation)</span>
                </>
              )}
            </button>
          )}

          {/* 1. Review Action */}
          {hasReviewableContent && onNavigateToReview && (
            <button
              type="button"
              onClick={onNavigateToReview}
              className={`px-3.5 sm:px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all shadow-sm ${
                isAllGenerated
                  ? "bg-[var(--color-primary-default)] hover:bg-[var(--color-primary-hover)] text-white"
                  : "bg-[var(--color-surface-warm)] hover:bg-[var(--color-border)] text-[var(--color-text)] border border-[var(--color-border)]"
              }`}
            >
              <span>مشاهده در بازبینی</span>
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
          )}

          {/* 2. AVANA Pack Action (fixed spot in action row) */}
          <button
            type="button"
            onClick={() => {
              setPackExportError(null);
              setIsPackModalOpen(true);
            }}
            disabled={isDeleting || isPurging}
            data-testid="avana-pack-export-button"
            title="ساخت بسته آموزشی AVANA Pack"
            className="px-3.5 sm:px-4 py-2.5 rounded-xl border border-[var(--color-primary-default)]/35 bg-[var(--color-primary-default)]/8 hover:bg-[var(--color-primary-default)]/15 active:bg-[var(--color-primary-default)]/20 text-[var(--color-primary-default)] text-xs font-bold flex items-center gap-1.5 transition-colors disabled:opacity-40 disabled:cursor-not-allowed shadow-sm"
          >
            <Package className="w-3.5 h-3.5 shrink-0" />
            <span>AVANA Pack</span>
          </button>

          {/* 3. Delete Generated Content Action Button */}
          {hasAnyGenerated && canPurge && (
            <div className="relative group">
              <button
                type="button"
                onClick={() => onOpenPurgeConfirm(doc)}
                disabled={Boolean(isBusyGenerating || isPurging)}
                className="px-3 sm:px-4 py-2.5 rounded-xl border border-rose-500/25 bg-rose-500/10 hover:bg-rose-500/20 active:bg-rose-500/25 text-rose-700 dark:text-rose-300 text-xs font-bold flex items-center gap-1.5 transition-colors disabled:opacity-40 disabled:cursor-not-allowed shadow-sm"
                title={
                  isBusyGenerating
                    ? "تا پایان تولید محتوا امکان حذف وجود ندارد."
                    : "حذف محتوای تولیدشده از این فایل"
                }
                aria-label="حذف محتوا"
              >
                {isPurging ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>حذف محتوا</span>
              </button>
              {isBusyGenerating && (
                <div className="absolute bottom-full right-0 mb-1.5 hidden group-hover:block z-10 whitespace-nowrap bg-neutral-900 text-white text-[10px] px-2.5 py-1 rounded-md shadow-lg pointer-events-none">
                  تا پایان تولید محتوا امکان حذف وجود ندارد.
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <AvanaPackExportModal
        isOpen={isPackModalOpen}
        onClose={() => {
          if (!isExportingPack) {
            resetPackModalSensitiveState();
            setIsPackModalOpen(false);
          }
        }}
        documentName={doc.original_name}
        options={packSectionOptions}
        selectedTypes={selectedPackTypes}
        onToggleType={togglePackType}
        onSelectAllReady={selectAllReadyPackTypes}
        onConfirmExport={() => void handleExportAvanaPack()}
        isLoadingStatus={contentStatusQuery.isLoading}
        isStatusError={contentStatusQuery.isError}
        statusErrorMessage={
          contentStatusQuery.isError
            ? getUserFriendlyErrorMessage(
                contentStatusQuery.error,
                "خطا در دریافت وضعیت محتوای آماده. لطفاً دوباره تلاش کنید.",
              )
            : null
        }
        onRetryStatus={() => void contentStatusQuery.refetch()}
        isExporting={isExportingPack}
        exportError={packExportError}
        exportMode={packExportMode}
        onChangeExportMode={(mode) => {
          setPackExportMode(mode);
          resetPackModalSensitiveState();
        }}
        password={packPassword}
        onChangePassword={(val) => {
          protectedIdempotencyKeyRef.current = null;
          setPackPassword(val);
        }}
        confirmPassword={packConfirmPassword}
        onChangeConfirmPassword={(val) => {
          protectedIdempotencyKeyRef.current = null;
          setPackConfirmPassword(val);
        }}
        claimMode={packClaimMode}
        onChangeClaimMode={(mode) => {
          protectedIdempotencyKeyRef.current = null;
          setPackClaimMode(mode);
        }}
        ownerUserId={packOwnerUserId}
        onChangeOwnerUserId={(val) => {
          protectedIdempotencyKeyRef.current = null;
          setPackOwnerUserId(val);
        }}
      />
    </div>
  );
}
