import { useState, useEffect, useMemo, useContext } from "react";
import { createPortal } from "react-dom";
import { useQuery, QueryClientContext, QueryClient } from "@tanstack/react-query";
import {
  X,
  BookOpen,
  Layers,
  HelpCircle,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Info,
  Zap,
  Clock,
  Coins,
  RefreshCw,
  Wallet,
  Network,
} from "lucide-react";

const fallbackQueryClient = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});
import { useAuth } from "../../providers/AuthProvider.js";
import { canUserGenerateContent } from "../../utils/generationPermissions.js";
import { isUserAdmin } from "../../utils/adminPermissions.js";
import { createApiClient, getApiBaseUrl } from "../../lib/api/client.js";
import {
  createGenerationApi,
  type DocumentContentStatus,
  type DocumentContentStatusResponse,
  type GenerationCostEstimateResponse,
} from "../../lib/api/generation.js";
import { createSourcePacksApi } from "../../lib/api/source-packs.js";
import { toPersianDigits } from "@avana/domain";
import { AvanaSelect } from "@avana/ui";

export interface GenerateContentModalProps {
  isOpen: boolean;
  onClose: () => void;
  documentName: string;
  documentId?: string;
  packId?: string;
  organizationId?: string;
  courseId?: string | null;
  contentStatus?: (Partial<DocumentContentStatusResponse> & {
    lesson: DocumentContentStatus;
    flashcards: DocumentContentStatus;
    exam: DocumentContentStatus;
    review_summary?: DocumentContentStatus;
    mind_map?: DocumentContentStatus;
    requested_types?: ("lesson" | "flashcard" | "quiz" | "review_summary" | "mind_map")[];
    all_generated?: boolean;
    can_generate?: boolean;
  }) | null;
  isLoadingStatus?: boolean;
  isGenerating?: boolean;
  hideCostEstimate?: boolean;
  isAllSourcesReady?: boolean;
  onConfirmGenerate: (selected: {
    lesson: boolean;
    flashcards: boolean;
    exam: boolean;
    review_summary: boolean;
    mind_map?: boolean;
    questionPatternId?: string | null;
    questionPatternVersion?: number | null;
    questionPatternIds?: string[] | null;
  }) => void;
}

