/**
 * Learning page — course learning experience.
 *
 * Displays:
 * - Top header with course metadata, progress, and study hub tabs:
 *   - Lessons (two-panel curriculum + markdown viewer)
 *   - Flashcards (spaced-repetition study)
 *   - Quizzes (interactive quiz taking & results)
 *   - Analytics & Recommendations (mastery metrics, weak areas, smart next steps)
 * - "Manage Content" entry point for authorized course managers
 */

import { useEffect, useState, useCallback, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { useParams, Link, useSearchParams, useNavigate, useLocation } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  BookOpen,
  Loader2,
  AlertCircle,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  ChevronLeft,
  CheckCircle2,
  Clock,
  FileText,
  Trophy,
  Layers,
  HelpCircle,
  UploadCloud,
  Sparkles,
  Zap,
  ListOrdered,
  X,
  Lock,
  ShoppingBag,
  Share2,
  Package,
} from "lucide-react";
import { Button, Badge } from "@avana/ui";
import { ErrorView, AppErrorBoundary } from "../components/error/index.js";
import { CourseSEO } from "../components/courses/CourseSEO.js";
import { CourseShareModal } from "../components/courses/CourseShareModal.js";
import { LessonInteractiveContent } from "../components/study/LessonInteractiveContent.js";
import { FlashcardExperience } from "../components/flashcards/FlashcardExperience.js";
import { QuizListView } from "../components/quiz/QuizListView.js";
import { StudyAnalyticsView } from "../components/analytics/StudyAnalyticsView.js";
import { CourseDocumentsView } from "../components/documents/CourseDocumentsView.js";
import {
  CourseReviewSummaryView,
  type SummaryTab,
} from "../components/documents/CourseReviewSummaryView.js";
import { CoursePublicationBanner } from "../components/courses/CoursePublicationBanner.js";
import { ReviewQueueList } from "../components/review/ReviewQueueList.js";
import { SubscriptionBanner, PaywallModal, formatToman } from "../components/commerce/index.js";
import { useAuth } from "../providers/AuthProvider.js";
import { createApiClient, getApiBaseUrl, generateUUID } from "../lib/api/client.js";
import { createLearningApi } from "../lib/api/learning.js";
import { createOrganizationApi } from "../lib/api/organizations.js";
import { createReviewApi } from "../lib/api/review.js";
import { createGenerationApi } from "../lib/api/generation.js";
import { ApiError } from "../lib/api/errors.js";
import { getUserFriendlyErrorMessage } from "../lib/api/error-mapper.js";
import { downloadBlob } from "../components/mindmap/export/mindMapExportUtils.js";
import {
  AvanaPackExportModal,
  type AvanaPackSectionKey,
  type AvanaPackSectionOption,
} from "../components/admin/studio/AvanaPackExportModal.js";
import { isExamUpcoming } from "../utils/date.js";
import {
  StudyAssistantChat,
  type QuestionMentorState,
  type AssistantPendingAction,
} from "../components/ai/StudyAssistantChat.js";
import type { TextSelectionData } from "../hooks/useTextSelection.js";
import { useStudySessionTracker } from "../hooks/useStudySessionTracker.js";
import { ComingSoonGenerationModal } from "../components/generation/ComingSoonGenerationModal.js";
import {
  canUserGenerateContent,
  isContentManagerOrAdmin,
} from "../utils/generationPermissions.js";
import type { CourseLearnResponse } from "@avana/contracts";
import {
  toPersianDigits,
  formatPersianOf,
  isFilenameOrPlaceholderDescription,
  isFilenameLike,
  cleanEducationalTitle,
  sanitizeFilename,
} from "@avana/domain";
import {
  ANATOMY_HEART_COURSE_ID,
  ANATOMY_HEART_FIXTURE,
} from "../fixtures/anatomyLessonFixture.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type CourseData = CourseLearnResponse["course"];
type ModuleData = CourseLearnResponse["modules"][number];
type LessonData = ModuleData["lessons"][number];

type LearningTab =
  | "lessons"
  | "flashcards"
  | "quizzes"
  | "review_summary"
  | "analytics"
  | "documents"
  | "review";

// ---------------------------------------------------------------------------
// Hook: fetch learning data
// ---------------------------------------------------------------------------

function useCourseLearning(courseId: string | undefined) {
  const apiClient = createApiClient({ baseUrl: getApiBaseUrl() });
  const learningApi = createLearningApi(apiClient);

  return useQuery({
    queryKey: ["course-learning", courseId],
    queryFn: async () => {
      if (
        courseId === ANATOMY_HEART_COURSE_ID ||
        courseId === "anatomy-heart-poc" ||
        courseId === "anatomy-heart"
      ) {
        return ANATOMY_HEART_FIXTURE;
      }
      try {
        return await learningApi.getCourseLearning(courseId!);
      } catch (err) {
        if (courseId?.includes("anatomy")) {
          return ANATOMY_HEART_FIXTURE;
        }
        throw err;
      }
    },
    enabled: !!courseId,
  });
}

