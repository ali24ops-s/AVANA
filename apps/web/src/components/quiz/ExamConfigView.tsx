import { useState, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import {
  CategoryIcon,
  NumberIcon,
  TrendingUpIcon,
  PlayIcon,
} from "./ExamIcons.js";
import { ArrowLeft, ChevronDown, Wallet, Info, Trash2, BookOpen, History, HelpCircle } from "lucide-react";
import { createApiClient, getApiBaseUrl } from "../../lib/api/client.js";
import { createStudyApi } from "../../lib/api/study.js";
import { createCommerceApi } from "../../lib/api/commerce.js";
import { createWalletApi } from "../../lib/api/wallet.js";
import {
  TaxonomySelector,
  type TaxonomyCourse,
} from "../study/TaxonomySelector.js";
import { Button, Badge, Alert } from "../ui/index.js";
import { toPersianDigits } from "@avana/domain";

export interface ExamConfigViewProps {
  organizationId: string;
  onStartExam: (data: {
    attemptId: string;
    questions: Array<Record<string, unknown>>;
    topics: string[];
    difficulty: string;
    requestedCount: number;
  }) => void;
  onSelectAttempt?: (attemptId: string) => void;
}

type RawLessonItem = {
  id?: string;
  lessonId?: string;
  title?: string;
  lessonTitle?: string;
  questionCount?: number;
  itemCount?: number;
};

type RawModuleItem = {
  id?: string;
  moduleId?: string;
  title?: string;
  moduleTitle?: string;
  questionCount?: number;
  itemCount?: number;
  lessons?: RawLessonItem[];
  chapters?: RawLessonItem[];
  sortOrder?: number;
};

type RawCourseItem = {
  id?: string;
  courseId?: string;
  title?: string;
  courseTitle?: string;
  hasAccess?: boolean;
  questionCount?: number;
  itemCount?: number;
  modules?: RawModuleItem[];
  chapters?: RawModuleItem[];
};

export function ExamConfigView({
  organizationId,
  onStartExam,
  onSelectAttempt,
}: ExamConfigViewProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { studyApi, commerceApi, walletApi } = useMemo(() => {
    const apiClient = createApiClient({ baseUrl: getApiBaseUrl() });
    return {
      studyApi: createStudyApi(apiClient),
      commerceApi: createCommerceApi(apiClient),
      walletApi: createWalletApi(apiClient),
    };
  }, []);

  // Fetch real hierarchical topics and question counts from DB
  const topicsQuery = useQuery({
    queryKey: ["exam-topics", organizationId],
    queryFn: () => studyApi.getExamTopics(organizationId, { format: "courses" }),
  });

  // Fetch recent exam attempts history
  const historyQuery = useQuery({
    queryKey: ["exam-history", organizationId],
    queryFn: () => studyApi.getExamHistory(organizationId, 12),
  });

  const [selectedCourses, setSelectedCourses] = useState<Set<string>>(new Set());
  const [selectedModules, setSelectedModules] = useState<Set<string>>(new Set());
  const [selectedLessons, setSelectedLessons] = useState<Set<string>>(new Set());

  const [questionCount, setQuestionCount] = useState<number>(20);
  const [difficulty, setDifficulty] = useState<string>("medium");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isStarting, setIsStarting] = useState<boolean>(false);

  const [attemptToDelete, setAttemptToDelete] = useState<{ attemptId: string; topic: string } | null>(null);
  const [isDeletingAttempt, setIsDeletingAttempt] = useState<boolean>(false);
  const [showAllHistory, setShowAllHistory] = useState<boolean>(false);

  const handleConfirmDeleteAttempt = async () => {
    if (!attemptToDelete || !organizationId) return;
    try {
      setIsDeletingAttempt(true);
      await studyApi.removeExamAttemptFromHistory(organizationId, attemptToDelete.attemptId);
      setAttemptToDelete(null);
      void queryClient.invalidateQueries({ queryKey: ["exam-history", organizationId] });
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error("Failed to remove exam attempt from history", err);
    } finally {
      setIsDeletingAttempt(false);
    }
  };

  // Map module ID -> array of underlying lesson IDs so question/lesson ownership is preserved
  const moduleToLessonsMap = useMemo(() => {
    const rawList = (topicsQuery.data?.courses || topicsQuery.data?.sections) as RawCourseItem[] | undefined;
    const map = new Map<string, string[]>();
    if (!rawList) return map;
    for (const c of rawList) {
      const rawModules = c.modules || c.chapters || [];
      for (const m of rawModules) {
        const modId = m.moduleId || m.id;
        if (!modId) continue;
        const lessonIds = (m.lessons || [])
          .map((l: RawLessonItem) => l.lessonId || l.id)
          .filter((id): id is string => Boolean(id));
        if (lessonIds.length > 0) {
          map.set(modId, lessonIds);
        }
      }
    }
    return map;
  }, [topicsQuery.data]);

  // Map API response to Chapter-Level TaxonomyCourse format (Course -> Module)
  // Questions are grouped at chapter level in Pre-Exam UI, while preserving lesson ownership in data
  const taxonomyCourses: TaxonomyCourse[] = useMemo(() => {
    const rawList = (topicsQuery.data?.courses || topicsQuery.data?.sections) as RawCourseItem[] | undefined;
    if (!rawList) return [];
    return rawList
      .map((c: RawCourseItem) => {
        const rawModules = c.modules || c.chapters;
        const validModules = (rawModules || [])
          .filter(
            (m: RawModuleItem) =>
              (m.questionCount ?? m.itemCount ?? 0) > 0 &&
              m.moduleId !== "mod-unassigned" &&
              m.id !== "mod-unassigned" &&
              m.moduleTitle !== "سایر سرفصل‌ها" &&
              m.title !== "سایر سرفصل‌ها",
          )
          .map((m: RawModuleItem) => {
            const rawLessons = m.lessons;
            const totalCount =
              (m.questionCount ?? m.itemCount) ??
              (rawLessons || []).reduce((acc, l) => acc + (l.questionCount ?? l.itemCount ?? 0), 0);

            return {
              id: m.moduleId || m.id || "",
              title: m.moduleTitle || m.title || "",
              itemCount: totalCount,
              lessons: undefined,
              sortOrder: m.sortOrder,
            };
          });
        return {
          id: c.courseId || c.id || "",
          title: c.courseTitle || c.title || "",
          hasAccess: c.hasAccess !== false,
          itemCount: c.questionCount ?? c.itemCount,
          modules: validModules,
          hasRawModules: Array.isArray(rawModules) && rawModules.length > 0,
        };
      })
      .filter((c: { id: string; title: string; modules: unknown[]; hasRawModules: boolean; itemCount?: number }) => {
        if (c.id === "course-unassigned") return false;
        if (
          c.title === "سایر مباحث آموزشی" ||
          c.title === "سایر موارد آموزشی" ||
          c.title === "سایر سرفصل‌ها"
        )
          return false;
        if ((c.itemCount ?? 0) <= 0) return false;
        if (c.hasRawModules) return c.modules.length > 0;
        return true;
      });
  }, [topicsQuery.data]);

  // Split courses strictly into Accessible ("دوره‌های من") vs Inaccessible ("دوره‌های دیگر")
  const accessibleCourses = useMemo(
    () => taxonomyCourses.filter((c) => c.hasAccess === true),
    [taxonomyCourses],
  );

  const otherCourses = useMemo(
    () => taxonomyCourses.filter((c) => c.hasAccess !== true),
    [taxonomyCourses],
  );

  const [isOtherCoursesOpen, setIsOtherCoursesOpen] = useState<boolean>(false);

  const handleTaxonomyChange = (selection: {
    courseIds: Set<string>;
    moduleIds: Set<string>;
    lessonIds?: Set<string>;
  }) => {
    setSelectedCourses(selection.courseIds);
    setSelectedModules(selection.moduleIds);
    setSelectedLessons(selection.lessonIds || new Set());
  };

  // Calculate dynamic eligible questions count based on selected modules
  const availableQuestionsCount = useMemo(() => {
    if (taxonomyCourses.length === 0) return 0;
    let count = 0;

    for (const c of taxonomyCourses) {
      for (const m of c.modules) {
        if (selectedModules.has(m.id)) {
          count += m.itemCount ?? 0;
        }
      }
    }
    return count;
  }, [taxonomyCourses, selectedModules]);

  // List of courses that have at least one selected module
  const selectedCoursesWithModules = useMemo(() => {
    return taxonomyCourses.filter((c) =>
      c.modules.some((m) => selectedModules.has(m.id)),
    );
  }, [taxonomyCourses, selectedModules]);

  // Find selected courses and determine access status across all selections
  const selectedCoursesList = useMemo(() => {
    if (selectedCoursesWithModules.length > 0) {
      return selectedCoursesWithModules;
    }
    if (selectedCourses.size > 0) {
      return taxonomyCourses.filter((c) => selectedCourses.has(c.id));
    }
    return [];
  }, [taxonomyCourses, selectedCourses, selectedCoursesWithModules]);


  // Dynamic estimated time calculation (~1.5 minutes per question)
  const estimatedMinutes = Math.max(5, Math.round(questionCount * 1.5));

  const activeCourse = selectedCoursesList[0];
  const hasAccess =
    selectedCoursesList.length > 0
      ? selectedCoursesList.every((c) => c.hasAccess === true)
      : true;

  // Fetch user's wallet balance only when an inaccessible course is selected
  const walletQuery = useQuery({
    queryKey: ["wallet-balance"],
    queryFn: () => walletApi.getMyWallet(),
    staleTime: 15_000,
    enabled: !hasAccess,
  });

  // Selected module IDs array belonging to the active course for special exam purchase
  const activeCourseModuleIdsArray = useMemo(() => {
    if (!activeCourse) return [];
    return Array.from(selectedModules)
      .filter((modId) => activeCourse.modules.some((m) => m.id === modId))
      .sort();
  }, [selectedModules, activeCourse]);

  // Authoritative price and pool preview query for unpurchased courses
  const previewQuery = useQuery({
    queryKey: [
      "special-exam-preview",
      organizationId,
      activeCourse?.id,
      activeCourseModuleIdsArray.join(","),
      questionCount,
      difficulty,
    ],
    queryFn: () =>
      commerceApi.previewSpecialExam({
        organizationId,
        courseId: activeCourse!.id,
        moduleIds: activeCourseModuleIdsArray,
        questionCount,
        difficulty,
      }),
    enabled: Boolean(!hasAccess && activeCourse && activeCourseModuleIdsArray.length > 0),
  });

  const examPrice = previewQuery.data?.price ?? (questionCount * 500);
  const walletBalance = walletQuery.data?.balance ?? 0;
  const isBalanceInsufficient =
    !hasAccess &&
    Boolean(
      walletQuery.data &&
      !walletQuery.isLoading &&
      walletBalance < examPrice,
    );

  const handleStartClick = async () => {
    setErrorMsg(null);
    setIsStarting(true);
    try {
      const activeLessonIds = new Set<string>();
      for (const modId of selectedModules) {
        const lessonIds = moduleToLessonsMap.get(modId);
        if (lessonIds) {
          for (const lId of lessonIds) {
            activeLessonIds.add(lId);
          }
        }
      }

      const activeCourseIds = new Set<string>([
        ...Array.from(selectedCourses),
        ...selectedCoursesList.map((c) => c.id),
      ]);
      const activeTopics = [
        ...Array.from(activeCourseIds),
        ...Array.from(selectedModules),
        ...Array.from(activeLessonIds),
      ];
      const res = await studyApi.startExamAttempt(organizationId, {
        sections: Array.from(selectedModules),
        chapters: Array.from(activeLessonIds),
        topics: activeTopics,
        questionCount,
        difficulty,
      });

      onStartExam({
        attemptId: res.attemptId,
        questions: res.questions,
        topics: res.topics,
        difficulty: res.difficulty,
        requestedCount: res.requestedCount,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : undefined;
      setErrorMsg(
        msg ||
          `امکان شروع آزمون وجود ندارد. لطفاً تعداد سؤال کمتر یا سرفصل‌های دیگری را انتخاب کنید.`,
      );
    } finally {
      setIsStarting(false);
    }
  };

  const handleSpecialExamOrder = async () => {
    if (!activeCourse) return;
    setErrorMsg(null);
    setIsStarting(true);
    try {
      const activeLessonIds = new Set<string>();
      for (const modId of selectedModules) {
        const lessonIds = moduleToLessonsMap.get(modId);
        if (lessonIds) {
          for (const lId of lessonIds) {
            activeLessonIds.add(lId);
          }
        }
      }

      const activeCourseIds = new Set<string>([
        ...Array.from(selectedCourses),
        ...selectedCoursesList.map((c) => c.id),
      ]);
      const activeTopics = [
        ...Array.from(activeCourseIds),
        ...Array.from(selectedModules),
        ...Array.from(activeLessonIds),
      ];

      const res = await commerceApi.createSpecialExamOrder({
        organizationId,
        courseId: activeCourse.id,
        moduleIds: activeCourseModuleIdsArray,
        questionCount,
        difficulty,
        gateway: "wallet",
      });

      if (res.attempt_id && res.attempt) {
        onStartExam({
          attemptId: res.attempt_id,
          questions: (res.questions || (res.attempt as { questionSnapshot?: Array<Record<string, unknown>> })?.questionSnapshot || []) as Array<Record<string, unknown>>,
          topics: activeTopics,
          difficulty,
          requestedCount: questionCount,
        });
        return;
      }

      // Fallback if not wallet
      navigate(
        `/checkout/card-to-card?productId=${encodeURIComponent(res.product.id)}`,
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : undefined;
      setErrorMsg(
        msg ||
          "امکان پرداخت و ساخت آزمون سفارشی وجود ندارد. لطفاً دوباره تلاش کنید.",
      );
    } finally {
      setIsStarting(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto py-6 px-4 sm:px-6 lg:px-8 font-sans" dir="rtl">
      {/* Header */}
      <header className="mb-8">
        <h1 className="text-2xl sm:text-3xl font-bold text-[var(--color-text)] mb-2 text-center sm:text-right">تنظیمات آزمون</h1>
        <p className="text-[var(--color-text-muted)] text-sm sm:text-base">
          دوره‌ها و بخش‌ها را برای شروع یک جلسه تمرینی متمرکز انتخاب کنید.
        </p>
      </header>

      {errorMsg && (
        <div className="mb-6">
          <Alert variant="error" onClose={() => setErrorMsg(null)}>
            {errorMsg}
          </Alert>
        </div>
      )}

      <div className="space-y-8">
        {topicsQuery.isLoading ? (
          <section
            data-testid="exam-topics-skeleton"
            className="bg-[var(--color-surface)] rounded-2xl p-6 md:p-8 border border-[var(--color-border)] shadow-xs space-y-4 animate-pulse"
          >
            <div className="h-6 w-44 rounded-[6px] bg-[var(--color-border)]" />
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-3">
                {[1, 2, 3].map((item) => (
                  <div
                    key={item}
                    className="h-14 rounded-xl bg-[var(--color-background)] border border-[var(--color-border)]"
                  />
                ))}
              </div>
              <div className="h-48 rounded-xl bg-[var(--color-background)] border border-[var(--color-border)]" />
            </div>
          </section>
        ) : (
          <>
            {/* Box 1: Accessible Courses Section ("دوره‌های من") - Two-Panel Selector */}
            {accessibleCourses.length > 0 && (
              <section className="bg-[var(--color-surface)] rounded-2xl p-6 md:p-8 border border-[var(--color-border)] shadow-xs space-y-6">
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-3">
                    <span className="p-2 rounded-lg bg-[var(--color-primary-soft)] text-[var(--color-primary)]">
                      <CategoryIcon className="w-6 h-6" />
                    </span>
                    <div>
                      <div className="flex items-center gap-2">
                        <h2 className="text-lg font-bold text-[var(--color-text)]">دوره‌های من</h2>
                        <Badge variant="primary" size="sm">
                          {toPersianDigits(accessibleCourses.length)} دوره
                        </Badge>
                      </div>
                      <p className="text-xs text-[var(--color-text-muted)] mt-0.5">
                        دوره‌های دارای دسترسی برای شروع جلسه تمرینی
                      </p>
                    </div>
                  </div>
                </div>

                <TaxonomySelector
                  courses={accessibleCourses}
                  selectedCourseIds={selectedCourses}
                  selectedModuleIds={selectedModules}
                  selectedLessonIds={selectedLessons}
                  onSelectionChange={handleTaxonomyChange}
                  emptyMessage="دوره‌ای با دسترسی فعال یافت نشد."
                  itemLabelSingular="سؤال"
                  hideLessons={true}
                  enableCourseSearch={accessibleCourses.length > 2}
                  courseSearchPlaceholder="جستجو در دوره‌های من..."
                  layout="two-panel"
                />
              </section>
            )}

            {/* Inaccessible Courses Section ("دوره‌های دیگر" - Collapsed by default) */}
            {otherCourses.length > 0 && (
              <section className="bg-[var(--color-surface)] rounded-2xl border border-[var(--color-border)] shadow-xs overflow-hidden transition-all">
                <button
                  type="button"
                  onClick={() => setIsOtherCoursesOpen((prev) => !prev)}
                  className="w-full p-6 md:p-8 flex items-center justify-between text-start hover:bg-[var(--color-surface-warm)]/50 transition-colors cursor-pointer"
                  aria-expanded={isOtherCoursesOpen}
                >
                  <div className="flex items-center gap-3">
                    <span className="p-2 rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400">
                      <BookOpen className="w-5 h-5" />
                    </span>
                    <div>
                      <div className="flex items-center gap-2">
                        <h2 className="text-lg font-bold text-[var(--color-text)]">دوره‌های دیگر</h2>
                        <Badge variant="warning" size="sm">
                          {toPersianDigits(otherCourses.length)} دوره
                        </Badge>
                      </div>
                      <p className="text-xs text-[var(--color-text-muted)] mt-0.5">
                        برای این دوره‌ها می‌توانید آزمون سفارشی بسازید.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 text-[var(--color-text-muted)]">
                    <span className="text-xs font-semibold hidden sm:inline">
                      {isOtherCoursesOpen ? "بستن لیست" : "مشاهده و ساخت آزمون"}
                    </span>
                    <ChevronDown
                      className={`w-5 h-5 transition-transform duration-200 ${
                        isOtherCoursesOpen ? "rotate-180 text-[var(--color-primary)]" : ""
                      }`}
                    />
                  </div>
                </button>

                {isOtherCoursesOpen && (
                  <div className="p-6 md:p-8 pt-0 border-t border-[var(--color-border)]/60">
                    <TaxonomySelector
                      courses={otherCourses}
                      selectedCourseIds={selectedCourses}
                      selectedModuleIds={selectedModules}
                      selectedLessonIds={selectedLessons}
                      onSelectionChange={handleTaxonomyChange}
                      emptyMessage="دوره‌ای یافت نشد."
                      itemLabelSingular="سؤال"
                      hideLessons={true}
                      enableCourseSearch={otherCourses.length > 2}
                      courseSearchPlaceholder="جستجو در دوره‌های دیگر..."
                      layout="accordion"
                    />
                  </div>
                )}
              </section>
            )}

            {accessibleCourses.length === 0 && otherCourses.length === 0 && (
              <section className="bg-[var(--color-surface)] rounded-2xl p-8 border border-dashed border-[var(--color-border)] text-center">
                <p className="text-sm font-semibold text-[var(--color-text)]">هیچ دوره‌ای در دسترس نیست.</p>
              </section>
            )}
          </>
        )}

        {/* Box 2: Compact Exam Settings Summary & Controls */}
        <section className="bg-[var(--color-surface)] rounded-2xl p-4 sm:p-5 border-t-4 border-t-[var(--color-primary)] border border-[var(--color-border)] shadow-xs space-y-3.5">
          {/* Header + Inline Stats */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--color-border)] pb-3">
            <div className="flex items-center gap-2">
              <span className="p-1.5 rounded-lg bg-[var(--color-primary-soft)] text-[var(--color-primary)]">
                <CategoryIcon className="w-4 h-4" />
              </span>
              <h3 className="text-sm sm:text-base font-bold text-[var(--color-text)]">
                {hasAccess ? "خلاصه تنظیمات آزمون" : "خلاصه آزمون سفارشی"}
              </h3>
              <Badge
                variant={hasAccess ? "success" : "warning"}
                size="sm"
              >
                {hasAccess ? "تمرینی / رایگان" : "آزمون سفارشی"}
              </Badge>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold font-mono">
              <span className="px-2.5 py-1 rounded-lg bg-[var(--color-background)] border border-[var(--color-border)] text-[var(--color-text)]">
                {toPersianDigits(selectedCoursesWithModules.length)} دوره
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-[var(--color-background)] border border-[var(--color-border)] text-[var(--color-primary)]">
                {toPersianDigits(selectedModules.size)} فصل
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-[var(--color-background)] border border-[var(--color-border)] text-[#2a624b]">
                {toPersianDigits(availableQuestionsCount)} سوال
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-[var(--color-background)] border border-[var(--color-border)] text-[var(--color-text)]">
                ⏱ {toPersianDigits(estimatedMinutes)} دقیقه
              </span>
            </div>
          </div>

          {/* Direct Topics Display */}
          {selectedCoursesWithModules.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {selectedCoursesWithModules.map((c) => {
                const count = c.modules.filter((m) => selectedModules.has(m.id)).length;
                return (
                  <span
                    key={c.id}
                    className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[var(--color-background)] border border-[var(--color-border)] text-[11px] font-medium text-[var(--color-text)]"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--color-primary)] shrink-0" />
                    <span className="font-semibold">{c.title}:</span>
                    <span className="text-[var(--color-primary)] font-bold font-mono">
                      {toPersianDigits(count)}/{toPersianDigits(c.modules.length)}
                    </span>
                  </span>
                );
              })}
            </div>
          ) : (
            <p className="text-[11px] text-[var(--color-text-muted)]">
              هنوز مبحثی برای آزمون انتخاب نشده است.
            </p>
          )}

          {/* Question Count & Difficulty in compact 2-column row */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 pt-3 border-t border-[var(--color-border)]">
            {/* Number of Questions */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <div className="flex items-center gap-1.5 shrink-0">
                <NumberIcon className="w-3.5 h-3.5 text-[var(--color-primary)] shrink-0" />
                <h4 className="text-xs font-bold text-[var(--color-text)] whitespace-nowrap">تعداد سوالات</h4>
              </div>
              <div className="bg-[var(--color-background)] p-0.5 rounded-lg flex border border-[var(--color-border)] gap-0.5 flex-1">
                {[10, 20, 40, 60, 80, 120].map((num) => {
                  const isSelected = questionCount === num;
                  const isAvailable = availableQuestionsCount === 0 || availableQuestionsCount >= num;
                  return (
                    <button
                      key={num}
                      type="button"
                      onClick={() => setQuestionCount(num)}
                      disabled={!isAvailable}
                      className={`flex-1 py-1.5 rounded-md text-xs font-bold font-mono transition-all text-center cursor-pointer ${
                        isSelected
                          ? "bg-[var(--color-primary)] text-white shadow-xs"
                          : isAvailable
                          ? "text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface)]"
                          : "text-[var(--color-text-muted)] opacity-35 cursor-not-allowed"
                      }`}
                    >
                      {toPersianDigits(num)}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Difficulty Level */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <div className="flex items-center gap-1.5 shrink-0">
                <TrendingUpIcon className="w-3.5 h-3.5 text-[var(--color-primary)] shrink-0" />
                <h4 className="text-xs font-bold text-[var(--color-text)] whitespace-nowrap">سطح دشواری</h4>
              </div>
              <div className="bg-[var(--color-background)] p-0.5 rounded-lg flex border border-[var(--color-border)] gap-0.5 flex-1">
                {[
                  { id: "easy", label: "آسان" },
                  { id: "medium", label: "متوسط" },
                  { id: "hard", label: "سخت" },
                ].map((item) => {
                  const isSelected = difficulty === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setDifficulty(item.id)}
                      className={`flex-1 py-1.5 rounded-md text-xs font-bold transition-all text-center cursor-pointer ${
                        isSelected
                          ? "bg-[var(--color-primary)] text-white shadow-xs"
                          : "text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface)]"
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Special Exam Financial Details (if !hasAccess) */}
          {!hasAccess && (
            <div className="pt-3 border-t border-[var(--color-border)] space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="px-3.5 py-2.5 rounded-xl bg-[var(--color-background)] border border-[var(--color-border)] flex justify-between items-center">
                  <span className="text-xs text-[var(--color-text-muted)] font-semibold">موجودی کیف پول:</span>
                  <span className="text-[var(--color-text)] font-bold font-mono text-xs sm:text-sm">
                    {walletQuery.isLoading ? (
                      <span className="text-xs text-[var(--color-text-muted)]">در حال دریافت...</span>
                    ) : (
                      `${toPersianDigits(walletBalance.toLocaleString("fa-IR"))} تومان`
                    )}
                  </span>
                </div>

                <div className="px-3.5 py-2.5 rounded-xl bg-[var(--color-background)] border border-[var(--color-border)] flex justify-between items-center">
                  <span className="text-xs text-[var(--color-text-muted)] font-semibold">هزینه آزمون:</span>
                  <span className="text-amber-600 dark:text-amber-400 font-bold font-mono text-sm">
                    {previewQuery.isLoading ? (
                      <span className="text-xs text-[var(--color-text-muted)]">در حال استعلام...</span>
                    ) : previewQuery.isError ? (
                      <span className="text-xs text-[var(--avana-error)]">موجودی ناکافی سؤالات</span>
                    ) : previewQuery.data ? (
                      `${toPersianDigits(previewQuery.data.price.toLocaleString("fa-IR"))} تومان`
                    ) : (
                      "—"
                    )}
                  </span>
                </div>
              </div>

              {isBalanceInsufficient && (
                <div
                  data-testid="insufficient-wallet-warning"
                  className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs space-y-1"
                >
                  <div className="flex items-center gap-1.5 font-bold">
                    <Wallet className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                    <span>موجودی کیف پول شما کافی نیست.</span>
                  </div>
                  <p className="text-[11px] text-[var(--color-text-muted)] leading-relaxed">
                    هزینه آزمون {toPersianDigits(examPrice.toLocaleString("fa-IR"))} تومان است. لطفاً ابتدا کیف پول خود را شارژ کنید.
                  </p>
                </div>
              )}

              <Alert
                variant="info"
                icon={<Info className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />}
              >
                سوالات آزمون به‌صورت تصادفی از بانک سوالات انتخاب می‌شوند؛ بنابراین در هر بار خرید و شروع آزمون، ترکیب سوالات می‌تواند متفاوت باشد.
              </Alert>
            </div>
          )}

          {/* Compact Start / Order Row */}
          <div className="pt-3 border-t border-[var(--color-border)] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <p className="text-[11px] text-[var(--color-text-muted)] leading-relaxed">
              {selectedModules.size === 0
                ? "برای شروع آزمون، حداقل یک فصل را از باکس بالا انتخاب کنید."
                : hasAccess
                ? "آزمون بلافاصله پس از کلیک آغاز می‌شود و در سوابق شما ثبت می‌گردد."
                : isBalanceInsufficient
                ? "برای شروع این آزمون، ابتدا کیف پول خود را شارژ کنید."
                : "مبلغ از کیف پول کسر شده و آزمون بلافاصله آغاز می‌گردد."}
            </p>
            {hasAccess ? (
              <Button
                type="button"
                variant="primary"
                size="md"
                className="sm:min-w-[200px] shrink-0"
                isLoading={isStarting}
                disabled={isStarting || selectedModules.size === 0}
                onClick={handleStartClick}
                leftIcon={<PlayIcon className="w-4 h-4" />}
              >
                {isStarting ? "در حال آماده‌سازی..." : "شروع آزمون"}
              </Button>
            ) : isBalanceInsufficient ? (
              <Button
                type="button"
                variant="primary"
                size="md"
                className="sm:min-w-[200px] shrink-0"
                onClick={() => navigate("/account/wallet")}
                leftIcon={<Wallet className="w-4 h-4" />}
              >
                شارژ کیف پول
              </Button>
            ) : (
              <Button
                type="button"
                variant="primary"
                size="md"
                className="sm:min-w-[220px] shrink-0"
                isLoading={isStarting || previewQuery.isLoading || walletQuery.isLoading}
                disabled={
                  isStarting ||
                  selectedModules.size === 0 ||
                  previewQuery.isLoading ||
                  walletQuery.isLoading ||
                  previewQuery.isError ||
                  previewQuery.data?.valid === false
                }
                onClick={handleSpecialExamOrder}
                leftIcon={<Wallet className="w-4 h-4" />}
              >
                {isStarting
                  ? "در حال ایجاد آزمون..."
                  : "پرداخت از کیف پول و شروع آزمون"}
              </Button>
            )}
          </div>
        </section>
      </div>

      {/* Recent Exams History Section */}
      <section className="mt-12 bg-[var(--color-surface)] rounded-2xl p-6 md:p-8 border border-[var(--color-border)] shadow-xs">
        <div className="flex items-center justify-between mb-6 flex-wrap gap-4">
          <div className="flex items-center gap-3">
            <span className="p-2.5 rounded-xl bg-[var(--color-primary-soft)] text-[var(--color-primary)] flex items-center justify-center">
              <History className="w-5 h-5" />
            </span>
            <div>
              <h2 className="text-lg font-bold text-[var(--color-text)]">آزمون‌های اخیر شما</h2>
              <p className="text-xs text-[var(--color-text-muted)] mt-0.5">
                مرور کارنامه، وضعیت پاسخ‌ها و توضیحات تشریحی آزمون‌های قبلی
              </p>
            </div>
          </div>
          {historyQuery.isLoading && (
            <span className="text-xs text-[var(--color-primary)] animate-pulse">در حال دریافت سوابق...</span>
          )}
          {!historyQuery.isLoading && historyQuery.data?.items && historyQuery.data.items.length > 3 && (
            <button
              type="button"
              onClick={() => setShowAllHistory((prev) => !prev)}
              data-testid="toggle-all-exam-history"
              className="text-xs font-bold text-[var(--color-primary)] hover:underline whitespace-nowrap cursor-pointer"
            >
              {showAllHistory
                ? "نمایش کمتر"
                : `مشاهده همه آزمون‌ها (${toPersianDigits(historyQuery.data.items.length)})`}
            </button>
          )}
        </div>

        {historyQuery.isLoading && !historyQuery.data ? (
          <div
            data-testid="exam-history-skeleton"
            className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 animate-pulse"
          >
            {[1, 2, 3].map((item) => (
              <div
                key={item}
                className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-xl p-5 space-y-4"
              >
                <div className="flex items-center justify-between">
                  <div className="h-5 w-20 rounded-[6px] bg-[var(--color-border)]" />
                  <div className="h-4 w-24 rounded-[6px] bg-[var(--color-border)]" />
                </div>
                <div className="h-4 w-3/4 rounded-[6px] bg-[var(--color-border)]" />
                <div className="h-8 w-full rounded-[8px] bg-[var(--color-background)] border border-[var(--color-border)]" />
              </div>
            ))}
          </div>
        ) : (!historyQuery.data?.items || historyQuery.data.items.length === 0) ? (
          <div className="text-center py-12 border border-dashed border-[var(--color-border)] rounded-xl bg-[var(--color-background)]">
            <HelpCircle className="w-10 h-10 text-[var(--color-text-muted)] mx-auto mb-2" />
            <p className="text-[var(--color-text)] text-sm font-semibold">هنوز آزمونی ثبت نکرده‌اید.</p>
            <p className="text-xs text-[var(--color-text-muted)] mt-1">
              با انتخاب مباحث دلخواه از بالا و زدن دکمه «شروع آزمون»، نخستین آزمون تمرینی خود را بسازید.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {(showAllHistory ? historyQuery.data.items : historyQuery.data.items.slice(0, 3)).map((item) => {
              const isCompleted = item.status === "completed" || item.completedAt != null;
              const formattedDate = item.startedAt
                ? new Date(item.startedAt).toLocaleDateString("fa-IR", {
                    month: "short",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  })
                : "—";

              return (
                <div
                  key={item.attemptId}
                  className="bg-[var(--color-surface)] hover:bg-[var(--color-surface-warm)] border border-[var(--color-border)] hover:border-[var(--color-primary)]/40 rounded-xl p-5 transition-all flex flex-col justify-between group shadow-xs"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
                      <div className="flex items-center gap-1.5">
                        <Badge
                          variant={isCompleted ? "success" : "warning"}
                          size="sm"
                        >
                          {isCompleted ? "تکمیل شده" : "در حال انجام"}
                        </Badge>
                        {item.isSpecialExam && (
                          <Badge variant="primary" size="sm">
                            آزمون سفارشی
                          </Badge>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <span
                          className="text-[11px] text-[var(--color-text-muted)] font-mono [unicode-bidi:isolate]"
                          dir="rtl"
                        >
                          {formattedDate}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setAttemptToDelete({
                              attemptId: item.attemptId,
                              topic: item.topic || "آزمون چندگزینه‌ای",
                            });
                          }}
                          aria-label="حذف از آزمون‌های اخیر"
                          data-testid={`delete-attempt-${item.attemptId}`}
                          className="text-[var(--color-text-muted)] hover:text-[var(--avana-error)] p-1 rounded-lg hover:bg-[var(--avana-error)]/10 transition-colors"
                          title="حذف از آزمون‌های اخیر"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <h4 className="text-sm font-bold text-[var(--color-text)] line-clamp-2 group-hover:text-[var(--color-primary)] transition-colors mt-1">
                      {item.topic || "آزمون چندگزینه‌ای"}
                    </h4>

                    {isCompleted ? (
                      <div className="mt-4 flex items-baseline justify-between border-t border-[var(--color-border)] pt-3">
                        <div className="flex items-center gap-1.5">
                          <span className="text-2xl font-black font-mono text-[#2a624b]">
                            ٪{toPersianDigits(Math.round(item.score))}
                          </span>
                          <span className="text-xs text-[var(--color-text-muted)]">نمره</span>
                        </div>
                        <div className="text-xs text-[var(--color-text-muted)]">
                          <span className="text-[#2a624b] font-bold font-mono">{toPersianDigits(item.correct)}</span> صحیح از{" "}
                          <span className="text-[var(--color-text)] font-bold font-mono">{toPersianDigits(item.totalQuestions)}</span>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-4 text-xs text-[#8f5e27] border-t border-[var(--color-border)] pt-3 flex items-center justify-between">
                        <span>{toPersianDigits(item.totalQuestions)} سؤال</span>
                        <span>آماده ادامه آزمون</span>
                      </div>
                    )}
                  </div>

                  <div className="mt-4 pt-3 border-t border-[var(--color-border)]">
                    <Button
                      variant={isCompleted ? "secondary" : "tertiary"}
                      size="sm"
                      fullWidth
                      onClick={() => onSelectAttempt?.(item.attemptId)}
                      rightIcon={<ArrowLeft className="w-4 h-4" aria-hidden="true" />}
                    >
                      {isCompleted ? "مشاهده کارنامه و تحلیل" : "ادامه آزمون"}
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Delete Recent Exam Confirmation Modal */}
      {attemptToDelete && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-xs font-sans animate-fadeIn"
          dir="rtl"
        >
          <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl max-w-md w-full p-6 shadow-xl space-y-5 text-right">
            <div className="flex items-center gap-3 text-[var(--avana-error)]">
              <span className="p-2.5 rounded-xl bg-rose-500/10 flex items-center justify-center">
                <Trash2 className="w-5 h-5 text-rose-600 dark:text-rose-400" />
              </span>
              <h3 id="delete-modal-title" className="text-base font-bold text-[var(--color-text)]">
                حذف از آزمون‌های اخیر
              </h3>
            </div>

            <p className="text-sm text-[var(--color-text-muted)] leading-relaxed">
              آیا می‌خواهید آزمون <strong className="text-[var(--color-text)]">«{attemptToDelete.topic}»</strong> از لیست آزمون‌های اخیر شما حذف شود؟
            </p>
            <p className="text-xs text-[var(--color-text-muted)] bg-[var(--color-background)] p-3 rounded-xl border border-[var(--color-border)] leading-relaxed">
              ℹ️ این اقدام سابقه آزمون را تنها از لیست سوابق اخیر شما مخفی می‌کند و به پیشرفت و اطلاعات ثبت‌شده شما آسیبی نمی‌زند.
            </p>

            <div className="flex items-center justify-end gap-3 pt-2">
              <Button
                type="button"
                variant="tertiary"
                size="sm"
                disabled={isDeletingAttempt}
                onClick={() => setAttemptToDelete(null)}
              >
                انصراف
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                isLoading={isDeletingAttempt}
                disabled={isDeletingAttempt}
                onClick={handleConfirmDeleteAttempt}
              >
                {isDeletingAttempt ? "در حال حذف..." : "حذف از لیست"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