export function GenerateContentModal({
  isOpen,
  onClose,
  documentName,
  documentId,
  packId,
  organizationId,
  courseId,
  contentStatus,
  isLoadingStatus = false,
  isGenerating = false,
  hideCostEstimate = false,
  isAllSourcesReady = true,
  onConfirmGenerate,
}: GenerateContentModalProps) {
  const { user, memberships } = useAuth();
  const isGenerationPermitted = user ? canUserGenerateContent(user, memberships) : true;

  // Local selection state for each content type
  const [selectedLesson, setSelectedLesson] = useState(true);
  const [selectedFlashcards, setSelectedFlashcards] = useState(true);
  const [selectedExam, setSelectedExam] = useState(true);
  const [selectedReviewSummary, setSelectedReviewSummary] = useState(false);
  const [selectedMindMap, setSelectedMindMap] = useState(false);
  const [selectedQuestionPatternId, setSelectedQuestionPatternId] = useState<string>("");
  const [selectedQuestionPatternIds, setSelectedQuestionPatternIds] = useState<string[]>([]);
  const [incompleteRetryWarning, setIncompleteRetryWarning] = useState(false);

  // Sync initial selection when modal opens or contentStatus changes
  useEffect(() => {
    if (isOpen) {
      const isPastJobCompleted =
        !contentStatus?.active_job_id &&
        contentStatus?.requested_types &&
        contentStatus.requested_types.length > 0 &&
        contentStatus.requested_types.every((t) => {
          if (t === "lesson") return contentStatus.lesson?.generated;
          if (t === "flashcard") return contentStatus.flashcards?.generated;
          if (t === "quiz") return contentStatus.exam?.generated;
          if (t === "review_summary") return contentStatus.review_summary?.generated;
          return false;
        });

      const isIncompleteFailedOrStoppedRetry = Boolean(
        !contentStatus?.active_job_id &&
          contentStatus?.latest_job &&
          (contentStatus.latest_job.status === "failed" ||
            contentStatus.latest_job.status === "stopped") &&
          (!contentStatus?.requested_types || contentStatus.requested_types.length === 0),
      );

      const hasAnyGeneratedContent = Boolean(
        contentStatus?.lesson?.generated ||
          contentStatus?.flashcards?.generated ||
          contentStatus?.exam?.generated ||
          contentStatus?.review_summary?.generated,
      );

      const hasMissingGenerationJob = Boolean(
        !contentStatus?.active_job_id &&
          contentStatus?.latest_job === null &&
          (!contentStatus?.requested_types || contentStatus.requested_types.length === 0) &&
          hasAnyGeneratedContent,
      );

      const isRetryProgressFailedOrStopped =
        contentStatus?.generationProgress?.status === "failed" ||
        contentStatus?.generationProgress?.status === "stopped" ||
        contentStatus?.progress?.status === "failed";

      if (
        !isPastJobCompleted &&
        contentStatus?.requested_types &&
        contentStatus.requested_types.length > 0
      ) {
        setIncompleteRetryWarning(false);
        const req = contentStatus.requested_types;
        setSelectedLesson(req.includes("lesson") && !contentStatus.lesson?.generated);
        setSelectedFlashcards(req.includes("flashcard") && !contentStatus.flashcards?.generated);
        setSelectedExam(req.includes("quiz") && !contentStatus.exam?.generated);
        setSelectedReviewSummary(
          req.includes("review_summary") && !contentStatus.review_summary?.generated,
        );
      } else if (isIncompleteFailedOrStoppedRetry || hasMissingGenerationJob) {
        setIncompleteRetryWarning(
          isIncompleteFailedOrStoppedRetry || isRetryProgressFailedOrStopped,
        );
        setSelectedLesson(false);
        setSelectedFlashcards(false);
        setSelectedExam(false);
        setSelectedReviewSummary(false);
      } else {
        setIncompleteRetryWarning(false);
        setSelectedLesson(contentStatus ? !contentStatus.lesson?.generated : true);
        setSelectedFlashcards(contentStatus ? !contentStatus.flashcards?.generated : true);
        setSelectedExam(contentStatus ? !contentStatus.exam?.generated : true);
        const isCoreGenerated =
          Boolean(contentStatus?.lesson?.generated) &&
          Boolean(contentStatus?.flashcards?.generated) &&
          Boolean(contentStatus?.exam?.generated);
        setSelectedReviewSummary(
          contentStatus?.review_summary
            ? !contentStatus.review_summary.generated && isCoreGenerated
            : false,
        );
      }
    }
  }, [isOpen, contentStatus]);

  // Lock background body scroll when modal is active
  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [isOpen]);

  // Handle escape key (always allowed, never blocked)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isOpen) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  const isLessonGenerated = Boolean(contentStatus?.lesson?.generated);
  const isFlashcardsGenerated = Boolean(contentStatus?.flashcards?.generated);
  const isExamGenerated = Boolean(contentStatus?.exam?.generated);
  const isReviewSummaryGenerated = Boolean(contentStatus?.review_summary?.generated);
  const isMindMapGenerated = Boolean(contentStatus?.mind_map?.generated);

  // Determine how many items are selected to generate (mind_map also supports regeneration)
  const newItemsToGenerate = useMemo(() => {
    const items: Array<"lesson" | "flashcard" | "quiz" | "review_summary" | "mind_map"> = [];
    if (!isLessonGenerated && selectedLesson) items.push("lesson");
    if (!isFlashcardsGenerated && selectedFlashcards) items.push("flashcard");
    if (!isExamGenerated && selectedExam) items.push("quiz");
    if (!isReviewSummaryGenerated && selectedReviewSummary) items.push("review_summary");
    if (selectedMindMap) items.push("mind_map");
    return items;
  }, [
    isLessonGenerated,
    selectedLesson,
    isFlashcardsGenerated,
    selectedFlashcards,
    isExamGenerated,
    selectedExam,
    isReviewSummaryGenerated,
    selectedReviewSummary,
    selectedMindMap,
  ]);

  const allAvailableGenerated =
    isLessonGenerated &&
    isFlashcardsGenerated &&
    isExamGenerated &&
    isReviewSummaryGenerated &&
    isMindMapGenerated;
  const hasNoNewSelection = newItemsToGenerate.length === 0;

  const apiClient = useMemo(() => createApiClient({ baseUrl: getApiBaseUrl() }), []);
  const genApi = useMemo(() => createGenerationApi(apiClient), [apiClient]);
  const packApi = useMemo(() => createSourcePacksApi(apiClient), [apiClient]);

  const costQueryKey = useMemo(
    () => [
      "generation-cost-estimate",
      organizationId,
      packId ? `pack:${packId}` : documentId,
      courseId,
      newItemsToGenerate.slice().sort().join(","),
    ],
    [organizationId, packId, documentId, courseId, newItemsToGenerate],
  );

  const isPackSourcesUnready = Boolean(packId && !isAllSourcesReady);

  const contextQueryClient = useContext(QueryClientContext);
  const resolvedQueryClient = contextQueryClient ?? fallbackQueryClient;

  const {
    data: costEstimate,
    isLoading: isCostLoading,
    isError: isCostError,
    error: costError,
    refetch: refetchCost,
  } = useQuery(
    {
      queryKey: costQueryKey,
      queryFn: async (): Promise<GenerationCostEstimateResponse> => {
        if (packId) {
          const res = await packApi.estimateSourcePackCost(
            organizationId!,
            courseId!,
            packId,
            newItemsToGenerate,
          );
          const rawEstimate = res.estimate as
            | {
                estimatedPriceToman?: number;
                formattedPrice?: string;
                currency?: string;
                disclaimer?: string;
              }
            | undefined;
          return {
            request_id: res.request_id,
            estimated_price_toman: rawEstimate?.estimatedPriceToman ?? 0,
            formatted_price: rawEstimate?.formattedPrice ?? "۰ تومان",
            currency: rawEstimate?.currency ?? "toman",
            disclaimer:
              rawEstimate?.disclaimer ??
              "این مبلغ برآورد اولیه هزینه تولید محتوا بر اساس تعداد توکن‌های قابل‌استفاده است و تا زمان اعمال نهایی، قطعی تلقی نمی‌شود.",
          };
        }
        return genApi.estimateGenerationCost(organizationId!, documentId!, courseId, {
          types: newItemsToGenerate,
        });
      },
      enabled: Boolean(
        !hideCostEstimate &&
          isOpen &&
          organizationId &&
          (packId ? Boolean(courseId) : Boolean(documentId)) &&
          newItemsToGenerate.length > 0 &&
          !allAvailableGenerated &&
          !isPackSourcesUnready,
      ),
      staleTime: 60_000,
    },
    resolvedQueryClient,
  );

  const isAdmin = isUserAdmin(user, memberships);

  const { data: patternsData } = useQuery<{
    patterns: Array<{
      id: string;
      title: string;
      description: string | null;
      category?: "exam" | "analytical" | "supplementary";
      cognitiveLevel: string;
      version: number;
      isActive: boolean;
      examplesCount: number;
    }>;
  }>(
    {
      queryKey: ["active-question-patterns"],
      queryFn: async () => {
        return apiClient.get<{
          patterns: Array<{
            id: string;
            title: string;
            description: string | null;
            category?: "exam" | "analytical" | "supplementary";
            cognitiveLevel: string;
            version: number;
            isActive: boolean;
            examplesCount: number;
          }>;
        }>("/v1/question-patterns");
      },
      enabled: Boolean(isOpen),
      staleTime: 60_000,
    },
    resolvedQueryClient,
  );

  const { data: packData } = useQuery(
    {
      queryKey: ["source-pack-detail", organizationId, courseId, packId],
      queryFn: () => packApi.getSourcePack(organizationId!, courseId!, packId!),
      enabled: Boolean(isOpen && packId && organizationId && courseId),
      staleTime: 60_000,
    },
    resolvedQueryClient,
  );

  const questionTemplateDoc = packData?.documents?.find(
    (d: { role?: string }) => d.role === "question_template",
  );

  const availablePatterns = patternsData?.patterns ?? [];

  const patternOptions = useMemo(
    () => [
      { value: "", label: "بدون الگو (تولید استاندارد آوانا)" },
      ...availablePatterns.map((pat) => {
        const catLabel =
          pat.category === "analytical"
            ? "تحلیلی"
            : pat.category === "supplementary"
              ? "تکمیلی"
              : "امتحانی";
        return {
          value: pat.id,
          label: `[${catLabel}] ${pat.title} (${toPersianDigits(pat.examplesCount)} نمونه)`,
          group:
            pat.category === "analytical"
              ? "الگوهای تحلیلی و بالینی"
              : pat.category === "supplementary"
                ? "الگوهای تکمیلی و مفهومی"
                : "الگوهای استاندارد و امتحانی",
        };
      }),
    ],
    [availablePatterns],
  );

  const { data: walletData, isLoading: isWalletLoading } = useQuery<{
    balance: number;
    currency: "toman";
    formatted_balance: string;
  }>(
    {
      queryKey: ["wallet-balance"],
      queryFn: async () => {
        return apiClient.get<{ balance: number; currency: "toman"; formatted_balance: string }>(
          "/v1/wallet/me",
        );
      },
      enabled: Boolean(isOpen && !isAdmin && user),
      staleTime: 30_000,
    },
    resolvedQueryClient,
  );

  const estimatedPriceToman = costEstimate?.estimated_price_toman ?? 0;
  const isBalanceInsufficient =
    !isAdmin &&
    Boolean(
      costEstimate &&
      walletData &&
      !isCostLoading &&
      !isWalletLoading &&
      estimatedPriceToman > 0 &&
      walletData.balance < estimatedPriceToman,
    );


  const isEstimateRequired = Boolean(
    !hideCostEstimate &&
      organizationId &&
      (packId ? Boolean(courseId) : Boolean(documentId)) &&
      newItemsToGenerate.length > 0 &&
      !allAvailableGenerated &&
      !isPackSourcesUnready,
  );
  const isEstimatePending = isEstimateRequired && isCostLoading;
  const isEstimateFailed =
    isEstimateRequired && (isCostError || (!isCostLoading && !costEstimate));
  const isEstimateReady =
    !isEstimateRequired ||
    Boolean(costEstimate && !isCostLoading && !isCostError);

  if (!isOpen) return null;

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (
      hasNoNewSelection ||
      isGenerating ||
      allAvailableGenerated ||
      isPackSourcesUnready ||
      !isEstimateReady ||
      isEstimatePending ||
      isEstimateFailed ||
      isBalanceInsufficient
    ) {
      return;
    }

    const willGenerateExam = !isExamGenerated && selectedExam;
    const selectedPatterns = willGenerateExam && selectedQuestionPatternIds.length > 0
      ? availablePatterns.filter((p) => selectedQuestionPatternIds.includes(p.id))
      : selectedQuestionPatternId
        ? availablePatterns.filter((p) => p.id === selectedQuestionPatternId)
        : [];

    onConfirmGenerate({
      lesson: !isLessonGenerated && selectedLesson,
      flashcards: !isFlashcardsGenerated && selectedFlashcards,
      exam: willGenerateExam,
      review_summary: !isReviewSummaryGenerated && selectedReviewSummary,
      mind_map: selectedMindMap,
      ...(selectedPatterns.length > 0 ? {
        questionPatternId: selectedPatterns[0].id,
        questionPatternVersion: selectedPatterns[0].version,
        questionPatternIds: selectedPatterns.map((p) => p.id),
      } : {}),
    });
  };

  const modalContent = (
    <div
      className="fixed inset-0 z-[99999] flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md animate-in fade-in duration-200 overflow-y-auto"
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-labelledby="generate-modal-title"
      onClick={() => {
        onClose();
      }}
    >
      <div
        className="w-full max-w-lg bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl shadow-2xl overflow-hidden font-sans text-[var(--color-text)] space-y-0 relative z-[100000] my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-[var(--color-border)] flex items-center justify-between gap-3 bg-[var(--color-surface)]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-teal-50 dark:bg-teal-950/40 border border-teal-200/80 dark:border-teal-800/40 text-[#008080] dark:text-teal-400 flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="generate-modal-title"
                className="text-sm sm:text-base font-bold text-[var(--color-text)] truncate"
              >
                انتخاب محتوای موردنظر
              </h2>
              <p className="text-[11px] text-[var(--color-text-muted)] truncate max-w-xs sm:max-w-sm" dir="ltr">
                {documentName}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-warm)] rounded-lg transition-colors shrink-0 flex items-center justify-center"
            aria-label="بستن"
            title={isGenerating ? "بستن پنجره (تولید در پس‌زمینه ادامه می‌یابد)" : "بستن"}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content Body */}
        {!isGenerationPermitted ? (
          <div className="p-6 space-y-6 text-center">
            <div className="p-6 rounded-2xl bg-amber-50 border border-amber-200 space-y-3">
              <div className="w-12 h-12 rounded-full bg-amber-100 text-amber-600 flex items-center justify-center mx-auto">
                <Clock className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-amber-100 text-amber-800 border border-amber-200">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>به‌زودی</span>
                </div>
                <h3 className="text-base font-bold text-amber-900">
                  قابلیت تولید محتوای هوشمند به‌زودی در آوانا فعال خواهد شد.
                </h3>
              </div>
              <p className="text-xs text-[var(--color-text-muted)] leading-relaxed max-w-sm mx-auto">
                فرآیند تولید خودکار محتوای آموزشی برای کاربران عادی به زودی فعال خواهد شد.
              </p>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="px-6 py-2.5 rounded-xl bg-[var(--color-surface)] hover:bg-[var(--color-surface-warm)] text-[var(--color-text)] text-xs font-bold border border-[var(--color-border)] transition-colors cursor-pointer"
              >
                متوجه شدم
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleFormSubmit} className="p-4 space-y-3">
          {isLoadingStatus ? (
            <div className="py-10 flex flex-col items-center justify-center gap-2.5 text-[var(--color-text-muted)]">
              <Loader2 className="w-7 h-7 animate-spin text-[#008080]" />
              <p className="text-xs">در حال بررسی وضعیت محتوای فایل...</p>
            </div>
          ) : allAvailableGenerated ? (
            <div className="p-4 rounded-xl bg-teal-50 border border-teal-200 text-center space-y-2">
              <div className="w-10 h-10 rounded-full bg-teal-100 text-[#008080] flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-teal-900">
                  تمام محتوای این فایل تولید شده است
                </h3>
                <p className="text-xs text-[var(--color-text-muted)] mt-0.5">
                  درس، فلش‌کارت، آزمون و خلاصه مروری قبلاً تولید شده‌اند.
                </p>
              </div>
            </div>
          ) : (
            <>
              {incompleteRetryWarning && (
                <div className="flex items-start gap-2 p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200 text-[11px]">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                  <span>تنظیمات اولیه تولید قبلی ناقص است. برای جلوگیری از تولید خروجی‌های ناخواسته، هیچ گزینه‌ای به‌صورت پیش‌فرض انتخاب نشد؛ لطفاً خروجی‌های موردنظر خود را انتخاب کنید.</span>
                </div>
              )}

              {/* Compact Content Option Cards */}
              <div className="space-y-2">
                {/* 1. LESSON OPTION */}
                <label
                  className={`flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl border transition-all cursor-pointer select-none ${
                    isLessonGenerated
                      ? "bg-[var(--color-surface-warm)]/60 border-[var(--color-border)] opacity-75 cursor-not-allowed"
                      : selectedLesson
                      ? "bg-[#008080]/8 border-[#008080]"
                      : "bg-[var(--color-surface-warm)]/40 border-[var(--color-border)] hover:border-[#008080]/40"
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className={`p-1.5 rounded-lg border shrink-0 ${
                        isLessonGenerated
                          ? "bg-emerald-50 border-emerald-200 text-emerald-700"
                          : "bg-teal-50 border-teal-200 text-[#008080]"
                      }`}
                    >
                      <BookOpen className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-xs sm:text-sm text-[var(--color-text)]">
                          درس (Lesson)
                        </span>
                        {isLessonGenerated && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            <CheckCircle2 className="w-2.5 h-2.5" />
                            <span>تولید شده ({toPersianDigits(contentStatus?.lesson?.count || 1)} درس)</span>
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[var(--color-text-muted)] truncate">
                        محتوای ساختاریافته برای مطالعه عمیق
                      </p>
                    </div>
                  </div>

                  <input
                    type="checkbox"
                    checked={isLessonGenerated || selectedLesson}
                    disabled={isLessonGenerated || isGenerating}
                    onChange={(e) => setSelectedLesson(e.target.checked)}
                    className="w-4 h-4 rounded border-[var(--color-border)] text-[#008080] focus:ring-[#008080] focus:ring-offset-0 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed shrink-0"
                    aria-label="انتخاب درس"
                  />
                </label>

                {/* 2. FLASHCARDS OPTION */}
                <label
                  className={`flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl border transition-all cursor-pointer select-none ${
                    isFlashcardsGenerated
                      ? "bg-[var(--color-surface-warm)]/60 border-[var(--color-border)] opacity-75 cursor-not-allowed"
                      : selectedFlashcards
                      ? "bg-[#008080]/8 border-[#008080]"
                      : "bg-[var(--color-surface-warm)]/40 border-[var(--color-border)] hover:border-[#008080]/40"
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className={`p-1.5 rounded-lg border shrink-0 ${
                        isFlashcardsGenerated
                          ? "bg-emerald-50 border-emerald-200 text-emerald-700"
                          : "bg-purple-50 border-purple-200 text-purple-700"
                      }`}
                    >
                      <Layers className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-xs sm:text-sm text-[var(--color-text)]">
                          فلش‌کارت (Flashcards)
                        </span>
                        {isFlashcardsGenerated && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            <CheckCircle2 className="w-2.5 h-2.5" />
                            <span>
                              تولید شده ({toPersianDigits(contentStatus?.flashcards?.count || 1)} کارت)
                            </span>
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[var(--color-text-muted)] truncate">
                        کارت‌های مرور فاصله‌دار (SRS)
                      </p>
                    </div>
                  </div>

                  <input
                    type="checkbox"
                    checked={isFlashcardsGenerated || selectedFlashcards}
                    disabled={isFlashcardsGenerated || isGenerating}
                    onChange={(e) => setSelectedFlashcards(e.target.checked)}
                    className="w-4 h-4 rounded border-[var(--color-border)] text-[#008080] focus:ring-[#008080] focus:ring-offset-0 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed shrink-0"
                    aria-label="انتخاب فلش‌کارت"
                  />
                </label>

                {/* 3. EXAM / QUIZ OPTION */}
                <div
                  className={`rounded-xl border transition-all select-none ${
                    isExamGenerated
                      ? "bg-[var(--color-surface-warm)]/60 border-[var(--color-border)] opacity-75"
                      : selectedExam
                      ? "bg-[#008080]/8 border-[#008080]"
                      : "bg-[var(--color-surface-warm)]/40 border-[var(--color-border)] hover:border-[#008080]/40"
                  }`}
                >
                  <label
                    className={`flex items-center justify-between gap-3 px-3 py-2.5 ${
                      isExamGenerated ? "cursor-not-allowed" : "cursor-pointer"
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className={`p-1.5 rounded-lg border shrink-0 ${
                          isExamGenerated
                            ? "bg-emerald-50 border-emerald-200 text-emerald-700"
                            : "bg-amber-50 border-amber-200 text-amber-700"
                        }`}
                      >
                        <HelpCircle className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-xs sm:text-sm text-[var(--color-text)]">
                            آزمون (Exam / Quiz)
                          </span>
                          {isExamGenerated && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              <CheckCircle2 className="w-2.5 h-2.5" />
                              <span>تولید شده ({toPersianDigits(contentStatus?.exam?.count || 1)} سؤال)</span>
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[var(--color-text-muted)] truncate">
                          سؤالات ۴ گزینه‌ای با پاسخ تشریحی
                        </p>
                      </div>
                    </div>

                    <input
                      type="checkbox"
                      checked={isExamGenerated || selectedExam}
                      disabled={isExamGenerated || isGenerating}
                      onChange={(e) => setSelectedExam(e.target.checked)}
                      className="w-4 h-4 rounded border-[var(--color-border)] text-[#008080] focus:ring-[#008080] focus:ring-offset-0 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed shrink-0"
                      aria-label="انتخاب آزمون"
                    />
                  </label>

                  {/* Question Template Reference Notice (if present in pack) */}
                  {questionTemplateDoc && !isExamGenerated && selectedExam && (
                    <div
                      data-testid="question-template-notice"
                      className="px-3 pb-2 pt-2 border-t border-[#008080]/15"
                    >
                      <div className="flex items-start gap-2 p-2.5 rounded-lg bg-purple-500/10 border border-purple-500/20 text-purple-900 dark:text-purple-200 text-[11px]">
                        <Info className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400 shrink-0 mt-0.5" />
                        <div>
                          <p className="font-bold">
                            فایل مرجع سؤال: {questionTemplateDoc.original_name || "نمونه سؤالات"}
                          </p>
                          <p className="text-[10px] opacity-80 leading-relaxed mt-0.5">
                            سبک و سطح دشواری سؤالات بر اساس این فایل تنظیم می‌شود.
                          </p>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Question Pattern Selector (Inside Exam Card - Available to all users) */}
                  {!isExamGenerated && selectedExam && (
                    <div
                      data-testid="question-pattern-selector"
                      className={`px-3 pb-3 ${questionTemplateDoc ? "pt-1" : "pt-2.5 border-t border-[#008080]/15"} animate-in fade-in duration-150`}
                    >
                      <AvanaSelect
                        id="question-pattern-select"
                        dataTestId="question-pattern-select"
                        label="الگوهای سؤال (اختیاری)"
                        isMulti={true}
                        isSearchable={true}
                        value={selectedQuestionPatternIds}
                        onChange={(val) => {
                          const ids = Array.isArray(val) ? val : val ? [val] : [];
                          setSelectedQuestionPatternIds(ids);
                          setSelectedQuestionPatternId(ids[0] || "");
                        }}
                        disabled={isGenerating}
                        placeholder="بدون الگو (تولید استاندارد آوانا)"
                        options={patternOptions}
                      />
                    </div>
                  )}
                </div>

                {/* 4. REVIEW SUMMARY OPTION */}
                <label
                  className={`flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl border transition-all cursor-pointer select-none ${
                    isReviewSummaryGenerated
                      ? "bg-[var(--color-surface-warm)]/60 border-[var(--color-border)] opacity-75 cursor-not-allowed"
                      : selectedReviewSummary
                      ? "bg-[#008080]/8 border-[#008080]"
                      : "bg-[var(--color-surface-warm)]/40 border-[var(--color-border)] hover:border-[#008080]/40"
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className={`p-1.5 rounded-lg border shrink-0 ${
                        isReviewSummaryGenerated
                          ? "bg-emerald-50 border-emerald-200 text-emerald-700"
                          : "bg-teal-50 border-teal-200 text-[#008080]"
                      }`}
                    >
                      <Zap className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-xs sm:text-sm text-[var(--color-text)]">
                          خلاصه مروری
                        </span>
                        {isReviewSummaryGenerated && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            <CheckCircle2 className="w-2.5 h-2.5" />
                            <span>تولید شده</span>
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[var(--color-text-muted)] truncate">
                        نسخه فشرده نکات کلیدی آزمونی (۱۰–۱۵ دقیقه)
                      </p>
                    </div>
                  </div>

                  <input
                    type="checkbox"
                    checked={isReviewSummaryGenerated || selectedReviewSummary}
                    disabled={isReviewSummaryGenerated || isGenerating}
                    onChange={(e) => setSelectedReviewSummary(e.target.checked)}
                    className="w-4 h-4 rounded border-[var(--color-border)] text-[#008080] focus:ring-[#008080] focus:ring-offset-0 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed shrink-0"
                    aria-label="انتخاب خلاصه مروری"
                  />
                </label>

                {/* 5. MIND MAP OPTION (supports both generation & regeneration) */}
                <label
                  className={`flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl border transition-all cursor-pointer select-none ${
                    selectedMindMap
                      ? "bg-[#008080]/8 border-[#008080]"
                      : "bg-[var(--color-surface-warm)]/40 border-[var(--color-border)] hover:border-[#008080]/40"
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className={`p-1.5 rounded-lg border shrink-0 ${
                        isMindMapGenerated
                          ? "bg-emerald-50 border-emerald-200 text-emerald-700"
                          : "bg-sky-50 border-sky-200 text-sky-700"
                      }`}
                    >
                      <Network className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-xs sm:text-sm text-[var(--color-text)]">
                          نقشه ذهنی (Mind Map)
                        </span>
                        {isMindMapGenerated && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            <CheckCircle2 className="w-2.5 h-2.5" />
                            <span>تولید شده · قابل تولید مجدد</span>
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[var(--color-text-muted)] truncate">
                        درخت مفهومی سلسله‌مراتبی از ساختار فایل
                      </p>
                    </div>
                  </div>

                  <input
                    type="checkbox"
                    checked={selectedMindMap}
                    disabled={isGenerating}
                    onChange={(e) => setSelectedMindMap(e.target.checked)}
                    className="w-4 h-4 rounded border-[var(--color-border)] text-[#008080] focus:ring-[#008080] focus:ring-offset-0 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed shrink-0"
                    aria-label="انتخاب نقشه ذهنی"
                  />
                </label>
              </div>

              {/* Compact Cost Estimation Bar */}
              {!hideCostEstimate &&
                Boolean(
                  organizationId &&
                    (packId ? Boolean(courseId) : Boolean(documentId)) &&
                    newItemsToGenerate.length > 0,
                ) && (
                  <div
                    data-testid="cost-estimation-box"
                    className="px-3 py-2.5 rounded-xl bg-teal-500/5 border border-teal-500/20 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--color-text)]">
                        <Coins className="w-3.5 h-3.5 text-[#008080]" />
                        <span>هزینه تقریبی</span>
                      </div>
                      {isCostLoading ? (
                        <div className="flex items-center gap-1.5 text-[11px] text-[var(--color-text-muted)]">
                          <Loader2 className="w-3 h-3 animate-spin text-[#008080]" />
                          <span>در حال برآورد...</span>
                        </div>
                      ) : isPackSourcesUnready ? (
                        <span className="text-[11px] text-amber-600 font-medium">
                          در انتظار آماده‌سازی منابع
                        </span>
                      ) : isCostError ? (
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] text-rose-600 font-bold">خطا در برآورد</span>
                          <button
                            type="button"
                            onClick={() => void refetchCost()}
                            className="px-2 py-0.5 rounded-lg bg-rose-50 border border-rose-200 text-[11px] text-rose-700 hover:bg-rose-100 flex items-center gap-1 cursor-pointer font-bold transition-colors"
                          >
                            <RefreshCw className="w-3 h-3" />
                            <span>تلاش مجدد</span>
                          </button>
                        </div>
                      ) : costEstimate ? (
                        <span
                          className="text-xs sm:text-sm font-black text-[#008080]"
                          data-testid="estimated-cost-display"
                        >
                          حدود {toPersianDigits(costEstimate.formatted_price)}
                        </span>
                      ) : null}
                    </div>
                    {isEstimateFailed && (
                      <p className="text-[10px] text-rose-600">
                        دریافت برآورد هزینه ناموفق بود. لطفاً روی «تلاش مجدد» کلیک کنید.
                      </p>
                    )}
                  </div>
                )}

              {/* Validation Warning when 0 ungenerated items selected */}
              {hasNoNewSelection && !allAvailableGenerated && (
                <div className="flex items-center gap-2 p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-[11px]">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>حداقل یک نوع محتوا را برای تولید انتخاب کنید.</span>
                </div>
              )}

              {/* Insufficient Balance Warning for non-admins */}
              {isBalanceInsufficient && (
                <div
                  data-testid="insufficient-balance-warning"
                  className="flex items-center gap-2 p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-[11px]"
                >
                  <Wallet className="w-4 h-4 shrink-0 text-rose-600" />
                  <div className="flex-1">
                    <span className="font-bold">موجودی کیف پول کافی نیست.</span>{" "}
                    <span>
                      ({toPersianDigits(estimatedPriceToman.toLocaleString("fa-IR"))} تومان، موجودی: {toPersianDigits((walletData?.balance ?? 0).toLocaleString("fa-IR"))} تومان)
                    </span>
                  </div>
                </div>
              )}
            </>
          )}

          {/* Footer Actions */}
          <div className="pt-2.5 border-t border-[var(--color-border)] flex items-center justify-between gap-2.5">
            <span className="text-[11px] text-[var(--color-text-muted)]">
              {newItemsToGenerate.length > 0
                ? `${toPersianDigits(newItemsToGenerate.length)} مورد انتخاب شده`
                : "موردی انتخاب نشده"}
            </span>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] hover:bg-[var(--color-surface-warm)] text-[var(--color-text-muted)] hover:text-[var(--color-text)] text-xs font-bold transition-colors"
                title={isGenerating ? "بستن پنجره (تولید در پس‌زمینه ادامه می‌یابد)" : "انصراف"}
              >
                {isGenerating ? "بستن" : "انصراف"}
              </button>

              {!allAvailableGenerated && (
                <button
                  type="submit"
                  disabled={
                    hasNoNewSelection ||
                    isGenerating ||
                    isLoadingStatus ||
                    !isEstimateReady ||
                    isEstimatePending ||
                    isEstimateFailed ||
                    isBalanceInsufficient
                  }
                  className="px-4 py-2 rounded-xl bg-[#008080] hover:bg-[#007575] active:bg-[#006060] disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold transition-all shadow-xs flex items-center justify-center gap-1.5"
                >
                  {isGenerating ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>در حال تولید...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>
                        {newItemsToGenerate.length === 3
                          ? "تولید محتوا"
                          : "تولید محتوای انتخاب‌شده"}
                      </span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        </form>
        )}
      </div>
    </div>
  );

  return typeof document !== "undefined"
    ? createPortal(modalContent, document.body)
    : modalContent;
}