function useOrganization() {
  const apiClient = createApiClient({ baseUrl: getApiBaseUrl() });
  const orgApi = createOrganizationApi(apiClient);

  return useQuery({
    queryKey: ["organizations"],
    queryFn: () => orgApi.listOrganizations(),
  });
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export function LearningPage({ initialCourseId }: { initialCourseId?: string } = {}) {
  const { courseId: routeCourseId } = useParams<{ courseId: string }>();
  const courseId = routeCourseId || initialCourseId;
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get("tab") as LearningTab | "mindmap" | null;
  const rawChapterId = searchParams.get("chapterId");
  const rawSummaryTab = searchParams.get("summaryTab") as SummaryTab | null;
  const isDirectMindMap = rawTab === "mindmap";

  const validTabs: LearningTab[] = [
    "lessons",
    "flashcards",
    "quizzes",
    "review_summary",
    "analytics",
    "documents",
    "review",
  ];
  const activeTab: LearningTab =
    isDirectMindMap
      ? "review_summary"
      : validTabs.includes(rawTab as LearningTab)
        ? (rawTab as LearningTab)
        : "lessons";

  const effectiveSummaryTab: SummaryTab =
    isDirectMindMap || rawSummaryTab === "mindmap"
      ? "mindmap"
      : rawSummaryTab === "personal"
        ? "personal"
        : "official";

  const { user, memberships } = useAuth();
  const isGenerationPermitted = canUserGenerateContent(user, memberships);
  const isManagerOrAdmin = isContentManagerOrAdmin(user, memberships);
  const [isComingSoonOpen, setIsComingSoonOpen] = useState(false);
  const [isCoursePaywallOpen, setIsCoursePaywallOpen] = useState(false);
  const orgQuery = useOrganization();
  const organization =
    orgQuery.data?.items?.[0] ||
    (memberships && memberships.length > 0
      ? { id: memberships[0].organization_id, name: "سازمان یادگیری" }
      : (courseId?.includes("anatomy")
        ? { id: "org-anatomy-demo", name: "دانشکده پزشکی آوانا" }
        : undefined));

  const { data, isLoading, isError, error, refetch } = useCourseLearning(courseId);
  const canonicalCourseId = data?.course?.id;
  const courseOrganizationId = data?.course?.organization_id?.trim() || null;
  const effectiveOrganizationId = courseOrganizationId ?? organization?.id ?? null;
  const queryClient = useQueryClient();
  const apiClient = createApiClient({ baseUrl: getApiBaseUrl() });
  const learningApi = createLearningApi(apiClient);
  const reviewApi = createReviewApi(apiClient);

  const isOfficial = Boolean(
    (data?.course as { isOfficial?: boolean; is_official?: boolean } | undefined)?.isOfficial ??
    (data?.course as { isOfficial?: boolean; is_official?: boolean } | undefined)?.is_official ??
    false
  );
  const canEditCourse = Boolean(
    (data?.course as any)?.can_edit ??
    (data?.course as any)?.canEdit ??
    (isOfficial ? isManagerOrAdmin : false)
  );
  const isContentRestricted = !canEditCourse;
  const isOfficialCourseRestricted = isContentRestricted;

  // Fallback to lessons if a user attempts to access documents or review tab without permissions
  const effectiveActiveTab: LearningTab =
    !isLoading && isContentRestricted && (activeTab === "documents" || activeTab === "review")
      ? "lessons"
      : activeTab;

  useEffect(() => {
    if (!isLoading && isContentRestricted && (rawTab === "documents" || rawTab === "review")) {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set("tab", "lessons");
          return next;
        },
        { replace: true },
      );
    }
  }, [isLoading, isContentRestricted, rawTab, setSearchParams]);

  // Soft-replace UUID in URL with canonical slug if available
  useEffect(() => {
    const courseSlug = (data?.course as { slug?: string | null } | undefined)?.slug;
    if (courseSlug && routeCourseId && routeCourseId !== courseSlug) {
      navigate(`/courses/${courseSlug}${location.search}`, { replace: true });
    }
  }, [data?.course, routeCourseId, location.search, navigate]);

  // Review queue query for badge count (only polled if generation is permitted and course is not restricted official)
  const reviewQueueQuery = useQuery({
    queryKey: ["review-queue", courseOrganizationId, canonicalCourseId],
    queryFn: () => reviewApi.getReviewQueue(courseOrganizationId!, canonicalCourseId!),
    enabled: !!courseOrganizationId && !!canonicalCourseId && isGenerationPermitted && !isOfficialCourseRestricted,
    refetchInterval: 5000,
  });
  const pendingReviewCount = reviewQueueQuery.data?.pending?.length ?? 0;
  const isCourseLocked = Boolean(data?.course?.locked || (data?.access && !data.access.granted));

  // Track which module is open in the syllabus (single-open accordion; default closed on mount/reload)
  const [openModuleId, setOpenModuleId] = useState<string | null>(null);
  // Track the currently selected lesson
  const [selectedLessonId, setSelectedLessonId] = useState<string | null>(null);
  // Track unified syllabus drawer open state (Mobile, Tablet & Desktop)
  const [isCurriculumDrawerOpen, setIsCurriculumDrawerOpen] = useState(false);
  // Track course share modal open state
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);

  // Official published course per-module Protected AVANA Pack export state
  const genApi = useMemo(() => createGenerationApi(apiClient), [apiClient]);
  const courseStatus = (data?.course as { status?: string } | undefined)?.status;
  const hasValidNonPreviewCourseAccess = Boolean(
    data?.access?.granted && data.access.reason !== "free_preview",
  );
  const canExportOfficialModulePack =
    isOfficial && courseStatus === "published" && hasValidNonPreviewCourseAccess;

  const [packTargetModule, setPackTargetModule] = useState<{
    id: string;
    title: string;
  } | null>(null);
  const [selectedPackTypes, setSelectedPackTypes] = useState<AvanaPackSectionKey[]>([]);
  const protectedIdempotencyKeyRef = useRef<string | null>(null);
  const [isExportingPack, setIsExportingPack] = useState(false);
  const isExportingPackRef = useRef(false);
  const [packExportError, setPackExportError] = useState<string | null>(null);
  const [packExportSuccess, setPackExportSuccess] = useState<string | null>(null);

  const resetModulePackSensitiveState = useCallback(() => {
    protectedIdempotencyKeyRef.current = null;
  }, []);

  const modulePackStatusQuery = useQuery({
    queryKey: ["official-module-pack-status", canonicalCourseId, packTargetModule?.id],
    queryFn: () =>
      genApi.getOfficialModulePackStatus(canonicalCourseId!, packTargetModule!.id),
    enabled: Boolean(
      canExportOfficialModulePack && canonicalCourseId && packTargetModule?.id,
    ),
  });

  const modulePackOptions = useMemo<AvanaPackSectionOption[]>(() => {
    const sections = modulePackStatusQuery.data?.sections;
    return [
      {
        key: "lesson",
        label: "درسنامه",
        description: "تمام جلسات منتشرشده این فصل به ترتیب سرفصل",
        ready: Boolean(sections?.lesson?.ready),
      },
      {
        key: "flashcard",
        label: "فلش‌کارت",
        description: "کارت‌های پرسش و پاسخ منتشرشده این فصل",
        ready: Boolean(sections?.flashcard?.ready),
      },
      {
        key: "quiz",
        label: "آزمون",
        description: "سؤالات منتشرشده مرتبط با این فصل",
        ready: Boolean(sections?.quiz?.ready),
      },
      {
        key: "review_summary",
        label: "خلاصه مرور",
        description: "جمع‌بندی رسمی و تأییدشده فصل",
        ready: Boolean(sections?.review_summary?.ready),
      },
      {
        key: "mind_map",
        label: "نقشه ذهنی (MindMap)",
        description: "نمودار تعاملی تأییدشده مفاهیم کلیدی فصل",
        ready: Boolean(sections?.mind_map?.ready),
      },
    ];
  }, [modulePackStatusQuery.data]);

  const readyModulePackKeys = useMemo(
    () => modulePackOptions.filter((o) => o.ready).map((o) => o.key),
    [modulePackOptions],
  );
  const readyModulePackSignature = readyModulePackKeys.join(",");

  useEffect(() => {
    setPackExportSuccess(null);
  }, [canonicalCourseId]);

  useEffect(() => {
    if (!packTargetModule) return;
    setSelectedPackTypes(readyModulePackKeys);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [packTargetModule?.id, readyModulePackSignature]);

  const handleOpenModulePackModal = useCallback((mod: ModuleData) => {
    const displayTitle = isFilenameLike(mod.title)
      ? cleanEducationalTitle(mod.title, "فصل آموزشی")
      : mod.title;
    setPackExportError(null);
    setPackExportSuccess(null);
    setSelectedPackTypes([]);
    resetModulePackSensitiveState();
    setPackTargetModule({ id: mod.id, title: displayTitle });
  }, [resetModulePackSensitiveState]);

  const handleToggleModulePackType = useCallback(
    (key: AvanaPackSectionKey) => {
      const opt = modulePackOptions.find((o) => o.key === key);
      if (!opt?.ready) return;
      protectedIdempotencyKeyRef.current = null;
      setSelectedPackTypes((prev) =>
        prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
      );
    },
    [modulePackOptions],
  );

  const handleSelectAllReadyModulePackTypes = useCallback(() => {
    protectedIdempotencyKeyRef.current = null;
    setSelectedPackTypes(readyModulePackKeys);
  }, [readyModulePackKeys]);

  const handleConfirmOfficialModulePackExport = useCallback(async () => {
    if (
      !canonicalCourseId ||
      !packTargetModule ||
      isExportingPackRef.current ||
      selectedPackTypes.length === 0
    ) {
      return;
    }
    isExportingPackRef.current = true;
    setPackExportError(null);
    setPackExportSuccess(null);
    setIsExportingPack(true);
    try {
      if (!protectedIdempotencyKeyRef.current) {
        protectedIdempotencyKeyRef.current = generateUUID();
      }
      const result = await genApi.exportOfficialModuleProtectedAvanaPack(
        canonicalCourseId,
        packTargetModule.id,
        {
          types: selectedPackTypes,
          idempotencyKey: protectedIdempotencyKeyRef.current,
        },
      );
      const fallbackName = sanitizeFilename(
        `${packTargetModule.title}-protected`,
        "avana-pack-protected.html",
        "avana-pack-protected",
      );
      downloadBlob(result.blob, result.filename || fallbackName);
      resetModulePackSensitiveState();
      setPackTargetModule(null);
      setIsCurriculumDrawerOpen(false);
      setPackExportSuccess(
        `بسته محافظت‌شده (Protected Pack) «${packTargetModule.title}» با موفقیت دانلود شد. برای فعال‌سازی روی یک دستگاه، از طریق حساب کاربری آوانا وارد صفحه فعال‌سازی شوید و پس از آن در Pack Viewer به‌صورت آفلاین مطالعه کنید.`,
      );
    } catch (err: unknown) {
      setPackExportError(
        getUserFriendlyErrorMessage(
          err,
          "خطا در دریافت بسته محافظت‌شده این فصل رخ داد.",
        ),
      );
    } finally {
      isExportingPackRef.current = false;
      setIsExportingPack(false);
    }
  }, [
    canonicalCourseId,
    genApi,
    packTargetModule,
    resetModulePackSensitiveState,
    selectedPackTypes,
  ]);

  // Handler for single-open chapter accordion:
  // Clicking an unopened chapter closes any previous chapter and opens the new one.
  // Clicking the currently open chapter closes it (no chapters open).
  const handleToggleModule = (moduleId: string) => {
    setOpenModuleId((current) => (current === moduleId ? null : moduleId));
  };

  // Close curriculum drawer on Escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isCurriculumDrawerOpen) {
        setIsCurriculumDrawerOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isCurriculumDrawerOpen]);

  // Lock body scroll when curriculum drawer is open
  useEffect(() => {
    if (!isCurriculumDrawerOpen || typeof document === "undefined") return;

    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      document.body.style.overflow = originalOverflow;
    };
  }, [isCurriculumDrawerOpen]);

  const rawLessonId = searchParams.get("lessonId");

  // Reset open chapter accordion when switching courses
  useEffect(() => {
    setOpenModuleId(null);
  }, [courseId]);

  // Keep auxiliary local storage updated for fast instant load
  useEffect(() => {
    if (selectedLessonId && courseId && typeof window !== "undefined" && window.localStorage) {
      try {
        const localKey = `avana:last_lesson:${user?.id ?? "guest"}:${courseId}`;
        window.localStorage.setItem(localKey, selectedLessonId);
      } catch {
        // Ignore quota/private mode errors
      }
    }
  }, [selectedLessonId, courseId, user?.id]);

  useEffect(() => {
    if (!data) return;

    // 1. Priority 1: Direct lesson navigation from deep links (?lessonId=...)
    if (rawLessonId) {
      const targetModule = data.modules.find((module) =>
        module.lessons.some((lesson) => lesson.id === rawLessonId),
      );
      if (targetModule) {
        setSelectedLessonId(rawLessonId);
        return;
      }
    }

    // If an existing valid selection is already held in state, preserve it across re-renders
    const currentSelectionValid = data.modules.some((module) =>
      module.lessons.some((lesson) => lesson.id === selectedLessonId),
    );
    if (currentSelectionValid) {
      return;
    }

    // 2. Priority 2: Resume study from last position saved on server
    const serverLastLessonId = data.progress.last_studied_lesson_id;
    if (serverLastLessonId) {
      const resumeModule = data.modules.find((module) =>
        module.lessons.some((lesson) => lesson.id === serverLastLessonId),
      );
      if (resumeModule) {
        setSelectedLessonId(serverLastLessonId);
        return;
      }
    }

    // Auxiliary local storage resume check (if server position was not yet available)
    if (typeof window !== "undefined" && window.localStorage && courseId) {
      try {
        const localKey = `avana:last_lesson:${user?.id ?? "guest"}:${courseId}`;
        const localLessonId = window.localStorage.getItem(localKey);
        if (localLessonId) {
          const localModule = data.modules.find((module) =>
            module.lessons.some((lesson) => lesson.id === localLessonId),
          );
          if (localModule) {
            setSelectedLessonId(localLessonId);
            return;
          }
        }
      } catch {
        // Ignore local storage errors
      }
    }

    // 3. Priority 3 & 4: Fallback to first available lesson of first available module
    const firstModule = data.modules.find(
      (module) => module.lessons.length > 0,
    );
    if (firstModule && firstModule.lessons.length > 0) {
      const defaultLessonId =
        (data as any).preview?.preview_lesson_id ?? firstModule.lessons[0].id;
      setSelectedLessonId(defaultLessonId);
    }
  }, [data, rawLessonId, selectedLessonId, courseId, user?.id]);

  // --- Mutation: mark lesson as completed (optimistic UI) ---
  const completeMutation = useMutation({
    mutationFn: (lessonId: string) =>
      learningApi.markLessonComplete(canonicalCourseId || courseId!, lessonId),
    onMutate: async (lessonId: string) => {
      await queryClient.cancelQueries({
        queryKey: ["course-learning", courseId],
      });
      const previous = queryClient.getQueryData<CourseLearnResponse>([
        "course-learning",
        courseId,
      ]);
      if (previous) {
        const lessonWasCompleted = previous.modules.some((module) =>
          module.lessons.some(
            (lesson) => lesson.id === lessonId && lesson.completed,
          ),
        );
        const completedLessons = lessonWasCompleted
          ? previous.progress.completed_lessons
          : previous.progress.completed_lessons + 1;
        const updated: CourseLearnResponse = {
          ...previous,
          modules: previous.modules.map((mod) => ({
            ...mod,
            lessons: mod.lessons.map((lesson) =>
              lesson.id === lessonId
                ? {
                    ...lesson,
                    completed: true,
                    completed_at: new Date().toISOString(),
                  }
                : lesson,
            ),
          })),
          progress: {
            ...previous.progress,
            completed_lessons: completedLessons,
            progress_percent:
              previous.progress.total_lessons > 0
                ? Math.round(
                    (completedLessons / previous.progress.total_lessons) * 100,
                  )
                : 0,
          },
        };
        queryClient.setQueryData(["course-learning", courseId], updated);
      }
      return { previous };
    },
    onError: (_err: Error, _lessonId: string, context) => {
      if (context?.previous) {
        queryClient.setQueryData(
          ["course-learning", courseId],
          context.previous,
        );
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({
        queryKey: ["course-learning", courseId],
      });
      if (canonicalCourseId && canonicalCourseId !== courseId) {
        void queryClient.invalidateQueries({
          queryKey: ["course-learning", canonicalCourseId],
        });
      }
      void queryClient.invalidateQueries({
        queryKey: ["flashcards-queue"],
      });
      if (effectiveOrganizationId) {
        if (canonicalCourseId) {
          void queryClient.invalidateQueries({
            queryKey: ["study-analytics", effectiveOrganizationId, canonicalCourseId],
          });
          void queryClient.invalidateQueries({
            queryKey: ["study-recommendations", effectiveOrganizationId, canonicalCourseId],
          });
        }
        if (courseId && courseId !== canonicalCourseId) {
          void queryClient.invalidateQueries({
            queryKey: ["study-analytics", effectiveOrganizationId, courseId],
          });
          void queryClient.invalidateQueries({
            queryKey: ["study-recommendations", effectiveOrganizationId, courseId],
          });
        }
      }
    },
  });

  const setTab = (tab: LearningTab) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (tab === "lessons") {
        next.delete("tab");
      } else {
        next.set("tab", tab);
      }
      return next;
    });
  };

  const handleSelectChapter = useCallback(
    (chapterId: string) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (next.get("chapterId") === chapterId) return prev;
          next.set("chapterId", chapterId);
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const handleSelectSummaryTab = useCallback(
    (subTab: SummaryTab) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (next.get("summaryTab") === subTab) return prev;
          if (subTab === "official") {
            next.delete("summaryTab");
          } else {
            next.set("summaryTab", subTab);
          }
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  // Clean up stale chapterId on course change once new course data arrives if chapter does not belong to new course
  useEffect(() => {
    if (!data || !rawChapterId) return;
    const isValidForNewCourse = (data.modules || []).some(
      (m) => m.id === rawChapterId || m.document_id === rawChapterId,
    );
    if (!isValidForNewCourse) {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.delete("chapterId");
          return next;
        },
        { replace: true },
      );
    }
  }, [courseId, data, rawChapterId, setSearchParams]);

  // Track active educational study time for lessons
  useStudySessionTracker({
    activityType: "lesson",
    courseId: canonicalCourseId,
    lessonId: selectedLessonId,
    enabled: effectiveActiveTab === "lessons" && Boolean(selectedLessonId) && Boolean(canonicalCourseId),
  });

  // Loading state
  if (isLoading || (orgQuery.isLoading && !courseId?.includes("anatomy"))) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  // Error state
  if (isError || !data || !organization) {
    const apiError = error instanceof ApiError ? error : null;
    const errorCode = apiError?.code ?? "";
    const errorStatus = apiError?.statusCode ?? 0;
    const errorMsg = error instanceof Error ? error.message : "";
    const isNotFound =
      errorCode === "not_found" ||
      errorStatus === 404 ||
      (!apiError &&
        (errorMsg.includes("not_found") ||
          errorMsg.includes("یافت نشد") ||
          errorMsg.includes("404")));
    const isForbidden =
      errorCode === "forbidden" ||
      errorStatus === 403 ||
      (!apiError &&
        (errorMsg.includes("forbidden") || errorMsg.includes("403")));

    return (
      <div className="max-w-xl mx-auto py-12">
        <ErrorView
          compact={true}
          type={isNotFound ? "404" : isForbidden ? "forbidden" : "general"}
          statusCode={isNotFound ? "۴۰۴" : isForbidden ? "۴۰۳" : undefined}
          title={
            isNotFound
              ? "دوره مورد نظر پیدا نشد"
              : isForbidden
                ? "دسترسی به این دوره محدود است"
                : "خطا در بارگذاری محتوای دوره"
          }
          description={
            isNotFound
              ? "این دوره ممکن است منتشر نشده یا حذف شده باشد، یا آدرس وارد شده نادرست باشد."
              : isForbidden
                ? "حساب کاربری شما اجازه دسترسی به این دوره را ندارد."
                : "خطایی در دریافت اطلاعات دوره رخ داد. لطفاً دوباره تلاش کنید."
          }
          primaryAction={{
            label: "تلاش مجدد",
            onClick: () => {
              void refetch();
              void orgQuery.refetch();
            },
          }}
          secondaryAction={{
            label: "بازگشت به دوره‌ها",
            href: "/courses",
          }}
        />
      </div>
    );
  }

  const { course, modules, progress } = data;

  const totalLessonsCount = modules.reduce(
    (sum: number, m: ModuleData) => sum + m.lessons.length,
    0,
  );

  // Find selected lesson
  let selectedLesson: LessonData | null = null;
  let selectedModuleTitle = "";
  for (const mod of modules) {
    for (const lesson of mod.lessons) {
      if (lesson.id === selectedLessonId) {
        selectedLesson = lesson;
        selectedModuleTitle = mod.title;
        break;
      }
    }
    if (selectedLesson) break;
  }

  // Find all lessons sequentially
  const allLessons: { id: string; title: string }[] = [];
  for (const mod of modules) {
    for (const lesson of mod.lessons) {
      allLessons.push({ id: lesson.id, title: lesson.title });
    }
  }

  const currentLessonIdx = allLessons.findIndex((l) => l.id === selectedLessonId);
  const prevLessonId = currentLessonIdx > 0 ? allLessons[currentLessonIdx - 1].id : null;
  const nextLessonId =
    currentLessonIdx >= 0 && currentLessonIdx < allLessons.length - 1
      ? allLessons[currentLessonIdx + 1].id : null;

  const groups = (data.groups ?? []).slice().sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));

  function renderCurriculumNav() {
    if (modules.length === 0) {
      return (
        <div className="p-4 text-center text-xs text-[var(--color-text-muted)]">
          هنوز فصلی وجود ندارد.
        </div>
      );
    }

    if (groups.length === 0) {
      return modules.map((mod) => (
        <ModuleSection
          key={mod.id}
          module={mod}
          isExpanded={openModuleId === mod.id}
          selectedLessonId={selectedLessonId}
          onToggle={() => handleToggleModule(mod.id)}
          onSelectLesson={(lessonId: string) => {
            setSelectedLessonId(lessonId);
            setIsCurriculumDrawerOpen(false);
          }}
          onExportPack={
            canExportOfficialModulePack
              ? () => handleOpenModulePackModal(mod)
              : undefined
          }
        />
      ));
    }

    const groupMap = new Map<string, ModuleData[]>();
    for (const g of groups) {
      groupMap.set(g.id, []);
    }
    const ungrouped: ModuleData[] = [];

    for (const m of modules) {
      if (m.sub_course_group_id && groupMap.has(m.sub_course_group_id)) {
        groupMap.get(m.sub_course_group_id)!.push(m);
      } else {
        ungrouped.push(m);
      }
    }

    return (
      <div className="space-y-3">
        {groups.map((group) => {
          const groupMods = groupMap.get(group.id) || [];
          if (groupMods.length === 0) return null;
          return (
            <div
              key={group.id}
              className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-warm)]/40 p-2 space-y-1"
            >
              <div className="px-2 py-1 text-[11px] font-bold text-[var(--color-text-secondary)] flex items-center gap-1.5 border-b border-[var(--color-border)]/50 pb-1.5 mb-1.5">
                <Layers className="w-3.5 h-3.5 text-primary" />
                <span className="truncate">{group.title}</span>
              </div>
              {groupMods.map((mod) => (
                <ModuleSection
                  key={mod.id}
                  module={mod}
                  isExpanded={openModuleId === mod.id}
                  selectedLessonId={selectedLessonId}
                  onToggle={() => handleToggleModule(mod.id)}
                  onSelectLesson={(lessonId: string) => {
                    setSelectedLessonId(lessonId);
                    setIsCurriculumDrawerOpen(false);
                  }}
                  onExportPack={
                    canExportOfficialModulePack
                      ? () => handleOpenModulePackModal(mod)
                      : undefined
                  }
                />
              ))}
            </div>
          );
        })}

        {ungrouped.length > 0 && (
          <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-warm)]/20 p-2 space-y-1">
            {groups.length > 0 && (
              <div className="px-2 py-1 text-[11px] font-bold text-[var(--color-text-muted)] flex items-center gap-1.5 border-b border-[var(--color-border)]/50 pb-1.5 mb-1.5">
                <BookOpen className="w-3.5 h-3.5" />
                <span>سایر فصل‌ها</span>
              </div>
            )}
            {ungrouped.map((mod) => (
              <ModuleSection
                key={mod.id}
                module={mod}
                isExpanded={openModuleId === mod.id}
                selectedLessonId={selectedLessonId}
                onToggle={() => handleToggleModule(mod.id)}
                onSelectLesson={(lessonId: string) => {
                  setSelectedLessonId(lessonId);
                  setIsCurriculumDrawerOpen(false);
                }}
                onExportPack={
                  canExportOfficialModulePack
                    ? () => handleOpenModulePackModal(mod)
                    : undefined
                }
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Course Paywall Modal for Flashcard/Quiz preview unlocks */}
      <PaywallModal
        isOpen={isCoursePaywallOpen}
        onClose={() => setIsCoursePaywallOpen(false)}
        resourceTitle={course.title}
        resourceType="course"
        availablePurchaseOptions={(data as any).access?.availablePurchaseOptions ?? []}
      />

      {/* Back link */}
      <Link
        to="/courses"
        className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--color-text-muted)] hover:text-primary transition-colors"
      >
        <ArrowRight className="w-4 h-4" />
        <span>بازگشت به دوره‌ها</span>
      </Link>

      {/* Dynamic SEO & Open Graph for current course */}
      <CourseSEO
        title={course.title}
        subject={course.subject}
        description={(course as { description?: string }).description}
        canonicalUrl={
          isOfficial && (data?.course as { status?: string } | undefined)?.status === "published"
            ? (typeof window !== "undefined" ? `${window.location.origin}/courses/${(course as { slug?: string }).slug || course.id}` : null)
            : null
        }
        isPublic={isOfficial && (data?.course as { status?: string } | undefined)?.status === "published"}
      />

      {/* Course header with progress bar */}
      <CourseHeader
        course={course}
        progress={progress}
        access={(data as any).access}
        availablePurchaseOptions={(data as any).access?.availablePurchaseOptions}
        onShare={() => setIsShareModalOpen(true)}
        manageLink={
          canonicalCourseId && isManagerOrAdmin ? (
            <Link
              to={`/admin/courses/${canonicalCourseId}`}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-primary border border-primary/30 hover:bg-primary/10 transition-colors flex-shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>مدیریت محتوا و سرفصل‌ها</span>
            </Link>
          ) : null
        }
      />

      {/* Course Share Modal */}
      <CourseShareModal
        isOpen={isShareModalOpen}
        onClose={() => setIsShareModalOpen(false)}
        course={{
          id: (data?.course as { slug?: string | null })?.slug || canonicalCourseId || courseId!,
          title: course.title,
          subject: course.subject,
          description: (course as any).description,
          coverImage: (course as any).cover_image,
        }}
      />

      {/* Library Publication Request & Status Banner for user-owned courses */}
      {!Boolean((course as any)?.isOfficial || (course as any)?.is_official) && canonicalCourseId && (
        <CoursePublicationBanner
          organizationId={((data?.course as any)?.organization_id) || organization.id}
          courseId={canonicalCourseId}
          courseTitle={course.title}
          courseDescription={(course as any).description}
          courseSubject={course.subject}
          isOfficial={Boolean((course as any)?.isOfficial || (course as any)?.is_official)}
          canEdit={canEditCourse}
        />
      )}

      {/* Primary Study Navigation Tabs */}
      <div
        role="tablist"
        aria-label="بخش‌های آموزشی دوره"
        className="flex items-center gap-2 border-b border-[var(--color-border)] pb-2 overflow-x-auto"
      >
        <TabButton
          icon={BookOpen}
          label="درس‌ها"
          active={effectiveActiveTab === "lessons"}
          onClick={() => setTab("lessons")}
        />
        <TabButton
          icon={Zap}
          label="خلاصه مروری"
          active={effectiveActiveTab === "review_summary"}
          onClick={() => setTab("review_summary")}
        />
        <TabButton
          icon={Layers}
          label="فلش‌کارت‌ها"
          active={effectiveActiveTab === "flashcards"}
          onClick={() => setTab("flashcards")}
        />
        <TabButton
          icon={HelpCircle}
          label="آزمون‌ها"
          active={effectiveActiveTab === "quizzes"}
          onClick={() => setTab("quizzes")}
        />
        {canEditCourse && (
          <TabButton
            icon={UploadCloud}
            label="منابع و اسناد (PDF)"
            badge={!isGenerationPermitted ? "به‌زودی" : undefined}
            active={effectiveActiveTab === "documents"}
            onClick={() => {
              if (!isGenerationPermitted) {
                setIsComingSoonOpen(true);
                return;
              }
              setTab("documents");
            }}
          />
        )}
        {canEditCourse && (
          <TabButton
            icon={Sparkles}
            label={
              !isGenerationPermitted
                ? "صف بررسی محتوا"
                : pendingReviewCount > 0
                  ? `صف بررسی محتوا (${toPersianDigits(pendingReviewCount)})`
                  : "صف بررسی محتوا (AI)"
            }
            badge={!isGenerationPermitted ? "به‌زودی" : undefined}
            active={effectiveActiveTab === "review"}
            onClick={() => {
              if (!isGenerationPermitted) {
                setIsComingSoonOpen(true);
                return;
              }
              setTab("review");
            }}
          />
        )}
      </div>

      {/* Tab Content */}
      <AppErrorBoundary compact={true}>
        {effectiveActiveTab === "review_summary" && (
        <CourseReviewSummaryView
          key={canonicalCourseId || courseId}
          organizationId={data?.course?.organization_id || organization.id}
          courseId={canonicalCourseId!}
          modules={data?.modules}
          previewDocumentId={data?.preview?.preview_document_id}
          isPreview={isCourseLocked}
          isOfficial={isOfficial}
          isManagerOrAdmin={isManagerOrAdmin}
          selectedChapterId={rawChapterId}
          onSelectChapter={handleSelectChapter}
          activeSummaryTab={effectiveSummaryTab}
          onSelectSummaryTab={handleSelectSummaryTab}
          onUnlock={() => setIsCoursePaywallOpen(true)}
          onNavigateToFlashcards={() => setTab("flashcards")}
          onNavigateToQuiz={() => setTab("quizzes")}
        />
      )}

      {effectiveActiveTab === "flashcards" && (
        <div className="space-y-6">
          <div className="flex items-center justify-between bg-[var(--color-surface)] p-4 rounded-2xl border border-[var(--color-border)]">
            <span className="text-xs text-[var(--color-text-muted)]">
              می‌خواهید هدف مطالعه را تغییر داده یا سرفصل‌های خاصی را برای شب امتحان تیک بزنید؟
            </span>
            <Link
              to={`/flashcards?courses=${canonicalCourseId}`}
              className="px-4 py-2 bg-primary/10 hover:bg-primary/20 text-primary rounded-xl text-xs font-bold transition-all flex items-center gap-1.5"
            >
              <span>تنظیم هدف مطالعه و انتخاب سرفصل‌ها</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          <FlashcardExperience
            organizationId={data?.course?.organization_id || organization.id}
            courseId={canonicalCourseId!}
            onBack={() => setTab("lessons")}
            isPreview={isCourseLocked}
            onUnlock={() => setIsCoursePaywallOpen(true)}
          />
        </div>
      )}

      {effectiveActiveTab === "quizzes" && (
        <QuizListView
          organizationId={data?.course?.organization_id || organization.id}
          courseId={canonicalCourseId!}
          initialQuizId={searchParams.get("quizId")}
          isPreview={isCourseLocked}
          onUnlock={() => setIsCoursePaywallOpen(true)}
        />
      )}

      {effectiveActiveTab === "analytics" && (
        <StudyAnalyticsView
          organizationId={effectiveOrganizationId || organization.id}
          courseId={canonicalCourseId!}
          onNavigateToTab={(t) => setTab(t)}
        />
      )}

      {effectiveActiveTab === "documents" && !isOfficialCourseRestricted && (
        isGenerationPermitted ? (
          courseOrganizationId ? (
            <CourseDocumentsView
              organizationId={courseOrganizationId}
              courseId={canonicalCourseId!}
              onNavigateToReview={() => setTab("review")}
              isActiveTab={effectiveActiveTab === "documents"}
            />
          ) : (
            <div
              data-testid="course-org-missing-state"
              className="bg-[var(--color-surface)] rounded-3xl border border-[var(--color-border)] p-10 text-center space-y-3 shadow-sm"
              dir="rtl"
            >
              <p className="text-sm font-bold text-[var(--color-text)]">
                شناسه سازمان این دوره در دسترس نیست
              </p>
              <p className="text-xs text-[var(--color-text-muted)]">
                برای جلوگیری از ارسال درخواست به سازمان اشتباه، بارگذاری اسناد متوقف شد. لطفاً صفحه را مجدداً بارگذاری کنید.
              </p>
              <div className="pt-1">
                <Button variant="outline" size="sm" onClick={() => void refetch()}>
                  تلاش مجدد
                </Button>
              </div>
            </div>
          )
        ) : (
          <div className="bg-[var(--color-surface)] rounded-3xl border border-[var(--color-border)] p-12 text-center space-y-4 shadow-sm" dir="rtl">
            <div className="w-16 h-16 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-500 flex items-center justify-center mx-auto shadow-inner">
              <Clock className="w-8 h-8" />
            </div>
            <div className="space-y-2 max-w-md mx-auto">
              <div className="flex items-center justify-center gap-2">
                <h3 className="text-base font-bold text-[var(--color-text)]">
                  اسناد و منابع (به‌زودی)
                </h3>
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30">
                  به‌زودی
                </span>
              </div>
              <p className="text-xs text-[var(--color-text-muted)] leading-relaxed">
                قابلیت تولید محتوای هوشمند به‌زودی در آوانا فعال خواهد شد. بارگذاری اسناد و استخراج خودکار سرفصل‌ها در فاز بعدی در دسترس قرار می‌گیرد.
              </p>
            </div>
            <div className="pt-2 flex items-center justify-center gap-3">
              <Button
                variant="outline"
                size="md"
                onClick={() => setTab("lessons")}
              >
                بازگشت به درس‌های دوره
              </Button>
              <Button
                variant="primary"
                size="md"
                onClick={() => setIsComingSoonOpen(true)}
              >
                اطلاعات بیشتر
              </Button>
            </div>
          </div>
        )
      )}

      {effectiveActiveTab === "review" && !isOfficialCourseRestricted && (
        isGenerationPermitted ? (
          <div className="space-y-6">
            <div className="bg-[var(--color-surface)] p-6 rounded-card border border-[var(--color-border)] shadow-sm space-y-1">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-button bg-secondary/30 text-primary text-xs font-bold">
                <Sparkles className="w-4 h-4" />
                <span>بررسی و تایید پیش‌نویس‌های هوش مصنوعی</span>
              </div>
              <h2 className="text-lg font-bold text-[var(--color-text)]">
                صف بررسی و انتشار محتوای تولیدشده
              </h2>
              <p className="text-xs text-[var(--color-text-muted)]">
                پیش‌نویس درس‌ها، فلش‌کارت‌ها و آزمون‌های استخراج‌شده از منابع درسی را بررسی، ویرایش یا تایید کنید.
              </p>
            </div>

            {courseOrganizationId ? (
              <ReviewQueueList
                organizationId={courseOrganizationId}
                courseId={canonicalCourseId!}
              />
            ) : (
              <div
                data-testid="review-org-missing-state"
                className="bg-[var(--color-surface)] rounded-2xl border border-[var(--color-border)] p-8 text-center text-xs text-[var(--color-text-muted)]"
              >
                شناسه سازمان این دوره در دسترس نیست. لطفاً صفحه را مجدداً بارگذاری کنید.
              </div>
            )}
          </div>
        ) : (
          <div className="bg-[var(--color-surface)] rounded-3xl border border-[var(--color-border)] p-12 text-center space-y-4 shadow-sm" dir="rtl">
            <div className="w-16 h-16 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-500 flex items-center justify-center mx-auto shadow-inner">
              <Clock className="w-8 h-8" />
            </div>
            <div className="space-y-2 max-w-md mx-auto">
              <div className="flex items-center justify-center gap-2">
                <h3 className="text-base font-bold text-[var(--color-text)]">
                  صف بازبینی محتوا (به‌زودی)
                </h3>
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30">
                  به‌زودی
                </span>
              </div>
              <p className="text-xs text-[var(--color-text-muted)] leading-relaxed">
                قابلیت تولید محتوای هوشمند به‌زودی در آوانا فعال خواهد شد. محیط بازبینی پیش‌نویس‌های هوش مصنوعی در حال حاضر برای کاربران عادی غیرفعال است.
              </p>
            </div>
            <div className="pt-2 flex items-center justify-center gap-3">
              <Button
                variant="outline"
                size="md"
                onClick={() => setTab("lessons")}
              >
                بازگشت به درس‌های دوره
              </Button>
              <Button
                variant="primary"
                size="md"
                onClick={() => setIsComingSoonOpen(true)}
              >
                اطلاعات بیشتر
              </Button>
            </div>
          </div>
        )
      )}

      {effectiveActiveTab === "lessons" && (
        <div>
          <SubscriptionBanner className="mb-6" />
          {totalLessonsCount === 0 ? (
            <div className="w-full">
              <div className="bg-[var(--color-surface)] rounded-card border border-[var(--color-border)] p-10 text-center space-y-4 shadow-sm">
                <div className="w-16 h-16 rounded-button bg-primary/10 text-primary border border-primary/20 flex items-center justify-center mx-auto shadow-inner">
                  <BookOpen className="w-8 h-8" />
                </div>
                <div className="space-y-1.5 max-w-md mx-auto">
                  <h3 className="text-lg font-bold text-[var(--color-text)]">
                    {isOfficialCourseRestricted
                      ? "هنوز محتوایی در این دوره منتشر نشده است"
                      : "هنوز محتوایی به این دوره اضافه نشده است"}
                  </h3>
                  <p className="text-xs text-[var(--color-text-muted)] leading-relaxed">
                    {isOfficialCourseRestricted
                      ? "محتوای آموزشی این دوره به زودی منتشر خواهد شد."
                      : "این دوره هنوز محتوای آموزشی ندارد. برای شروع، اولین فایل PDF آموزشی خود را اضافه کنید."}
                  </p>
                </div>
                {!isOfficialCourseRestricted && (
                  <div className="pt-2">
                    <Button
                      variant="primary"
                      size="lg"
                      onClick={() => {
                        if (!isGenerationPermitted) {
                          setIsComingSoonOpen(true);
                          return;
                        }
                        setTab("documents");
                      }}
                      leftIcon={<UploadCloud className="w-4 h-4" />}
                    >
                      {!isGenerationPermitted ? "افزودن فایل PDF (به‌زودی)" : "افزودن فایل PDF"}
                    </Button>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="w-full">
              {/* Unified Responsive Syllabus Drawer (Mobile, Tablet & Desktop) */}
              {isCurriculumDrawerOpen && typeof document !== "undefined" && createPortal(
                <div className="relative z-[60]" dir="rtl">
                  {/* Backdrop covering full screen and header */}
                  <div
                    data-testid="curriculum-backdrop"
                    className="fixed inset-0 z-[60] bg-[#0d1719]/50 backdrop-blur-xs transition-opacity duration-200 animate-in fade-in"
                    onClick={() => setIsCurriculumDrawerOpen(false)}
                    aria-hidden="true"
                  />
                  {/* Drawer Panel — 576px width on desktop (additional 20% wider than 480px) */}
                  <aside
                    className="fixed inset-y-0 start-0 z-[70] w-[88vw] sm:w-[480px] md:w-[576px] max-w-[576px] bg-[var(--color-surface)] border-inline-end border-[var(--color-border)] shadow-[0_8px_32px_rgba(0,0,0,0.12)] p-4 sm:p-5 flex flex-col animate-in rtl:slide-in-from-right ltr:slide-in-from-left duration-200"
                    aria-label="سرفصل‌های دوره"
                    role="dialog"
                    aria-modal="true"
                  >
                    <div className="flex items-center justify-between pb-3.5 border-b border-[var(--color-border)]">
                      <div className="flex items-center gap-2">
                        <h2 className="font-bold text-sm sm:text-base text-[var(--color-text)]">
                          سرفصل‌های دوره
                        </h2>
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-primary/10 text-primary border border-primary/20">
                          {toPersianDigits(totalLessonsCount)} درس
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setIsCurriculumDrawerOpen(false)}
                        className="p-1.5 rounded-xl text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-warm)] transition-colors cursor-pointer"
                        aria-label="بستن منوی سرفصل‌ها"
                        title="بستن منوی سرفصل‌ها"
                      >
                        <X className="w-5 h-5" />
                      </button>
                    </div>
                    <nav className="py-3 space-y-2 overflow-y-auto flex-1 custom-scrollbar">
                      {renderCurriculumNav()}
                    </nav>
                  </aside>
                </div>,
                document.body,
              )}

              {/* Main content: Lesson viewer with full width focus */}
              <main className="w-full">
                {selectedLesson ? (
                  <LessonViewer
                    lesson={selectedLesson}
                    moduleTitle={selectedModuleTitle}
                    courseTitle={course.title}
                    courseId={canonicalCourseId!}
                    coursePurchaseOptions={(data as any).access?.availablePurchaseOptions}
                    onComplete={() => completeMutation.mutate(selectedLesson.id)}
                    isCompleting={completeMutation.isPending}
                    isError={completeMutation.isError}
                    errorMessage={completeMutation.error?.message}
                    prevLessonId={prevLessonId}
                    nextLessonId={nextLessonId}
                    onSelectLesson={setSelectedLessonId}
                    onOpenCurriculumDrawer={() => setIsCurriculumDrawerOpen(true)}
                  />
                ) : (
                  <div className="bg-[var(--color-surface)] rounded-3xl border border-[var(--color-border)] p-12 text-center">
                    <BookOpen className="w-12 h-12 text-[var(--color-text-muted)] mx-auto mb-4" />
                    <h2 className="text-lg font-bold text-[var(--color-text)]">
                      یک درس را انتخاب کنید
                    </h2>
                    <p className="text-xs text-[var(--color-text-muted)] mt-1">
                      برای شروع یادگیری، یک درس را از فهرست کناری انتخاب کنید.
                    </p>
                  </div>
                )}
              </main>
            </div>
          )}
        </div>
      )}
      </AppErrorBoundary>
      <ComingSoonGenerationModal
        isOpen={isComingSoonOpen}
        onClose={() => setIsComingSoonOpen(false)}
      />

      {packExportSuccess &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            data-testid="official-module-pack-success"
            role="status"
            aria-live="polite"
            dir="rtl"
            className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] md:bottom-4 left-4 right-4 sm:right-auto sm:max-w-md z-[95] flex flex-col gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800 shadow-lg dark:border-emerald-800/60 dark:bg-emerald-950/90 dark:text-emerald-200"
          >
            <div className="flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
              <span className="font-bold leading-relaxed flex-1">{packExportSuccess}</span>
              <button
                type="button"
                onClick={() => setPackExportSuccess(null)}
                className="p-1 rounded-lg hover:bg-emerald-100 dark:hover:bg-emerald-900/50 transition-colors shrink-0"
                aria-label="بستن پیام"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-3 pr-6 text-[11px] font-bold">
              <Link
                to="/protected-pack/activate"
                className="text-emerald-900 dark:text-emerald-100 underline underline-offset-2 hover:opacity-80"
              >
                فعال‌سازی بسته محافظت‌شده
              </Link>
              <Link
                to="/account/protected-packs"
                className="text-emerald-800 dark:text-emerald-300 hover:underline"
              >
                بسته‌های محافظت‌شده من
              </Link>
            </div>
          </div>,
          document.body,
        )}

      {canExportOfficialModulePack && (
        <AvanaPackExportModal
          isOpen={Boolean(packTargetModule)}
          onClose={() => {
            if (!isExportingPack) {
              setPackExportError(null);
              resetModulePackSensitiveState();
              setPackTargetModule(null);
            }
          }}
          documentName={packTargetModule?.title ?? ""}
          options={modulePackOptions}
          selectedTypes={selectedPackTypes}
          onToggleType={handleToggleModulePackType}
          onSelectAllReady={handleSelectAllReadyModulePackTypes}
          onConfirmExport={() => void handleConfirmOfficialModulePackExport()}
          isLoadingStatus={modulePackStatusQuery.isLoading}
          isStatusError={modulePackStatusQuery.isError}
          statusErrorMessage={
            modulePackStatusQuery.isError
              ? getUserFriendlyErrorMessage(
                  modulePackStatusQuery.error,
                  "خطا در دریافت وضعیت محتوای آماده این فصل.",
                )
              : null
          }
          onRetryStatus={() => void modulePackStatusQuery.refetch()}
          isExporting={isExportingPack}
          exportError={packExportError}
          exportMode="protected"
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tab Button Component
// ---------------------------------------------------------------------------

function TabButton({
  icon: Icon,
  label,
  badge,
  active,
  onClick,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  badge?: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`flex items-center gap-2 px-4 py-2.5 rounded-button text-xs font-bold transition-all whitespace-nowrap ${
        active
          ? "bg-primary text-white shadow-sm"
          : "text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface)]"
      }`}
    >
      <Icon className="w-4 h-4" />
      <span>{label}</span>
      {badge && (
        <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30">
          {badge}
        </span>
      )}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Course header with progress bar
// ---------------------------------------------------------------------------

export function CourseHeader({
  course,
  progress,
  access,
  availablePurchaseOptions,
  manageLink,
  onShare,
}: {
  course: CourseData;
  progress: CourseLearnResponse["progress"];
  access?: any;
  availablePurchaseOptions?: any[];
  manageLink?: React.ReactNode;
  onShare?: () => void;
}) {
  const navigate = useNavigate();
  const courseOption = availablePurchaseOptions?.find(
    (opt) => opt.type === "course",
  );
  const isCourseLocked = (course as any).locked === true || (access && access.granted === false);

  const isUpcoming = isExamUpcoming(course.exam_at);
  const examDate =
    course.exam_at && isUpcoming
      ? new Date(course.exam_at).toLocaleDateString("fa-IR", {
          month: "long",
          day: "numeric",
          year: "numeric",
        })
      : null;

  const isOfficialUpcoming = isExamUpcoming((course as any).official_exam_at);
  const officialExamDate =
    (course as any).official_exam_at && isOfficialUpcoming
      ? new Date((course as any).official_exam_at).toLocaleDateString("fa-IR", {
          month: "long",
          day: "numeric",
          year: "numeric",
        })
      : null;

  return (
    <div className="bg-[var(--color-surface)] rounded-card border border-[var(--color-border)] p-5 sm:p-6 shadow-sm">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-11 h-11 rounded-button bg-primary/10 text-primary border border-primary/20 flex items-center justify-center flex-shrink-0 shadow-inner">
            <BookOpen className="w-5 h-5" />
          </div>
          <div className="flex-1 min-w-0">
            <h1 className="text-base sm:text-xl font-extrabold text-[var(--color-text)] leading-snug line-clamp-2 sm:truncate">
              {course.title}
            </h1>
            <p className="text-xs text-[var(--color-text-muted)] mt-0.5">
              {course.subject ?? "دوره تخصصی"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap sm:flex-nowrap flex-shrink-0">
          {/* Course Purchase CTA for paid unpurchased courses */}
          {isCourseLocked && courseOption && courseOption.price > 0 && (
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                navigate(`/checkout/card-to-card?productId=${encodeURIComponent(courseOption.productId)}`);
              }}
              leftIcon={<ShoppingBag className="w-3.5 h-3.5" />}
              className="flex-shrink-0"
            >
              خرید کل دوره — {formatToman(courseOption.price)}
            </Button>
          )}

          {examDate ? (
            <div className="flex items-center gap-1.5 text-xs text-[var(--color-text-muted)] bg-[var(--color-surface-warm)] px-3 py-1.5 rounded-button border border-[var(--color-border)]">
              <FileText className="w-3.5 h-3.5 text-primary" />
              <span>آزمون: {examDate}</span>
            </div>
          ) : officialExamDate ? (
            <div className="flex items-center gap-1.5 text-xs text-[var(--color-text-muted)] bg-[var(--color-surface-warm)] px-3 py-1.5 rounded-button border border-[var(--color-border)]">
              <FileText className="w-3.5 h-3.5 text-primary" />
              <span>آزمون رسمی: {officialExamDate}</span>
            </div>
          ) : null}

          {onShare && (
            <Button
              variant="outline"
              size="sm"
              onClick={onShare}
              leftIcon={<Share2 className="w-3.5 h-3.5 text-primary" />}
              className="flex-shrink-0 text-xs rounded-button"
              data-testid="share-course-header-btn"
            >
              اشتراک‌گذاری دوره
            </Button>
          )}

          {manageLink}
        </div>
      </div>

      {/* Progress bar */}
      {Boolean(progress?.total_lessons && progress.total_lessons > 0) && (
        <div className="mt-4 pt-3.5 border-t border-[var(--color-border)]">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--color-text-muted)]">
              <Trophy className="w-3.5 h-3.5 text-amber-500" />
              <span>
                {formatPersianOf(progress.completed_lessons, progress.total_lessons, { suffix: "درس تکمیل شده" })}
              </span>
            </div>
            <span className="text-xs font-bold text-primary">
              {toPersianDigits(progress.progress_percent)}٪
            </span>
          </div>
          <div
            className="w-full h-2 bg-[var(--color-surface-warm)] rounded-full overflow-hidden border border-[var(--color-border)]"
            role="progressbar"
            aria-label="پیشرفت دوره"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress.progress_percent}
          >
            <div
              className="h-full bg-primary rounded-full transition-all duration-500"
              style={{ width: `${progress.progress_percent}%` }}
            />
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Module section (accordion)
// ---------------------------------------------------------------------------

function ModuleSection({
  module,
  isExpanded,
  selectedLessonId,
  onToggle,
  onSelectLesson,
  onExportPack,
}: {
  module: ModuleData;
  isExpanded: boolean;
  selectedLessonId: string | null;
  onToggle: () => void;
  onSelectLesson: (lessonId: string) => void;
  onExportPack?: () => void;
}) {
  const completedCount = module.lessons.filter((l) => l.completed).length;
  const isAllCompleted =
    module.lessons.length > 0 && completedCount === module.lessons.length;

  const displayTitle = isFilenameLike(module.title)
    ? cleanEducationalTitle(module.title, "فصل آموزشی")
    : module.title;

  const hasValidDescription =
    Boolean(module.description) &&
    !isFilenameOrPlaceholderDescription(module.description) &&
    module.description?.trim() !== module.title?.trim() &&
    module.description?.trim() !== displayTitle.trim();

  return (
    <div className="rounded-xl overflow-hidden mb-1">
      {/* Module header row (accordion toggle + optional per-module AVANA Pack action) */}
      <div
        className={`w-full flex items-center gap-1 rounded-xl transition-all ${
          isExpanded
            ? "bg-primary/10 text-primary"
            : "hover:bg-[var(--color-surface-warm)] text-[var(--color-text)]"
        }`}
      >
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={isExpanded}
          aria-label={`${isExpanded ? "بستن" : "باز کردن"} فصل ${displayTitle}`}
          className={`flex-1 min-w-0 flex items-center gap-2 px-3 py-2.5 text-right rounded-xl cursor-pointer select-none ${
            isExpanded ? "text-primary font-bold" : "text-[var(--color-text)]"
          }`}
        >
          {isExpanded ? (
            <ChevronDown className="w-4 h-4 text-primary flex-shrink-0 transition-transform duration-200" />
          ) : (
            <ChevronLeft className="w-4 h-4 text-[var(--color-text-muted)] flex-shrink-0 transition-transform duration-200" />
          )}
          <div className="flex-1 min-w-0">
            <span className="text-xs font-bold block truncate">
              {displayTitle}
            </span>
            {hasValidDescription && (
              <span className="text-[11px] text-[var(--color-text-muted)] block truncate mt-0.5">
                {module.description}
              </span>
            )}
          </div>
          {module.lessons.length > 0 && (
            <span
              className={`text-[10px] px-2 py-0.5 rounded-full flex-shrink-0 ${
                isAllCompleted
                  ? "bg-primary/15 text-primary border border-primary/25 font-bold"
                  : completedCount > 0
                    ? "bg-[var(--color-surface-warm)] text-[var(--color-text-secondary)] border border-[var(--color-border)] font-semibold"
                    : "text-[var(--color-text-muted)]"
              }`}
            >
              {formatPersianOf(completedCount, module.lessons.length)}
            </span>
          )}
        </button>

        {onExportPack && (
          <button
            type="button"
            onClick={onExportPack}
            data-testid={`module-avana-pack-button-${module.id}`}
            title="دریافت بسته محافظت‌شده (Protected Pack)"
            aria-label={`دریافت Protected Pack فصل ${displayTitle}`}
            className="me-1.5 p-1.5 rounded-lg border border-[var(--color-primary-default)]/30 bg-[var(--color-surface)] hover:bg-[var(--color-primary-default)]/10 text-[var(--color-primary-default)] flex items-center justify-center shrink-0 transition-colors cursor-pointer"
          >
            <Package className="w-4 h-4 shrink-0" />
          </button>
        )}
      </div>

      {/* Lesson list (visible when expanded) */}
      {isExpanded && (
        <div className="mr-2.5 mt-1 space-y-0.5 pb-1 pr-2.5 border-r-2 border-primary/20">
          {module.lessons.map((lesson) => (
            <LessonNavItem
              key={lesson.id}
              lesson={lesson}
              isSelected={lesson.id === selectedLessonId}
              onSelect={() => onSelectLesson(lesson.id)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Lesson nav item (sidebar)
// ---------------------------------------------------------------------------

function LessonNavItem({
  lesson,
  isSelected,
  onSelect,
}: {
  lesson: LessonData;
  isSelected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={isSelected ? "true" : undefined}
      className={`w-full flex items-center gap-2.5 px-3 py-2 text-right rounded-xl text-xs transition-all cursor-pointer select-none ${
        isSelected
          ? "bg-primary/10 text-primary font-bold border-r-3 border-primary shadow-xs"
          : "text-[var(--color-text-secondary)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-warm)]"
      }`}
    >
      {lesson.completed ? (
        <CheckCircle2
          className={`w-4 h-4 flex-shrink-0 ${
            isSelected ? "text-primary" : "text-primary/90"
          }`}
        />
      ) : (
        <span
          className={`w-2 h-2 rounded-full flex-shrink-0 transition-colors ${
            isSelected
              ? "bg-primary ring-2 ring-primary/30"
              : "border border-[var(--color-border)] bg-[var(--color-surface-warm)]"
          }`}
        />
      )}
      <span className="truncate flex-1 text-[13px] font-medium leading-snug flex items-center gap-1.5">
        <span>{lesson.title}</span>
        {(lesson as any).locked && (
          <Lock className="w-3 h-3 text-amber-500 shrink-0" />
        )}
        {lesson.is_preview && (
          <Badge variant="info" size="sm">
            پیش‌نمایش رایگان
          </Badge>
        )}
      </span>
      {lesson.estimated_minutes && (
        <span
          className={`text-[10px] flex-shrink-0 flex items-center gap-1 ${
            isSelected ? "text-primary font-semibold" : "text-[var(--color-text-muted)]"
          }`}
        >
          <Clock className="w-3 h-3" />
          <span>{toPersianDigits(lesson.estimated_minutes)} دقیقه</span>
        </span>
      )}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Lesson viewer with markdown and completion button
// ---------------------------------------------------------------------------

function LessonViewer({
  lesson,
  moduleTitle,
  courseTitle,
  courseId,
  coursePurchaseOptions,
  onComplete,
  isCompleting,
  isError,
  errorMessage,
  prevLessonId,
  nextLessonId,
  onSelectLesson,
  onOpenCurriculumDrawer,
  onOpenMobileDrawer,
  onToggleSidebar,
}: {
  lesson: LessonData;
  moduleTitle: string;
  courseTitle?: string;
  courseId?: string;
  coursePurchaseOptions?: any[];
  onComplete: () => void;
  isCompleting: boolean;
  isError: boolean;
  errorMessage?: string;
  prevLessonId: string | null;
  nextLessonId: string | null;
  onSelectLesson: (id: string) => void;
  onOpenCurriculumDrawer?: () => void;
  onOpenMobileDrawer?: () => void;
  onToggleSidebar?: () => void;
  isSidebarOpen?: boolean;
}) {
  const [isAssistantOpen, setIsAssistantOpen] = useState(false);
  const [isPaywallOpen, setIsPaywallOpen] = useState(false);
  const [assistantState, setAssistantState] = useState<QuestionMentorState>({
    messages: [],
    conversationId: null,
    isLoading: false,
    error: null,
  });
  const [pendingAssistantActions, setPendingAssistantActions] = useState<AssistantPendingAction[]>([]);

  // Reset conversation state and pending actions when switching to a different lesson
  useEffect(() => {
    setPendingAssistantActions([]);
    setAssistantState({
      messages: [],
      conversationId: null,
      isLoading: false,
      error: null,
    });
  }, [lesson.id]);

  const handleAskAvanaSelection = useCallback(
    (sel: TextSelectionData) => {
      const text = sel.selectedText?.trim();
      if (!text) return;
      setIsAssistantOpen(true);
      setPendingAssistantActions((prev) => [
        ...prev,
        {
          id: generateUUID(),
          type: "ask",
          selectedText: text,
          lessonId: lesson.id,
        },
      ]);
    },
    [lesson.id],
  );

  const handleExplainSimplySelection = useCallback(
    (sel: TextSelectionData) => {
      const text = sel.selectedText?.trim();
      if (!text) return;
      setIsAssistantOpen(true);
      setPendingAssistantActions((prev) => [
        ...prev,
        {
          id: generateUUID(),
          type: "explain",
          selectedText: text,
          lessonId: lesson.id,
        },
      ]);
    },
    [lesson.id],
  );

  const handleActionHandled = useCallback((actionId: string) => {
    setPendingAssistantActions((prev) => prev.filter((a) => a.id !== actionId));
  }, []);

  // Track desktop breakpoint (lg: 1024px) to portal AI assistant above bottom nav on mobile/tablet
  const [isDesktopLg, setIsDesktopLg] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    return window.innerWidth >= 1024;
  });

  useEffect(() => {
    if (typeof window === "undefined") return;
    const updateViewport = () => setIsDesktopLg(window.innerWidth >= 1024);
    updateViewport();
    window.addEventListener("resize", updateViewport);
    return () => window.removeEventListener("resize", updateViewport);
  }, []);

  // Lock body scroll & support Escape close on mobile/tablet (< 1024px) when assistant sheet is open
  useEffect(() => {
    if (!isAssistantOpen || typeof window === "undefined" || isDesktopLg) return;

    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsAssistantOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      document.body.style.overflow = originalOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isAssistantOpen, isDesktopLg]);

  const isLocked = (lesson as any).locked === true;

  const rawOptions: any[] =
    (lesson as any).purchase_options && (lesson as any).purchase_options.length > 0
      ? (lesson as any).purchase_options
      : (coursePurchaseOptions ?? []);

  const contentOption = rawOptions.find((opt: any) => opt.type === "content");

  return (
    <article className="bg-[var(--color-surface)] rounded-card border border-[var(--color-border)] shadow-ambient">
      {/* Paywall Modal */}
      <PaywallModal
        isOpen={isPaywallOpen}
        onClose={() => setIsPaywallOpen(false)}
        resourceTitle={lesson.title}
        resourceType="lesson"
        availablePurchaseOptions={rawOptions}
      />

      {/* Minimal Context & Actions Header Bar (Two clean non-overlapping rows on mobile, single row on sm+) */}
      <div
        data-testid="study-tools-header"
        className="sticky top-0 z-30 px-3 py-2.5 sm:px-6 sm:py-3.5 border-b border-[var(--color-border)] bg-[var(--color-surface-warm)]/95 backdrop-blur-md rounded-t-card shadow-xs transition-shadow"
      >
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-3">
          {/* Breadcrumb Context (Course > Module) */}
          <div className="flex items-center gap-1.5 sm:gap-2 text-xs text-slate-400 font-medium min-w-0 w-full sm:w-auto sm:flex-1 overflow-hidden">
            {courseTitle && (
              <span className="truncate max-w-[140px] md:max-w-[200px] hidden sm:inline">{courseTitle}</span>
            )}
            {courseTitle && moduleTitle && <span className="hidden sm:inline text-slate-600">/</span>}
            <span className="inline-block text-[11px] font-bold text-primary dark:text-teal-300 bg-primary/10 border border-primary/20 px-2 sm:px-2.5 py-1 sm:py-0.5 rounded-button truncate min-w-0 max-w-full">
              {isFilenameLike(moduleTitle) ? cleanEducationalTitle(moduleTitle, "فصل آموزشی") : moduleTitle}
            </span>
            {lesson.is_preview && (
              <Badge variant="info" size="sm" icon={<Sparkles className="w-3 h-3" />} className="shrink-0">
                پیش‌نمایش رایگان
              </Badge>
            )}
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto flex-shrink-0">
            {/* Unified Syllabus Drawer Trigger Button (Mobile, Tablet & Desktop) */}
            {(onOpenCurriculumDrawer || onOpenMobileDrawer || onToggleSidebar) && (
              <Button
                variant="tertiary"
                size="sm"
                onClick={onOpenCurriculumDrawer || onOpenMobileDrawer || onToggleSidebar}
                title="نمایش سرفصل‌های دوره"
                aria-label="نمایش سرفصل‌های دوره"
                leftIcon={<ListOrdered className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-primary" />}
                className="flex-1 sm:flex-initial min-h-[44px] sm:min-h-0 flex-shrink-0 text-xs px-3"
              >
                سرفصل‌ها
              </Button>
            )}

            {lesson.estimated_minutes && (
              <div className="hidden md:flex items-center gap-1.5 text-xs text-[var(--color-text-muted)] bg-[var(--color-surface)] px-2.5 py-1.5 rounded-button border border-[var(--color-border)] flex-shrink-0">
                <Clock className="w-3.5 h-3.5 text-primary" />
                <span>{toPersianDigits(lesson.estimated_minutes)} دقیقه</span>
              </div>
            )}

            <Button
              variant={isAssistantOpen ? "secondary-purple" : "outline"}
              size="sm"
              onClick={() => setIsAssistantOpen(!isAssistantOpen)}
              leftIcon={<Sparkles className="w-4 h-4 sm:w-3.5 sm:h-3.5" />}
              className="flex-1 sm:flex-initial min-h-[44px] sm:min-h-0 flex-shrink-0 text-xs px-3"
            >
              {isAssistantOpen ? "بستن دستیار" : "از آوانا بپرس"}
            </Button>
          </div>
        </div>
      </div>

      {/* Main Study Workspace Area: Lesson Content + Responsive Assistant Sidebar */}
      <div className="flex flex-col lg:flex-row min-w-0 items-start">
        {/* Primary Reading Column (RTL: right side) */}
        <div className="flex-1 min-w-0 w-full flex flex-col">

      {/* Free Preview Banner */}
      {(lesson as any).is_preview && (
        <div className="mx-6 sm:mx-8 lg:mx-10 mt-6 p-4 rounded-xl bg-teal-500/10 border border-teal-500/30 flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3">
            <span className="p-2 rounded-lg bg-teal-500/20 text-teal-600 dark:text-teal-400">
              <Sparkles className="w-5 h-5" />
            </span>
            <div>
              <h4 className="font-bold text-sm text-[var(--color-text)]">
                پیش‌نمایش رایگان این دوره آموزشی
              </h4>
              <p className="text-xs text-[var(--color-text-secondary)] mt-0.5">
                شما در حال مطالعه جلسه نمونه رایگان هستید. برای دسترسی به همه سرفصل‌ها و آزمون‌ها، دوره را تهیه کنید.
              </p>
            </div>
          </div>
          <Button
            variant="primary"
            size="sm"
            onClick={() => setIsPaywallOpen(true)}
            leftIcon={<Zap className="w-3.5 h-3.5 fill-current text-amber-300" />}
          >
            خرید و فعال‌سازی دوره
          </Button>
        </div>
      )}

      {/* Lesson content or Locked Paywall message */}
      {isLocked ? (
        <div className="p-6 sm:p-8 lg:p-10 flex flex-col items-center justify-center">
          <div className="w-full max-w-2xl mx-auto p-6 sm:p-8 rounded-card bg-gradient-to-r from-amber-500/10 via-indigo-500/10 to-purple-500/10 border border-amber-400/30 text-center space-y-4">
            <div>
              <span className="inline-flex items-center px-3 py-1 rounded-full bg-amber-500/15 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 border border-amber-500/30 dark:border-amber-700/50 text-xs font-semibold">
                محتوای ویژه آوانا پلاس
              </span>
            </div>
            <p className="text-base sm:text-lg font-medium text-[var(--color-text)] leading-relaxed max-w-md sm:max-w-lg mx-auto">
              این بخش از محتوای ویژه آوانا پلاس است.
            </p>
            <div className="flex items-center justify-center gap-2.5 flex-wrap pt-2">
              <Button
                variant="primary"
                size="md"
                onClick={() => setIsPaywallOpen(true)}
                leftIcon={<Zap className="w-4 h-4 fill-current text-amber-300" />}
              >
                مشاهده گزینه‌های خرید و دسترسی
              </Button>
              {contentOption && (
                <Button
                  variant="secondary"
                  size="md"
                  onClick={() => setIsPaywallOpen(true)}
                  leftIcon={<FileText className="w-4 h-4" />}
                >
                  خرید تکی درسنامه ({formatToman(contentOption.price)})
                </Button>
              )}
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="p-6 sm:p-8 lg:p-10">
            <div className="max-w-4xl mx-auto prose prose-sm sm:prose-base">
              <LessonInteractiveContent
                lessonId={lesson.id}
                courseId={courseId}
                lessonTitle={lesson.title}
                moduleTitle={moduleTitle}
                courseTitle={courseTitle}
                content={lesson.content_markdown}
                reference={lesson.reference}
                onAskAvana={handleAskAvanaSelection}
                onExplainSimply={handleExplainSimplySelection}
              />
            </div>
          </div>

          {/* Completion button */}
          <div className="px-6 pb-6 pt-2 max-w-4xl mx-auto w-full space-y-3">
            {isError && (
              <div className="p-3.5 bg-red-950/40 rounded-button border border-red-500/30 text-xs text-red-300 flex items-center gap-2 justify-center">
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                <span>خطا در ثبت وضعیت تکمیل: {errorMessage || "لطفاً دوباره تلاش کنید."}</span>
              </div>
            )}
            {lesson.completed ? (
              <div className="flex items-center justify-center gap-2.5 w-full py-3.5 rounded-button bg-primary/10 border border-primary/25 text-primary dark:text-teal-300 text-sm font-bold shadow-xs">
                <CheckCircle2 className="w-5 h-5 text-primary" />
                <span>تکمیل شده</span>
              </div>
            ) : (
              <Button
                variant="primary"
                size="lg"
                fullWidth
                onClick={onComplete}
                disabled={isCompleting}
                isLoading={isCompleting}
                leftIcon={<CheckCircle2 className="w-5 h-5" />}
              >
                ثبت به عنوان خوانده‌شده
              </Button>
            )}

            {(lesson as any).is_preview && (
              <div className="p-6 sm:p-7 rounded-2xl bg-gradient-to-br from-teal-500/15 via-indigo-500/10 to-purple-500/15 border border-teal-500/30 text-center space-y-4 shadow-sm mt-4">
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-teal-400/20 text-teal-600 dark:text-teal-300 text-xs font-bold">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>پایان جلسه نمونه رایگان</span>
                </div>
                <h4 className="text-base sm:text-lg font-bold text-[var(--color-text)]">
                  از این مبحث لذت بردید؟ کل این دوره آموزشی را آزاد کنید!
                </h4>
                <p className="text-xs sm:text-sm text-[var(--color-text-secondary)] max-w-xl mx-auto leading-relaxed">
                  با تهیه این دوره به تمام درسنامه‌های تخصصی، فلش‌کارت‌های هوشمند لایتنر، آزمون‌های آزمایشی استاندارد و دستیار هوش مصنوعی آوانا دسترسی نامحدود پیدا می‌کنید.
                </p>
                <div className="pt-2 flex items-center justify-center gap-3 flex-wrap">
                  <Button
                    variant="primary"
                    size="md"
                    onClick={() => setIsPaywallOpen(true)}
                    leftIcon={<Zap className="w-4 h-4 fill-current text-amber-300" />}
                  >
                    مشاهده گزینه‌های خرید و ثبت‌نام
                  </Button>
                </div>
              </div>
            )}
          </div>
        </>
      )}

        {/* Navigation footer */}
        <div
          className={`px-6 py-4 bg-[var(--color-surface-warm)] border-t border-[var(--color-border)] ${
            isAssistantOpen ? "rounded-b-card lg:rounded-bl-none" : "rounded-b-card"
          } flex items-center justify-between gap-4`}
        >
          {prevLessonId ? (
            <Button
              variant="tertiary"
              size="sm"
              onClick={() => onSelectLesson(prevLessonId)}
              leftIcon={<ChevronRight className="w-4 h-4" />}
            >
              درس قبلی
            </Button>
          ) : (
            <div />
          )}
          {nextLessonId ? (
            <Button
              variant="tertiary"
              size="sm"
              onClick={() => onSelectLesson(nextLessonId)}
              rightIcon={<ChevronLeft className="w-4 h-4" />}
            >
              درس بعدی
            </Button>
          ) : (
            <div />
          )}
        </div>
      </div>

      {/* Study Assistant Component: In-Flow Sticky Sidebar on Desktop (lg+), Portal Sheet on Mobile/Tablet (< lg) */}
      {isAssistantOpen && isDesktopLg && (
        <aside
          data-testid="study-assistant-sidebar"
          className="static z-10 w-[380px] xl:w-[430px] bg-[var(--color-surface-warm)]/40 border-s border-[var(--color-border)] sticky top-[65px] h-[calc(100vh-70px)] rounded-bl-card flex flex-col shrink-0"
          aria-label="دستیار هوشمند آوانا"
          role="region"
        >
          <StudyAssistantChat
            contextType="lesson"
            lessonId={lesson.id}
            courseId={courseId}
            lessonTitle={lesson.title}
            moduleTitle={moduleTitle}
            courseTitle={courseTitle}
            conversationState={assistantState}
            onConversationStateChange={setAssistantState}
            onClose={() => setIsAssistantOpen(false)}
            pendingActions={pendingAssistantActions}
            onActionHandled={handleActionHandled}
            className="h-full border-0 rounded-none shadow-none bg-transparent"
            compact
          />
        </aside>
      )}
      {isAssistantOpen && !isDesktopLg && typeof document !== "undefined" && createPortal(
        <div
          className="fixed inset-0 z-[1200] flex flex-col justify-end sm:flex-row sm:justify-start overscroll-contain"
          dir="rtl"
        >
          {/* Mobile / Tablet Backdrop (< lg) — rendered above bottom nav & header */}
          <div
            data-testid="study-assistant-backdrop"
            className="fixed inset-0 bg-[#0d1719]/55 backdrop-blur-xs transition-opacity duration-200 animate-in fade-in"
            onClick={() => setIsAssistantOpen(false)}
            aria-hidden="true"
          />

          {/* Full-height Bottom Sheet on mobile, Slide-in Drawer on tablet */}
          <aside
            data-testid="study-assistant-sidebar"
            className="relative z-10 w-full h-[92dvh] max-h-[calc(100dvh-env(safe-area-inset-top,0px))] sm:h-[100dvh] sm:w-[440px] sm:max-w-[92vw] bg-[var(--color-surface)] rounded-t-3xl sm:rounded-none shadow-2xl flex flex-col overflow-hidden animate-in slide-in-from-bottom-4 sm:rtl:slide-in-from-right sm:ltr:slide-in-from-left duration-200"
            aria-label="دستیار هوشمند آوانا"
            role="dialog"
            aria-modal="true"
          >
            {/* Mobile Sheet Grabber Handle */}
            <div className="sm:hidden flex justify-center pt-2 pb-1 bg-[var(--color-surface-warm)] shrink-0">
              <span className="w-10 h-1 rounded-full bg-[var(--color-border)]" aria-hidden="true" />
            </div>
            <StudyAssistantChat
              contextType="lesson"
              lessonId={lesson.id}
              courseId={courseId}
              lessonTitle={lesson.title}
              moduleTitle={moduleTitle}
              courseTitle={courseTitle}
              conversationState={assistantState}
              onConversationStateChange={setAssistantState}
              onClose={() => setIsAssistantOpen(false)}
              pendingActions={pendingAssistantActions}
              onActionHandled={handleActionHandled}
              className="flex-1 min-h-0 h-full border-0 rounded-none shadow-none bg-transparent"
              compact
            />
          </aside>
        </div>,
        document.body,
      )}
    </div>
    </article>
  );
}
