/**
 * Learning business logic.
 *
 * Assembles the full course learning structure (course → modules → lessons)
 * with the current user's lesson completion status.
 *
 * Follows the PR-8/PR-9 service pattern:
 * - Thin layer that coordinates stores
 * - Authorization delegated to domain policy layer
 * - No HTTP concerns
 */

import { randomUUID } from "node:crypto";
import {
  type Actor,
  type AuthorizationPolicy,
  type CourseId,
  type LessonId,
  type ModuleId,
  type OrganizationId,
  type ResourceAccessResult,
  type ResourceContext,
  buildActor,
  defaultPolicy,
  DomainError,
  auditLessonCompleted,
  type CoursePublicationRecord,
} from "@avana/domain";
import type { CourseStore, CoursePublicationStore } from "../courses/course-store.js";
import type { OrganizationStore } from "../organizations/organization-store.js";
import type {
  ModuleStore,
  LessonStore,
  ProgressStore,
  LessonRecord,
  LessonProgressRecord,
  SubCourseGroupStore,
} from "./learning-store.js";
import type { StudySessionStore } from "../study/study-store.js";
import type { AuditService } from "../../observability/audit-service.js";
import type { EntitlementService } from "../commerce/entitlement-service.js";

// ---------------------------------------------------------------------------
// Response contract types
// ---------------------------------------------------------------------------

/**
 * Public response types for the learning read API.
 *
 * CourseLearnResource is the top-level response returned by
 * GET /v1/courses/:courseId/learn.
 */
export type CourseLearnResponse = {
  request_id: string;
  course: {
    id: string;
    organization_id?: string;
    title: string;
    subject: string | null;
    exam_at: string | null;
    locked?: boolean;
    access_reason?: string;
    isOfficial?: boolean;
    is_official?: boolean;
  };
  groups?: Array<{
    id: string;
    title: string;
    sort_order: number;
  }>;
  modules: Array<{
    id: string;
    title: string;
    description: string | null;
    sort_order: number;
    sub_course_group_id?: string | null;
    lessons: Array<{
      id: string;
      module_id: string;
      title: string;
      content_type: string;
      content_markdown: string;
      reference?: string | null;
      sort_order: number;
      estimated_minutes: number | null;
      completed: boolean;
      completed_at: string | null;
      locked?: boolean;
      is_preview?: boolean;
      access_reason?: string;
      purchase_options?: Array<{
        type: "subscription" | "content_pack" | "course" | "content" | "special_exam";
        productId: string;
        code: string;
        title: string;
        price: number;
        currency: string;
        durationDays: number | null;
      }>;
    }>;
  }>;
  progress: {
    total_lessons: number;
    completed_lessons: number;
    progress_percent: number;
    last_studied_lesson_id?: string | null;
    last_studied_module_id?: string | null;
    last_studied_at?: string | null;
  };
  preview?: {
    preview_lesson_id: string | null;
    preview_document_id?: string | null;
    preview_flashcard_limit: number;
    preview_quiz_limit: number;
  };
  access?: ResourceAccessResult;
};

/**
 * Response type for the lesson progress POST endpoint.
 */
export type LessonProgressResponse = {
  lesson_id: string;
  completed: boolean;
  completed_at: string | null;
};

/**
 * Response type for the course progress GET endpoint.
 */
export type CourseProgressResponse = {
  course_id: string;
  total_lessons: number;
  completed_lessons: number;
  percentage: number;
};

export class LearningService {
  constructor(
    private readonly courseStore: CourseStore,
    private readonly organizationStore: OrganizationStore,
    private readonly moduleStore: ModuleStore,
    private readonly lessonStore: LessonStore,
    private readonly progressStore: ProgressStore,
    private readonly policy: AuthorizationPolicy = defaultPolicy,
    private readonly auditService?: AuditService,
    private readonly systemOrganizationId?: OrganizationId,
    private readonly entitlementService?: EntitlementService,
    private readonly subCourseGroupStore?: SubCourseGroupStore,
    private readonly studySessionStore?: StudySessionStore,
    private readonly coursePublicationStore?: CoursePublicationStore,
  ) {}

