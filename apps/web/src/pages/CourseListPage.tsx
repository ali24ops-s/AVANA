/**
 * Course list page.
 *
 * Displays personal "My Courses" (دوره‌های من) for the current user's organization.
 * Includes initial onboarding modal for new users, "+ افزودن دوره" CTA,
 * deletion confirmation modal, and professional empty state.
 */

import { useState, useEffect, useCallback, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import {
  BookOpen,
  Loader2,
  AlertCircle,
  FileQuestion,
  Plus,
  BookPlus,
  LayoutList,
  LayoutGrid,
  ChevronLeft,
  Trash2,
  CheckCircle2,
  Lock,
  Sparkles,
  Zap,
} from "lucide-react";
import { useAuth } from "../providers/AuthProvider.js";
import { createApiClient, getApiBaseUrl } from "../lib/api/client.js";
import { createOrganizationApi } from "../lib/api/organizations.js";
import { createCourseApi } from "../lib/api/courses.js";
import { createLearningApi } from "../lib/api/learning.js";
import { getUserFriendlyErrorMessage } from "../lib/api/error-mapper.js";
import { CourseSelectionModal } from "../components/courses/CourseSelectionModal.js";
import { CourseDeleteConfirmModal } from "../components/courses/CourseDeleteConfirmModal.js";
import { CreateCourseModal } from "../components/courses/CreateCourseModal.js";
import { toPersianDigits } from "@avana/domain";
import {
  useCommerceProducts,
  useMyEntitlements,
  useMySubscription,
} from "../hooks/useCommerce.js";
import { Button, Badge } from "@avana/ui";
import { MyCourseCardAdapter, renderBidiSafeTitle } from "../components/avana/CourseCard.js";
import { formatToman, isUserSubscriptionActive } from "../components/commerce/userCommerceUtils.js";
import type { OrganizationResource, CourseResource, CourseListResponse } from "@avana/contracts";

/**
 * Normalizes legacy organization names created with appended technical user ID slices
 * (e.g. "فضای یادگیری 79bda286") to a clean user-facing title ("فضای یادگیری").
 */
export function formatWorkspaceName(name: string | undefined | null): string {
  if (!name) return "";
  if (/^فضای یادگیری\s+[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})?$/.test(name.trim())) {
    return "فضای یادگیری";
  }
  return name;
}

/**
 * Hook to fetch the first organization for the current user.
 */
function useOrganization() {
  const apiClient = createApiClient({ baseUrl: getApiBaseUrl() });
  const orgApi = createOrganizationApi(apiClient);

  return useQuery({
    queryKey: ["organizations"],
    queryFn: () => orgApi.listOrganizations(),
  });
}

/**
 * Hook to fetch all available courses for selection in an organization.
 */
function useAvailableCourses(organizationId: string | undefined) {
  const apiClient = createApiClient({ baseUrl: getApiBaseUrl() });
  const courseApi = createCourseApi(apiClient);

  return useQuery({
    queryKey: ["courses", organizationId],
    queryFn: () => courseApi.listCourses(organizationId!),
    enabled: !!organizationId,
  });
}

/**
 * Hook to fetch the user's selected / personal courses ("My Courses").
 */
function useMyCourses(organizationId: string | undefined, userId: string | undefined) {
  const apiClient = createApiClient({ baseUrl: getApiBaseUrl() });
  const courseApi = createCourseApi(apiClient);

  return useQuery({
    queryKey: ["my-courses", organizationId, userId],
    queryFn: async () => {
      const res = await courseApi.listMyCourses(organizationId!);
      return res;
    },
    enabled: !!organizationId && !!userId,
  });
}

/**
 * Hook to fetch progress summary for a specific course.
 */
function useCourseProgress(courseId: string | undefined) {
  const apiClient = createApiClient({ baseUrl: getApiBaseUrl() });
  const learningApi = createLearningApi(apiClient);

  return useQuery({
    queryKey: ["course-progress", courseId],
    queryFn: () => learningApi.getCourseProgress(courseId!),
    enabled: !!courseId,
  });
}

export function CourseListPage() {
  const { isLoading: isAuthLoading, user } = useAuth();
  const queryClient = useQueryClient();

  const orgQuery = useOrganization();
  const organization = orgQuery.data?.items?.[0] as
    OrganizationResource | undefined;

  const myCoursesQuery = useMyCourses(organization?.id, user?.id);
  const availableCoursesQuery = useAvailableCourses(organization?.id);

  // Modal and Onboarding State
  const [isSelectionModalOpen, setIsSelectionModalOpen] = useState(false);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [hasAttemptedAutoModal, setHasAttemptedAutoModal] = useState(false);
  const [courseToDelete, setCourseToDelete] = useState<CourseResource | null>(
    null,
  );
  const [viewMode, setViewMode] = useState<"list" | "grid">(() => {
    try {
      const saved = window.localStorage.getItem("avana_my_courses_view");
      return saved === "grid" ? "grid" : "list";
    } catch {
      return "list";
    }
  });

  const handleSetViewMode = (mode: "list" | "grid") => {
    setViewMode(mode);
    try {
      window.localStorage.setItem("avana_my_courses_view", mode);
    } catch {
      // ignore storage errors
    }
  };

  const navigate = useNavigate();
  const apiClient = createApiClient({ baseUrl: getApiBaseUrl() });
  const courseApi = createCourseApi(apiClient);

  // Sync courses mutation
  const syncMutation = useMutation({
    mutationFn: (courseIds: string[]) =>
      courseApi.syncMyCourses(organization!.id, courseIds),
    onSuccess: (data) => {
      if (data && organization?.id) {
        queryClient.setQueryData(
          ["my-courses", organization.id, user?.id],
          data,
        );
      }
      void queryClient.invalidateQueries({
        queryKey: ["my-courses", organization?.id],
      });
      void queryClient.invalidateQueries({
        queryKey: ["courses", organization?.id],
      });
      setIsSelectionModalOpen(false);
    },
  });

  // Delete course from my list mutation
  const deleteMutation = useMutation({
    mutationFn: (courseId: string) =>
      courseApi.removeMyCourse(organization!.id, courseId),
    onSuccess: (_, courseId) => {
      if (organization?.id) {
        queryClient.setQueryData<CourseListResponse>(
          ["my-courses", organization.id, user?.id],
          (old) => {
            if (!old) return old;
            return {
              ...old,
              items: (old.items || []).filter((c) => c.id !== courseId),
            };
          },
        );
      }
      void queryClient.invalidateQueries({
        queryKey: ["my-courses", organization?.id],
      });
      setCourseToDelete(null);
    },
  });

  const myCourses = (myCoursesQuery.data?.items as CourseResource[] | undefined) ?? [];
  const availableCourses =
    (availableCoursesQuery.data?.items as CourseResource[] | undefined) ?? [];

  const visibleSelectedCourseIds = useMemo(() => {
    const availableIdSet = new Set(availableCourses.map((c) => c.id));
    return myCourses
      .filter((c) => availableIdSet.has(c.id))
      .map((c) => c.id);
  }, [myCourses, availableCourses]);

  const resetSyncError = syncMutation.reset;
  const handleClearSyncError = useCallback(() => {
    resetSyncError();
  }, [resetSyncError]);

  const handleCloseSelectionModal = useCallback(() => {
    resetSyncError();
    setIsSelectionModalOpen(false);
  }, [resetSyncError]);

  // Auto-open modal on first visit if user has no selected courses
  useEffect(() => {
    if (
      !hasAttemptedAutoModal &&
      myCoursesQuery.isSuccess &&
      availableCoursesQuery.isSuccess
    ) {
      setHasAttemptedAutoModal(true);
      if (myCourses.length === 0 && availableCourses.length > 0) {
        setIsSelectionModalOpen(true);
      }
    }
  }, [
    hasAttemptedAutoModal,
    myCoursesQuery.isSuccess,
    availableCoursesQuery.isSuccess,
    myCourses.length,
    availableCourses.length,
  ]);

  // Global loading state
  if (isAuthLoading || orgQuery.isLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  // Error loading organization
  if (orgQuery.isError) {
    return (
      <StateCard
        icon={AlertCircle}
        title="خطا در بارگذاری سازمان"
        description="لطفاً اتصال اینترنت خود را بررسی کرده و دوباره تلاش کنید."
        action={
          <Button
            variant="primary"
            size="sm"
            onClick={() => void orgQuery.refetch()}
          >
            تلاش مجدد
          </Button>
        }
      />
    );
  }

  // No organization found
  if (!organization) {
    return (
      <StateCard
        icon={FileQuestion}
        title="سازمانی یافت نشد"
        description="شما هنوز عضو هیچ سازمان آموزشی نشده‌اید."
        action={
          <Button
            variant="primary"
            size="sm"
            onClick={() => void orgQuery.refetch()}
          >
            تازه‌سازی
          </Button>
        }
      />
    );
  }

  // Courses loading
  if (myCoursesQuery.isLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  // Courses load error
  if (myCoursesQuery.isError) {
    return (
      <StateCard
        icon={AlertCircle}
        title="خطا در بارگذاری دوره‌ها"
        description={
          myCoursesQuery.error?.message ?? "خطایی در دریافت اطلاعات رخ داد."
        }
        action={
          <Button
            variant="primary"
            size="sm"
            onClick={() => void myCoursesQuery.refetch()}
          >
            تلاش مجدد
          </Button>
        }
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Page header with Add Course CTA */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-h1 text-[var(--color-text)] text-center sm:text-right">دوره‌های من</h1>
          <p className="text-[var(--color-text-muted)] mt-1 text-xs">{formatWorkspaceName(organization.name)}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {myCourses.length > 0 && (
            <div
              className="inline-flex items-center p-0.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-background)]"
              role="group"
              aria-label="حالت نمایش دوره‌ها"
            >
              <button
                type="button"
                onClick={() => handleSetViewMode("list")}
                aria-label="نمایش لیستی"
                aria-pressed={viewMode === "list"}
                data-testid="courses-view-list-btn"
                className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                  viewMode === "list"
                    ? "bg-[var(--color-primary)] text-white shadow-xs"
                    : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
                }`}
                title="نمایش فشرده لیستی"
              >
                <LayoutList className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => handleSetViewMode("grid")}
                aria-label="نمایش کارتی"
                aria-pressed={viewMode === "grid"}
                data-testid="courses-view-grid-btn"
                className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                  viewMode === "grid"
                    ? "bg-[var(--color-primary)] text-white shadow-xs"
                    : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
                }`}
                title="نمایش کارتی"
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {myCourses.length > 0 && (
            <span className="text-xs font-bold text-[#006666] dark:text-teal-200 bg-primary/10 px-3 py-1.5 rounded-full border border-primary/30">
              {toPersianDigits(myCourses.length)} دوره در لیست شما
            </span>
          )}

          <Button
            variant="outline"
            size="sm"
            onClick={() => setIsCreateModalOpen(true)}
            leftIcon={<BookPlus className="w-4 h-4 text-[#008080]" />}
          >
            ایجاد دوره شخصی
          </Button>

          <Button
            variant="primary"
            size="sm"
            onClick={() => setIsSelectionModalOpen(true)}
            leftIcon={<Plus className="w-4 h-4" />}
          >
            افزودن دوره از کتابخانه
          </Button>
        </div>
      </div>

      {/* Empty state */}
      {myCourses.length === 0 && (
        <StateCard
          icon={BookOpen}
          title="هنوز دوره‌ای به لیست شما اضافه نشده است"
          description="می‌توانید یک دوره شخصی جدید بسازید یا دوره‌های آماده را از کتابخانه انتخاب کنید."
          action={
            <div className="flex flex-wrap items-center justify-center gap-3">
              <Button
                variant="primary"
                size="md"
                onClick={() => setIsCreateModalOpen(true)}
                leftIcon={<BookPlus className="w-4 h-4" />}
              >
                ایجاد دوره شخصی جدید
              </Button>
              <Button
                variant="outline"
                size="md"
                onClick={() => setIsSelectionModalOpen(true)}
                leftIcon={<Plus className="w-4 h-4" />}
              >
                انتخاب از کتابخانه
              </Button>
            </div>
          }
        />
      )}

      {/* Course list (compact default) or grid */}
      {myCourses.length > 0 &&
        (viewMode === "list" ? (
          <div
            data-testid="my-courses-list-view"
            className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl divide-y divide-[var(--color-border)] overflow-hidden shadow-xs"
          >
            {myCourses.map((course) => (
              <CourseCard
                key={course.id}
                course={course}
                viewMode="list"
                onDelete={() => setCourseToDelete(course)}
              />
            ))}
          </div>
        ) : (
          <div
            data-testid="my-courses-grid-view"
            className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
          >
            {myCourses.map((course) => (
              <CourseCard
                key={course.id}
                course={course}
                viewMode="grid"
                onDelete={() => setCourseToDelete(course)}
              />
            ))}
          </div>
        ))}

      {/* Create Course Modal */}
      {organization && (
        <CreateCourseModal
          isOpen={isCreateModalOpen}
          onClose={() => setIsCreateModalOpen(false)}
          organizationId={organization.id}
          onCreated={(newId) => {
            void queryClient.invalidateQueries({
              queryKey: ["my-courses", organization.id],
            });
            navigate(`/courses/${newId}`);
          }}
        />
      )}

      {/* Selection Modal */}
      <CourseSelectionModal
        open={isSelectionModalOpen}
        onClose={handleCloseSelectionModal}
        availableCourses={availableCourses}
        selectedCourseIds={visibleSelectedCourseIds}
        onConfirm={async (selectedIds) => {
          await syncMutation.mutateAsync(selectedIds);
        }}
        isSubmitting={syncMutation.isPending}
        isLoadingAvailable={availableCoursesQuery.isLoading}
        isErrorAvailable={availableCoursesQuery.isError}
        onRetryAvailable={() => void availableCoursesQuery.refetch()}
        submitError={
          syncMutation.isError
            ? getUserFriendlyErrorMessage(
                syncMutation.error,
                "خطا در ذخیره دوره‌های انتخاب‌شده. لطفاً دوباره تلاش کنید.",
              )
            : null
        }
        onClearError={handleClearSyncError}
      />

      {/* Delete Confirmation Modal */}
      <CourseDeleteConfirmModal
        open={!!courseToDelete}
        courseTitle={courseToDelete?.title ?? ""}
        onClose={() => setCourseToDelete(null)}
        onConfirm={async () => {
          if (courseToDelete) {
            await deleteMutation.mutateAsync(courseToDelete.id);
          }
        }}
        isDeleting={deleteMutation.isPending}
      />
    </div>
  );
}

/**
 * Course card wrapper for CourseListPage delegating to canonical CourseCard.
 */
function CourseCard({
  course,
  viewMode = "grid",
  onDelete,
}: {
  course: CourseResource;
  viewMode?: "list" | "grid";
  onDelete?: () => void;
}) {
  const navigate = useNavigate();
  const progressQuery = useCourseProgress(course.id);
  const { data: productsData } = useCommerceProducts();
  const { data: entitlementsData } = useMyEntitlements();
  const { data: subData } = useMySubscription();

  const progress = progressQuery.data;
  const isProgressLoading = progressQuery.isLoading;

  const percentage =
    typeof progress?.percentage === "number" ? progress.percentage : 0;
  const totalLessons =
    typeof progress?.total_lessons === "number" ? progress.total_lessons : 0;
  const completedLessons =
    typeof progress?.completed_lessons === "number" ? progress.completed_lessons : 0;

  // Resolve product for this course
  const courseProduct = (productsData?.items ?? []).find(
    (p) => p.target_type === "course" && p.target_id === course.id,
  );

  // Check if purchased directly (valid lifetime or unexpired)
  const now = new Date();
  const isPurchased = (entitlementsData?.items ?? []).some(
    (e) =>
      e.resource_type === "course" &&
      e.resource_id === course.id &&
      (!e.expires_at || new Date(e.expires_at) > now),
  );

  // Check if course is explicitly excluded from subscription coverage
  const isExcludedFromSubscription = Boolean(
    courseProduct?.metadata &&
      ((courseProduct.metadata as Record<string, unknown>).subscriptionExcluded === true ||
        (courseProduct.metadata as Record<string, unknown>).requiresDirectPurchase === true),
  );

  // Check if user has active subscription granting access to this course
  const hasSubscription =
    !isExcludedFromSubscription &&
    isUserSubscriptionActive(
      subData?.subscription,
      entitlementsData?.items,
      now,
    );

  const handleBuyCourse = () => {
    if (courseProduct) {
      navigate(`/checkout/card-to-card?productId=${encodeURIComponent(courseProduct.id)}`);
    }
  };

  if (viewMode === "list") {
    const price = courseProduct?.price ?? 0;
    const isFree = !isPurchased && !hasSubscription && price === 0 && courseProduct !== undefined;
    const hasAccess = isPurchased || hasSubscription || isFree;
    const canShowBuy = !hasAccess && price > 0 && Boolean(courseProduct);
    const targetHref = `/courses/${course.slug || course.id}`;

    return (
      <div
        data-testid={`course-card-${course.id}`}
        className="group flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-2.5 md:gap-2 px-3.5 py-2 hover:bg-[var(--color-surface-warm)]/60 transition-colors"
      >
        {/* Title & badges */}
        <div className="flex items-start sm:items-center gap-2 min-w-0 flex-1">
          <Link
            to={targetHref}
            className="text-sm font-bold text-[var(--color-text)] group-hover:text-primary transition-colors line-clamp-2 sm:line-clamp-1 leading-snug min-w-0 flex-1"
            title={course.title}
          >
            {renderBidiSafeTitle(course.title)}
          </Link>
          <div
            className={`${
              course.subject ? "hidden sm:flex" : "hidden md:flex"
            } md:w-[6.75rem] items-center justify-start shrink-0`}
          >
            {course.subject && (
              <Badge variant="primary" size="sm" className="max-w-full truncate">
                {course.subject}
              </Badge>
            )}
          </div>
          <div className="flex md:w-[6.25rem] items-center justify-start shrink-0">
            {isPurchased ? (
              <Badge variant="success" size="sm" icon={<CheckCircle2 className="h-3 w-3 shrink-0" />} className="whitespace-nowrap">
                خریداری شده
              </Badge>
            ) : hasSubscription ? (
              <Badge variant="primary" size="sm" icon={<Zap className="h-3 w-3 shrink-0" />} className="whitespace-nowrap">
                اشتراک
              </Badge>
            ) : isFree ? (
              <Badge variant="info" size="sm" icon={<Sparkles className="h-3 w-3 shrink-0" />} className="whitespace-nowrap">
                رایگان
              </Badge>
            ) : price > 0 ? (
              <Badge variant="warning" size="sm" icon={<Lock className="h-3 w-3 shrink-0" />} className="whitespace-nowrap">
                {formatToman(price)}
              </Badge>
            ) : (
              <Badge variant="warning" size="sm" icon={<Lock className="h-3 w-3 shrink-0" />} className="whitespace-nowrap">
                ویژه
              </Badge>
            )}
          </div>
        </div>

        {/* Progress + Lessons + Actions */}
        <div className="flex flex-wrap sm:flex-nowrap items-center justify-between sm:justify-end gap-x-2 gap-y-1.5 sm:gap-3 md:gap-2.5 min-w-0 shrink-0">
          <span className="text-[11px] text-[var(--color-text-muted)] whitespace-nowrap w-auto sm:w-16 md:w-12 text-start sm:text-end shrink-0">
            {isProgressLoading ? "..." : `${toPersianDigits(totalLessons)} درس`}
          </span>

          <div className="flex items-center gap-1.5 sm:gap-2 flex-1 min-w-[76px] max-w-[112px] sm:flex-none sm:w-32 md:w-28 shrink-0">
            <div
              className="flex-1 h-1.5 bg-[var(--color-surface-warm)] rounded-full overflow-hidden border border-[var(--color-border)]"
              role="progressbar"
              aria-label="پیشرفت دوره"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percentage}
            >
              <div
                className="h-full bg-primary rounded-full transition-all duration-300"
                style={{ width: `${isProgressLoading ? 0 : percentage}%` }}
              />
            </div>
            <span className="text-[11px] font-bold font-mono text-primary w-7 sm:w-8 text-end shrink-0">
              {isProgressLoading ? "…" : `${toPersianDigits(percentage)}٪`}
            </span>
          </div>

          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            <div
              className={`${
                canShowBuy ? "flex" : "hidden sm:flex"
              } sm:w-[4.75rem] items-center justify-center shrink-0`}
            >
              {canShowBuy && (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={handleBuyCourse}
                  className="!h-7 !px-2 !text-[11px] rounded-lg whitespace-nowrap sm:w-full"
                >
                  خرید دوره
                </Button>
              )}
            </div>

            <Link
              to={targetHref}
              className="inline-flex items-center justify-end gap-0.5 text-xs font-semibold text-primary hover:underline whitespace-nowrap px-0.5 sm:w-[4.75rem] shrink-0"
            >
              <span>{hasAccess ? "ورود" : "پیش‌نمایش"}</span>
              <ChevronLeft className="w-3.5 h-3.5 shrink-0" />
            </Link>

            {onDelete && (
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onDelete();
                }}
                className="p-1.5 text-[var(--color-text-muted)] hover:text-red-500 hover:bg-red-500/10 rounded-lg transition-colors cursor-pointer"
                title="حذف از دوره‌های من"
                aria-label="حذف از دوره‌های من"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <MyCourseCardAdapter
      course={course}
      progress={{
        percentage,
        total_lessons: totalLessons,
        completed_lessons: completedLessons,
        isLoading: isProgressLoading,
      }}
      isPurchased={isPurchased}
      hasSubscription={hasSubscription}
      price={courseProduct?.price}
      onBuy={courseProduct ? handleBuyCourse : undefined}
      onDelete={onDelete}
    />
  );
}

/**
 * Reusable state card for empty/error states.
 */
function StateCard({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center py-20 text-center bg-[var(--color-surface)] rounded-card border border-[var(--color-border)] p-8 shadow-sm">
      <Icon className="w-12 h-12 text-[var(--color-text-muted)] mb-4" />
      <h2 className="text-lg font-bold text-[var(--color-text)]">{title}</h2>
      <p className="text-xs text-[var(--color-text-muted)] mt-1 max-w-sm">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