  /**
   * Get the full course learning structure with user progress.
   *
   * Authorization flow:
   * 1. Look up the course (including shared system courses if systemOrganizationId is provided).
   * 2. Verify authorization:
   *    - For system courses: allow access to authenticated users without requiring membership in system org.
   *    - For private courses: verify membership in owning organization.
   * 3. Check the policy allows "learning:read".
   * 4. Assemble and return the learning structure.
   */
  async getCourseLearning(
    actor: Actor,
    courseId: CourseId,
    requestId: string,
    options?: { moduleId?: string; previewSessionId?: string },
  ): Promise<CourseLearnResponse> {
    // 1. Look up the course
    const course = await this.courseStore.findByIdForUser(
      courseId,
      actor.userId,
      this.systemOrganizationId,
    );
    if (!course || course.deletedAt) {
      throw new DomainError("not_found", "Course not found");
    }

    const organizationId = course.organizationId as OrganizationId;
    const isSystemCourse =
      !!this.systemOrganizationId &&
      organizationId === this.systemOrganizationId;

    // Load course publication if available to determine public publication status and isolate snapshots
    const publishedPub = this.coursePublicationStore
      ? await this.coursePublicationStore.findPublishedByCourse(courseId)
      : undefined;

    const latestPub = this.coursePublicationStore
      ? await this.coursePublicationStore.findLatestByCourse(courseId)
      : undefined;

    const isEnrolled =
      (course.status === "published" || course.status === "unpublished") &&
      this.courseStore.isUserEnrolled
        ? await this.courseStore.isUserEnrolled(actor.userId, courseId)
        : false;

    const isPublicPublication =
      Boolean(publishedPub) &&
      course.status === "published" &&
      publishedPub?.status === "published";

    // 2. Build full actor with user memberships and evaluate context-aware authorization
    const memberships = await this.organizationStore.listMembershipsByUserId(
      actor.userId,
    );

    const fullActor = buildActor({
      userId: actor.userId,
      globalRole: actor.globalRole,
      role: actor.role,
      memberships,
    });

    const resourceContext: ResourceContext = {
      organizationId,
      resourceType: "course",
      resourceId: course.id,
      courseId: course.id,
      isSystemResource: isSystemCourse,
      isPublicPublication,
      isEnrolledMember: isEnrolled,
      isPublicResource: isPublicPublication || isSystemCourse || isEnrolled,
    };

    if (!this.policy.can(fullActor, "learning:read", resourceContext)) {
      throw new DomainError("not_found", "Course not found");
    }

    // Unpublished official courses must not be accessible to students.
    // Privileged admin check must be scoped to the course's organization (or global platform admin)
    // so that an org admin of an unrelated personal org cannot see unapproved drafts of other orgs.
    const courseMembership = memberships.find(
      (m) => m.organizationId === organizationId,
    );
    const isPrivilegedAdmin =
      fullActor.globalRole === "platform_admin" ||
      fullActor.role === "platform_admin" ||
      fullActor.globalRole === "content_worker" ||
      courseMembership?.role === "organization_admin" ||
      courseMembership?.role === "course_editor" ||
      courseMembership?.role === "content_worker";
    if (
      (course.isOfficial === true || isSystemCourse) &&
      course.status !== "published" &&
      !isPrivilegedAdmin
    ) {
      throw new DomainError("not_found", "Course not found");
    }

    // Community course: if unpublished, allow access only to enrolled students, creator, or platform admin
    const courseCreatorUserId = this.courseStore.getCourseCreatorUserId
      ? await this.courseStore.getCourseCreatorUserId(courseId)
      : undefined;
    const isCourseCreator = Boolean(
      (courseCreatorUserId && actor.userId === courseCreatorUserId) ||
      (publishedPub?.creatorUserId && actor.userId === publishedPub.creatorUserId) ||
      (latestPub?.creatorUserId && actor.userId === latestPub.creatorUserId)
    );
    if (
      course.isOfficial !== true &&
      course.status === "unpublished" &&
      !isEnrolled &&
      !isCourseCreator &&
      fullActor.globalRole !== "platform_admin" &&
      fullActor.role !== "platform_admin"
    ) {
      throw new DomainError("not_found", "Course not found");
    }

    // 4. Load course content:
    // If user is course creator or privileged admin editing the course, load live draft content.
    // For learners / enrolled members:
    // - Always isolate to approved snapshot content (published or historical approved snapshot after unpublish).
    // - NEVER expose live draft or unapproved submissions to enrolled students.
    // - If course is unpublished and no approved snapshot exists, fail securely with 404 not_found.
    let activeModules: any[];
    let activeLessons: LessonRecord[];

    const canEditContent = isPrivilegedAdmin || isCourseCreator;

    let pubForContent: CoursePublicationRecord | undefined;
    if (this.coursePublicationStore) {
      if (publishedPub && publishedPub.status === "published") {
        pubForContent = publishedPub;
      } else if (this.coursePublicationStore.findLatestApprovedByCourse) {
        pubForContent = await this.coursePublicationStore.findLatestApprovedByCourse(courseId);
      }
    }

    if (pubForContent && !canEditContent) {
      const snapChapters =
        pubForContent.snapshot?.chapters ??
        (pubForContent.metadata as any)?.chapters ??
        [];
      let filteredChapters = snapChapters;
      if (options?.moduleId) {
        filteredChapters = snapChapters.filter((c) => c.id === options.moduleId);
        if (filteredChapters.length === 0) {
          throw new DomainError("not_found", "Module not found in this course");
        }
      }

      // Load live modules to recover documentId for older snapshots without documentId
      const liveCourseModules = await this.moduleStore.listByCourse(courseId).catch(() => []);
      const liveModulesById = new Map(liveCourseModules.map((m) => [m.id, m]));
      const firstDocIdFromCourse = liveCourseModules.find((m) => m.documentId)?.documentId ?? null;

      activeModules = filteredChapters.map((c) => {
        const liveMod = liveModulesById.get(c.id);
        const resolvedDocId = c.documentId ?? liveMod?.documentId ?? (filteredChapters.length === 1 ? firstDocIdFromCourse : null);
        return {
          id: c.id,
          courseId,
          title: c.title,
          description: c.description ?? null,
          documentId: resolvedDocId,
          sortOrder: c.sortOrder ?? 0,
          subCourseGroupId: null,
          deletedAt: null,
          createdAt: pubForContent.publishedAt ?? pubForContent.createdAt,
          updatedAt: pubForContent.updatedAt,
        };
      });

      activeLessons = filteredChapters.flatMap((c) =>
        (c.lessons ?? []).map((l) => ({
          id: l.id,
          organizationId,
          moduleId: c.id,
          title: l.title,
          contentMarkdown: l.contentMarkdown,
          contentType: "markdown",
          sortOrder: l.sortOrder ?? 0,
          estimatedMinutes: l.estimatedMinutes ?? null,
          publicationStatus: "published",
          reference: null,
          deletedAt: null,
          createdAt: pubForContent.publishedAt ?? pubForContent.createdAt,
          updatedAt: pubForContent.updatedAt,
        } as unknown as LessonRecord)),
      );
    } else if (!canEditContent) {
      // Learner accessing course without an approved publication snapshot
      if (course.status === "unpublished" || (!course.isOfficial && !isSystemCourse)) {
        throw new DomainError("not_found", "محتوای منتشرشده‌ای برای این دوره یافت نشد.");
      }

      // Official system courses without a publication record: load from module/lesson stores
      const modules = await this.moduleStore.listByCourse(courseId);
      let loadedModules = modules.filter((m) => m.deletedAt === null);

      if (options?.moduleId) {
        const targetModule = loadedModules.find((m) => m.id === options.moduleId);
        if (!targetModule) {
          throw new DomainError("not_found", "Module not found in this course");
        }
        loadedModules = [targetModule];
      }
      activeModules = loadedModules;

      const moduleIds = activeModules.map((m) => m.id);
      const allLessons = await this.lessonStore.listByModules(moduleIds);
      activeLessons = allLessons.filter(
        (l) => l.deletedAt === null && l.publicationStatus === "published",
      );
    } else {
      // Course creator or privileged admin editing the course: loads live draft modules and lessons
      const modules = await this.moduleStore.listByCourse(courseId);
      let loadedModules = modules.filter((m) => m.deletedAt === null);

      if (options?.moduleId) {
        const targetModule = loadedModules.find((m) => m.id === options.moduleId);
        if (!targetModule) {
          throw new DomainError("not_found", "Module not found in this course");
        }
        loadedModules = [targetModule];
      }
      activeModules = loadedModules;

      const moduleIds = activeModules.map((m) => m.id);
      const allLessons = await this.lessonStore.listByModules(moduleIds);
      activeLessons = allLessons.filter(
        (l) =>
          l.deletedAt === null &&
          (l.publicationStatus === "published" || canEditContent),
      );
    }

    // 6. Load user's lesson progress for this course
    const progressRecords = await this.progressStore.listByUserAndCourse(
      actor.userId,
      courseId,
    );
    const progressByLessonId = new Map<string, LessonProgressRecord>();
    for (const pr of progressRecords) {
      progressByLessonId.set(pr.lessonId, pr);
    }

    // 7. Check entitlement & access
    let accessResult: ResourceAccessResult | undefined;
    const accessSnapshot = this.entitlementService
      ? await this.entitlementService.createAccessSnapshot(actor)
      : undefined;

    if (this.entitlementService && accessSnapshot) {
      if (options?.moduleId) {
        const modAccess = await this.entitlementService.checkAccess(
          actor,
          {
            userId: actor.userId,
            resourceType: "module",
            resourceId: options.moduleId,
            courseId,
          },
          accessSnapshot,
        );
        if (modAccess.granted && modAccess.reason !== "free_preview") {
          accessResult = modAccess;
        } else {
          accessResult = await this.entitlementService.checkAccess(
            actor,
            {
              userId: actor.userId,
              resourceType: "course",
              resourceId: courseId,
            },
            accessSnapshot,
          );
        }
      } else {
        accessResult = await this.entitlementService.checkAccess(
          actor,
          {
            userId: actor.userId,
            resourceType: "course",
            resourceId: courseId,
          },
          accessSnapshot,
        );
      }
    }

    const isCourseLocked = accessResult ? !accessResult.granted : false;
    const isCourseWideGranted = accessResult
      ? accessResult.granted && accessResult.reason !== "free_preview"
      : false;

    // 8. Build a map of moduleId → ordered lessons
    const lessonsByModuleId = new Map<string, LessonRecord[]>();
    for (const lesson of activeLessons) {
      const existing = lessonsByModuleId.get(lesson.moduleId) ?? [];
      existing.push(lesson);
      lessonsByModuleId.set(lesson.moduleId, existing);
    }

    // Sort lessons within each module
    for (const [, lessons] of lessonsByModuleId) {
      lessons.sort((a, b) => a.sortOrder - b.sortOrder);
    }

    // 9. Assemble response
    const totalLessons = activeLessons.length;
    const completedLessons = activeLessons.filter((l) => {
      const p = progressByLessonId.get(l.id);
      return p?.completed === true;
    }).length;

    const orderedModules = activeModules.sort(
      (a, b) => a.sortOrder - b.sortOrder,
    );

    const activeGroups = this.subCourseGroupStore
      ? await this.subCourseGroupStore.listByCourse(courseId)
      : [];

    const precomputedAccessContext =
      !isCourseWideGranted &&
      this.entitlementService &&
      accessSnapshot &&
      activeLessons.length > 0 &&
      typeof this.entitlementService.prepareCourseLessonAccessContext === "function"
        ? await this.entitlementService.prepareCourseLessonAccessContext({
            courseId,
            modules: orderedModules,
            lessons: activeLessons,
            snapshot: accessSnapshot,
            coursePublication: publishedPub ?? latestPub ?? null,
            moduleId: options?.moduleId,
            previewSessionId: options?.previewSessionId,
          })
        : undefined;

    const moduleResources = await Promise.all(
      orderedModules.map(async (mod) => {
        const moduleLessons = lessonsByModuleId.get(mod.id) ?? [];
        const lessonResources = await Promise.all(
          moduleLessons.map(async (lesson) => {
            const progress = progressByLessonId.get(lesson.id);

            let isLessonLocked = isCourseLocked;
            let isPreview = false;
            let lessonReason = accessResult?.reason ?? "free";
            let lessonPurchaseOptions = accessResult?.availablePurchaseOptions ?? [];

            if (isCourseWideGranted) {
              isLessonLocked = false;
              isPreview = false;
              lessonReason = accessResult!.reason;
              lessonPurchaseOptions = [];
            } else if (this.entitlementService && accessSnapshot) {
              // Evaluate individual lesson access against entitlement engine using snapshot
              const lessonAccess = await this.entitlementService.checkAccess(
                actor,
                {
                  userId: actor.userId,
                  resourceType: "lesson",
                  resourceId: lesson.id,
                  moduleId: (options?.moduleId ? mod.id : undefined) as any,
                  courseId,
                  previewSessionId: options?.previewSessionId,
                },
                accessSnapshot,
                precomputedAccessContext,
              );

              if (!lessonAccess.granted) {
                isLessonLocked = true;
                lessonReason = lessonAccess.reason;
                lessonPurchaseOptions = lessonAccess.availablePurchaseOptions;
              } else {
                isLessonLocked = false;
                lessonReason = lessonAccess.reason;
                isPreview = lessonAccess.reason === "free_preview";
              }
            }

            const contentMarkdown = isLessonLocked
              ? "🔒 این محتوا مخصوص اعضای ویژه آوانا است. برای دسترسی به متن کامل درسنامه، این محتوا، دوره مربوطه یا اشتراک آوانا پلاس را تهیه نمایید."
              : lesson.contentMarkdown;

            return {
              id: lesson.id,
              module_id: lesson.moduleId,
              title: lesson.title,
              content_type: lesson.contentType,
              content_markdown: contentMarkdown,
              reference: lesson.reference ?? null,
              sort_order: lesson.sortOrder,
              estimated_minutes: lesson.estimatedMinutes,
              completed: progress?.completed ?? false,
              completed_at: progress?.completedAt ?? null,
              locked: isLessonLocked,
              is_preview: isPreview,
              access_reason: lessonReason,
              purchase_options: isLessonLocked ? lessonPurchaseOptions : undefined,
            };
          }),
        );

        return {
          id: mod.id,
          title: mod.title,
          description: mod.description,
          document_id: (mod as any).documentId ?? null,
          sort_order: mod.sortOrder,
          sub_course_group_id: mod.subCourseGroupId ?? null,
          lessons: lessonResources,
        };
      }),
    );

    const isOfficialCourse = course.isOfficial === true || isSystemCourse;

    // Resolve last studied lesson for this user & course (PR Resume Position)
    let lastStudiedLessonId: string | null = null;
    let lastStudiedModuleId: string | null = null;
    let lastStudiedAt: string | null = null;

    if (this.studySessionStore?.findLatestLessonSession) {
      const latestSession = await this.studySessionStore.findLatestLessonSession(
        actor.userId,
        courseId,
      );
      if (latestSession && latestSession.lessonId) {
        // Ensure the session's lesson is active and exists in this course
        const matchingLesson = activeLessons.find(
          (l) => l.id === latestSession.lessonId,
        );
        if (matchingLesson) {
          lastStudiedLessonId = matchingLesson.id;
          lastStudiedModuleId = matchingLesson.moduleId;
          lastStudiedAt = latestSession.lastActivityAt || latestSession.startedAt;
        }
      }
    }

    // Fallback: If no study_session was recorded yet, check latest completed lesson
    if (!lastStudiedLessonId && progressRecords.length > 0) {
      const completedRecords = progressRecords
        .filter((pr) => pr.completed && pr.completedAt)
        .sort(
          (a, b) =>
            new Date(b.completedAt!).getTime() - new Date(a.completedAt!).getTime(),
        );
      for (const cr of completedRecords) {
        const matchingLesson = activeLessons.find((l) => l.id === cr.lessonId);
        if (matchingLesson) {
          lastStudiedLessonId = matchingLesson.id;
          lastStudiedModuleId = matchingLesson.moduleId;
          lastStudiedAt = cr.completedAt;
          break;
        }
      }
    }

    const isOwner = !isOfficialCourse && Boolean(
      isCourseCreator ||
      (publishedPub?.creatorUserId && actor.userId === publishedPub.creatorUserId) ||
      (latestPub?.creatorUserId && actor.userId === latestPub.creatorUserId)
    );
    const isPlatformAdmin =
      fullActor.globalRole === "platform_admin" || fullActor.role === "platform_admin";
    const canEdit = isPlatformAdmin || isOwner || (isOfficialCourse && isPrivilegedAdmin);

    return {
      request_id: requestId,
      course: {
        id: course.id,
        slug: course.slug ?? null,
        organization_id: course.organizationId,
        title: (pubForContent && !canEditContent ? pubForContent.snapshot?.title : null) || course.name,
        subject: (pubForContent && !canEditContent ? pubForContent.snapshot?.subject : null) ?? course.subject,
        exam_at: course.examDate,
        official_exam_at: course.officialExamDate ?? null,
        locked: isCourseLocked,
        access_reason: isCourseLocked ? "locked" : (accessResult?.reason ?? "free"),
        isOfficial: isOfficialCourse,
        is_official: isOfficialCourse,
        status: course.status ?? "published",
        can_edit: canEdit,
        canEdit,
        is_owner: isOwner,
        isOwner,
        is_enrolled: isEnrolled,
        isEnrolled,
        version: (pubForContent && !canEditContent ? pubForContent.version : null) ?? course.version ?? 1,
      } as any,
      groups: activeGroups.map((g) => ({
        id: g.id,
        title: g.title,
        sort_order: g.sortOrder,
      })),
      modules: moduleResources,
      progress: {
        total_lessons: totalLessons,
        completed_lessons: completedLessons,
        progress_percent:
          totalLessons > 0
            ? Math.round((completedLessons / totalLessons) * 100)
            : 0,
        last_studied_lesson_id: lastStudiedLessonId,
        last_studied_module_id: lastStudiedModuleId,
        last_studied_at: lastStudiedAt,
      },
      preview: {
        preview_lesson_id:
          moduleResources
            .flatMap((m) => m.lessons)
            .find((l) => l.is_preview)?.id ?? null,
        preview_document_id:
          (this.entitlementService
            ? await this.entitlementService.getPreviewResolver().resolveCoursePreviewDocument(courseId)
            : undefined) ??
          moduleResources.find((m) => Boolean((m as any).document_id || (m as any).documentId))?.document_id ??
          null,
        preview_flashcard_limit: 5,
        preview_quiz_limit: 5,
      },
      access: accessResult,
    };
  }

  /**
   * Mark a lesson as completed for the current user.
   *
   * Authorization flow:
   * 1. Validate the lesson exists.
   * 2. Look up the lesson module to get the course ID.
   * 3. Look up the course to determine its organization.
   * 4. Verify the actor has a membership in that organization.
   * 5. Check the policy allows "progress:write".
   * 6. Check entitlement if configured (locked lessons cannot record progress).
   * 7. Upsert the progress record.
   */
  async markLessonComplete(
    actor: Actor,
    courseId: CourseId,
    lessonId: LessonId,
  ): Promise<LessonProgressResponse> {
    if (this.entitlementService) {
      const access = await this.entitlementService.checkAccess(actor, {
        userId: actor.userId,
        resourceType: "lesson",
        resourceId: lessonId,
        courseId,
      });
      if (!access.granted) {
        throw new DomainError(
          "forbidden",
          "برای ثبت پیشرفت این درس، فعال‌سازی اشتراک، خرید محتوا یا خرید دوره الزامی است. جهت ثبت پیشرفت، محتوا یا دوره باید خریداری شود.",
        );
      }
    }

    // 1. Look up the lesson
    const lesson = await this.lessonStore.findById(lessonId);
    if (!lesson || lesson.deletedAt) {
      throw new DomainError("not_found", "Lesson not found");
    }
    if (lesson.publicationStatus !== "published") {
      throw new DomainError("not_found", "Lesson not found");
    }

    // 2. Look up the module to get the course ID
    const moduleId = lesson.moduleId as ModuleId;
    const mod = await this.moduleStore.findById(moduleId);
    if (!mod || mod.deletedAt) {
      throw new DomainError("not_found", "Lesson not found");
    }

    const lessonCourseId = mod.courseId as CourseId;
    if (lessonCourseId !== courseId) {
      throw new DomainError("not_found", "Lesson not found");
    }

    // 3. Look up the course to determine its organization
    const course = await this.courseStore.findByIdForUser(
      courseId,
      actor.userId,
      this.systemOrganizationId,
    );
    if (!course || course.deletedAt) {
      throw new DomainError("not_found", "Lesson not found");
    }

    const organizationId = course.organizationId as OrganizationId;
    const isSystemCourse =
      !!this.systemOrganizationId &&
      organizationId === this.systemOrganizationId;

    const publishedPub = this.coursePublicationStore
      ? await this.coursePublicationStore.findPublishedByCourse(courseId)
      : undefined;

    const latestPub = this.coursePublicationStore
      ? await this.coursePublicationStore.findLatestByCourse(courseId)
      : undefined;

    const isEnrolled =
      (course.status === "published" || course.status === "unpublished") &&
      this.courseStore.isUserEnrolled
        ? await this.courseStore.isUserEnrolled(actor.userId, courseId)
        : false;

    const isPublicPublication =
      Boolean(publishedPub) &&
      course.status === "published" &&
      publishedPub?.status === "published";

    const memberships = await this.organizationStore.listMembershipsByUserId(
      actor.userId,
    );

    const fullActor = buildActor({
      userId: actor.userId,
      globalRole: actor.globalRole,
      role: actor.role,
      memberships,
    });

    const resourceContext: ResourceContext = {
      organizationId,
      resourceType: "lesson",
      resourceId: lessonId,
      courseId,
      isSystemResource: isSystemCourse,
      isPublicPublication,
      isEnrolledMember: isEnrolled,
      isPublicResource: isPublicPublication || isSystemCourse || isEnrolled,
    };

    if (!this.policy.can(fullActor, "progress:write", resourceContext)) {
      throw new DomainError("not_found", "Lesson not found");
    }

    const courseMembership = memberships.find(
      (m) => m.organizationId === organizationId,
    );
    const isPrivilegedAdmin =
      fullActor.globalRole === "platform_admin" ||
      fullActor.role === "platform_admin" ||
      fullActor.globalRole === "content_worker" ||
      courseMembership?.role === "organization_admin" ||
      courseMembership?.role === "course_editor" ||
      courseMembership?.role === "content_worker";

    if (this.coursePublicationStore) {
      const pubForValidation = publishedPub ?? (isEnrolled ? latestPub : undefined);
      if (pubForValidation && !isPrivilegedAdmin) {
        const snapChapters =
          pubForValidation.snapshot?.chapters ??
          (pubForValidation.metadata as any)?.chapters ??
          [];
        const snapLessonIds = new Set(
          snapChapters.flatMap((ch: any) => (ch.lessons ?? []).map((l: any) => l.id)),
        );
        if (snapLessonIds.size > 0 && !snapLessonIds.has(lessonId)) {
          throw new DomainError("not_found", "Lesson not found");
        }
      }
    }

    // Check entitlement: locked lessons cannot be marked as completed
    if (this.entitlementService) {
      const lessonAccess = await this.entitlementService.checkAccess(actor, {
        userId: actor.userId,
        resourceType: "lesson",
        resourceId: lessonId,
        courseId,
      });

      if (!lessonAccess.granted) {
        throw new DomainError(
          "forbidden",
          "برای ثبت پیشرفت این درس، فعال‌سازی اشتراک، خرید محتوا یا خرید دوره الزامی است. جهت ثبت پیشرفت، این محتوا باید خریداری شود.",
        );
      }
    }

    // 6. Keep completion idempotent so repeated requests do not change the
    // timestamp or emit duplicate audit events.
    const existing = await this.progressStore.findByUserAndLesson(
      actor.userId,
      lessonId,
    );
    if (existing?.completed) {
      return {
        lesson_id: lessonId,
        completed: true,
        completed_at: existing.completedAt,
      };
    }

    const now = new Date().toISOString();
    const record: LessonProgressRecord = {
      id: randomUUID(),
      userId: actor.userId,
      lessonId,
      completed: true,
      completedAt: now,
      createdAt: now,
      updatedAt: now,
    };

    await this.progressStore.upsert(record);

    // 7. Emit audit events
    if (this.auditService) {
      const auditEvents = [
        auditLessonCompleted(actor.userId, organizationId, lessonId, courseId),
      ] as const;
      await this.auditService.emit(auditEvents);
    }

    return {
      lesson_id: lessonId,
      completed: true,
      completed_at: now,
    };
  }

  /**
   * Get course progress summary for the current user.
   *
   * Authorization flow:
   * 1. Look up the course to determine its organization.
   * 2. Verify the actor has a membership in that organization (or system course).
   * 3. Check the policy allows "progress:read".
   * 4. Count total and completed lessons.
   */
  async getCourseProgress(
    actor: Actor,
    courseId: CourseId,
  ): Promise<CourseProgressResponse> {
    // 1. Look up the course
    const course = await this.courseStore.findByIdForUser(
      courseId,
      actor.userId,
      this.systemOrganizationId,
    );
    if (!course || course.deletedAt) {
      throw new DomainError("not_found", "Course not found");
    }

    const organizationId = course.organizationId as OrganizationId;
    const isSystemCourse =
      !!this.systemOrganizationId &&
      organizationId === this.systemOrganizationId;

    const publishedPub = this.coursePublicationStore
      ? await this.coursePublicationStore.findPublishedByCourse(courseId)
      : undefined;

    const isPublicPublication =
      Boolean(publishedPub) &&
      course.status === "published" &&
      publishedPub?.status === "published";

    const memberships = await this.organizationStore.listMembershipsByUserId(
      actor.userId,
    );

    const fullActor = buildActor({
      userId: actor.userId,
      globalRole: actor.globalRole,
      role: actor.role,
      memberships,
    });

    const resourceContext: ResourceContext = {
      organizationId,
      resourceType: "course",
      resourceId: courseId,
      courseId,
      isSystemResource: isSystemCourse,
      isPublicPublication,
      isPublicResource: isPublicPublication || isSystemCourse,
    };

    if (!this.policy.can(fullActor, "progress:read", resourceContext)) {
      throw new DomainError("not_found", "Course not found");
    }

    const courseMembership = memberships.find(
      (m) => m.organizationId === organizationId,
    );
    const isPrivilegedAdmin =
      fullActor.globalRole === "platform_admin" ||
      fullActor.role === "platform_admin" ||
      fullActor.globalRole === "content_worker" ||
      courseMembership?.role === "organization_admin" ||
      courseMembership?.role === "course_editor" ||
      courseMembership?.role === "content_worker";

    // 4. Load lessons: if course has published publication and actor is learner, count strictly from snapshot
    let activeLessons: Array<{ id: string }>;
    if (publishedPub && !isPrivilegedAdmin) {
      activeLessons =
        publishedPub.snapshot?.chapters?.flatMap((ch) => ch.lessons) ?? [];
    } else {
      const modules = await this.moduleStore.listByCourse(courseId);
      const activeModules = modules.filter((m) => m.deletedAt === null);
      const moduleIds = activeModules.map((m) => m.id);
      const allLessons = await this.lessonStore.listByModules(moduleIds);
      activeLessons = allLessons.filter(
        (l) => l.deletedAt === null && l.publicationStatus === "published",
      );
    }
    const totalLessons = activeLessons.length;

    // 5. Count completed lessons
    const progressRecords = await this.progressStore.listByUserAndCourse(
      actor.userId,
      courseId,
    );
    const activeLessonIds = new Set(activeLessons.map((lesson) => lesson.id));
    const completedLessons = progressRecords.filter(
      (progress) =>
        progress.completed === true && activeLessonIds.has(progress.lessonId),
    ).length;

    const percentage =
      totalLessons > 0
        ? Math.round((completedLessons / totalLessons) * 100)
        : 0;

    return {
      course_id: courseId,
      total_lessons: totalLessons,
      completed_lessons: completedLessons,
      percentage,
    };
  }
}
