/**
 * Generation HTTP routes (PR6-4).
 *
 * Per the approved PR6-4 proposal:
 * - POST /v1/organizations/:organizationId/courses/:courseId/documents/:documentId/generate
 *   → Synchronously generate content drafts for a document (mock provider).
 * - GET  /v1/organizations/:organizationId/courses/:courseId/documents/:documentId/generated
 *   → List generated content drafts + citations for a document.
 * - GET  /v1/organizations/:organizationId/courses/:courseId/documents/:documentId/generated/:contentId
 *   → Get a single generated content with citations.
 *
 * Authorization is delegated to the GenerationService via the domain policy.
 * No accept/reject/regenerate mutations here (PR6-6).
 */

import { randomUUID } from "node:crypto";
import type { FastifyPluginAsync } from "fastify";
import { isAudioMimeType } from "../documents/extraction/audio-extractor.js";
import {
  AUDIO_GENERATION_PRICE_MULTIPLIER,
  DomainError,
  type Actor,
  type CourseId,
  type DocumentId,
  type GeneratedContentId,
  type GeneratedContentType,
  type GenerationJobId,
  type ModuleId,
  type OrganizationId,
  parseDocumentId,
  parseGeneratedContentId,
  parseGenerationJobId,
  defaultPolicy,
  type ModelPricingConfig,
  type ReferencePricingBaseline,
  normalizeRequestedContentTypes,
  normalizeGenerationSources,
  isOfficialCourse,
  canManageOfficialContent,
} from "@avana/domain";
import type { WalletService } from "../wallet/wallet-service.js";
import type { WalletStore } from "../wallet/wallet-store.js";
import { refundGenerationJobDebit } from "./generation-refund-helper.js";
import { GenerationService } from "./generation-service.js";
import { assertDocumentAssociatedWithCourse } from "../documents/document-course-association.js";
import type { AuthMiddlewareDeps } from "../../http/authMiddleware.js";
import { makeAuthMiddleware } from "../../http/authMiddleware.js";
import type {
  DocumentRecord,
  DocumentStore,
  DocumentChunkStore,
  ModuleStore,
  LessonStore,
} from "../learning/learning-store.js";
import type { CoursePublicationStore, CourseStore } from "../courses/course-store.js";
import type {
  GeneratedContentStore,
  GeneratedContentCitationStore,
} from "./generation-store.js";
import type {
  FlashcardStore,
  QuizStore,
  QuizQuestionStore,
} from "../study/study-store.js";
import type { GenerationJobStore } from "./generation-jobs-store.js";
import type { GenerationQueue, GenerationContext } from "./generation-queue.js";
import type { GenerationChunkStore } from "./generation-chunk-store.js";
import type {
  GenerationProgressStore,
} from "./generation-progress-store.js";
import type { GenerationProgressService } from "./generation-progress-service.js";
import type { ModelGateway } from "./gateway/index.js";
import type { AuditService } from "../../observability/audit-service.js";
import type { OrganizationStore } from "../organizations/organization-store.js";
import type { NotificationService } from "../notifications/notification-service.js";
import type { EntitlementService } from "../commerce/entitlement-service.js";
import type { MindMapService } from "../study/mind-map-service.js";
import type { PersonalSummaryStore } from "../study/personal-summary-store.js";
import { PackExportService, type AvanaPackSectionType } from "./pack-export-service.js";
import { ProtectedPackLicenseService } from "./protected-pack-license-service.js";
import type { ProtectedPackLicenseStore } from "./protected-pack-license-store.js";

export interface GenerationRouteOptions {
  sessionService: AuthMiddlewareDeps["sessionService"];
  userStore: AuthMiddlewareDeps["userStore"];
  documentStore: DocumentStore;
  documentChunkStore: DocumentChunkStore;
  generatedContentStore: GeneratedContentStore;
  generatedContentCitationStore: GeneratedContentCitationStore;
  generationJobStore: GenerationJobStore;
  queue: GenerationQueue;
  gateway: ModelGateway;
  adminGateway?: ModelGateway;
  organizationStore?: OrganizationStore;
  auditService?: AuditService;
  courseStore?: CourseStore;
  coursePublicationStore?: CoursePublicationStore;
  moduleStore?: ModuleStore;
  lessonStore?: LessonStore;
  flashcardStore?: FlashcardStore;
  quizStore?: QuizStore;
  quizQuestionStore?: QuizQuestionStore;
  systemOrganizationId?: OrganizationId;
  generationChunkStore?: GenerationChunkStore;
  generationProgressStore?: GenerationProgressStore;
  generationProgressService?: GenerationProgressService;
  notificationService?: NotificationService;
  pricingConfig?: ModelPricingConfig;
  referencePricingProvider?: () => Promise<ReferencePricingBaseline>;
  walletService?: WalletService;
  walletStore?: WalletStore;
  entitlementService?: EntitlementService;
  questionPatternStore?: import("./question-patterns-store.js").QuestionPatternStore;
  sourcePackStore?: import("../source-packs/source-pack-store.js").SourcePackStore;
  mindMapService?: MindMapService;
  personalSummaryStore?: PersonalSummaryStore;
  protectedPackLicenseStore?: ProtectedPackLicenseStore;
  protectedPackActivationUrl?: string;
  serverEncryptionKey?: string | Buffer;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const generationRoutes: FastifyPluginAsync<
  GenerationRouteOptions
> = async (app, opts) => {
  const {
    sessionService,
    userStore,
    documentStore,
    documentChunkStore,
    generatedContentStore,
    generatedContentCitationStore,
    generationJobStore,
    queue,
    gateway,
    adminGateway,
    auditService,
    walletService,
    walletStore,
    organizationStore,
  } = opts;

  const { requireAuth } = makeAuthMiddleware({ sessionService, userStore });
  const service = new GenerationService(
    generatedContentStore,
    generatedContentCitationStore,
    gateway,
    documentStore,
    documentChunkStore,
    defaultPolicy,
    auditService,
    opts.organizationStore,
    opts.moduleStore,
    opts.lessonStore,
    opts.flashcardStore,
    opts.quizStore,
    opts.quizQuestionStore,
    opts.courseStore,
    opts.systemOrganizationId,
    opts.generationChunkStore,
    generationJobStore,
    opts.generationProgressService,
    opts.notificationService,
    undefined,
    undefined,
    undefined,
    undefined,
    opts.pricingConfig,
    opts.referencePricingProvider,
    opts.entitlementService,
  );

  const adminService = adminGateway
    ? new GenerationService(
        generatedContentStore,
        generatedContentCitationStore,
        adminGateway,
        documentStore,
        documentChunkStore,
        defaultPolicy,
        auditService,
        opts.organizationStore,
        opts.moduleStore,
        opts.lessonStore,
        opts.flashcardStore,
        opts.quizStore,
        opts.quizQuestionStore,
        opts.courseStore,
        opts.systemOrganizationId,
        opts.generationChunkStore,
        generationJobStore,
        opts.generationProgressService,
        opts.notificationService,
        undefined,
        undefined,
        undefined,
        undefined,
        opts.pricingConfig,
        opts.referencePricingProvider,
        opts.entitlementService,
      )
    : undefined;

  if (opts.questionPatternStore) {
    service.setQuestionPatternStore(opts.questionPatternStore);
    if (adminService) {
      adminService.setQuestionPatternStore(opts.questionPatternStore);
    }
  }

  if (opts.sourcePackStore) {
    service.setSourcePackStore(opts.sourcePackStore);
    if (adminService) {
      adminService.setSourcePackStore(opts.sourcePackStore);
    }
  }

  if (opts.personalSummaryStore) {
    service.contentStatusService.setPersonalSummaryStore(opts.personalSummaryStore);
    if (adminService) {
      adminService.contentStatusService.setPersonalSummaryStore(opts.personalSummaryStore);
    }
  }

  function getActor(request: unknown): Actor {
    const reqAny = request as {
      user?: {
        userId: string;
        email: string;
        role: string;
        globalRole?: string | null;
      };
    };
    if (!reqAny.user) {
      throw new DomainError("unauthorized", "Not signed in");
    }
    return {
      userId: reqAny.user.userId as Actor["userId"],
      role: reqAny.user.role as Actor["role"],
      globalRole: (reqAny.user.globalRole as import("@avana/domain").Role) ?? null,
    };
  }

  /**
   * Helper to validate and extract organization ID from params.
   */
  function getOrganizationId(params: {
    organizationId: string;
  }): OrganizationId {
    if (!params.organizationId || !UUID_RE.test(params.organizationId)) {
      throw new DomainError("bad_request", "Invalid organization ID");
    }
    return params.organizationId as OrganizationId;
  }

  /**
   * Helper to validate and extract document ID from params.
   */
  function getDocumentId(params: { documentId: string }): DocumentId {
    return parseDocumentId(params.documentId, "documentId");
  }

  async function resolveCourseIdForActor(
    rawParam: string,
    actor: Actor,
  ): Promise<CourseId> {
    if (!rawParam || !rawParam.trim()) {
      throw new DomainError("bad_request", "Invalid course ID");
    }
    const clean = rawParam.trim();
    if (actor.role === "platform_admin" || actor.globalRole === "platform_admin") {
      if (opts.courseStore && typeof opts.courseStore.findByIdOrSlug === "function") {
        const resolved = await opts.courseStore.findByIdOrSlug(clean);
        if (resolved && resolved.course && resolved.course.deletedAt === null) {
          return resolved.course.id;
        }
      }
      if (opts.courseStore && typeof opts.courseStore.findById === "function" && UUID_RE.test(clean)) {
        const course = await opts.courseStore.findById(clean as CourseId);
        if (course && course.deletedAt === null) {
          return course.id;
        }
      }
      throw new DomainError("not_found", "Course not found");
    }

    if (opts.courseStore && typeof opts.courseStore.findByIdOrSlugForUser === "function") {
      const resolved = await opts.courseStore.findByIdOrSlugForUser(
        clean,
        actor.userId,
        opts.systemOrganizationId,
      );
      if (!resolved || !resolved.course || resolved.course.deletedAt !== null) {
        throw new DomainError("not_found", "Course not found");
      }
      return resolved.course.id;
    }
    if (opts.courseStore && typeof opts.courseStore.findByIdForUser === "function") {
      if (UUID_RE.test(clean)) {
        const course = await opts.courseStore.findByIdForUser(
          clean as CourseId,
          actor.userId,
          opts.systemOrganizationId,
        );
        if (!course || course.deletedAt !== null) {
          throw new DomainError("not_found", "Course not found");
        }
        return course.id;
      }
      if (typeof opts.courseStore.findByIdOrSlug === "function") {
        const resolved = await opts.courseStore.findByIdOrSlug(clean);
        if (resolved && resolved.course && resolved.course.deletedAt === null) {
          const userCourse = await opts.courseStore.findByIdForUser(
            resolved.course.id,
            actor.userId,
            opts.systemOrganizationId,
          );
          if (!userCourse || userCourse.deletedAt !== null) {
            throw new DomainError("forbidden", "You do not have access to this course");
          }
          return userCourse.id;
        }
      }
      throw new DomainError("not_found", "Course not found");
    }
    if (opts.courseStore && typeof opts.courseStore.findByIdOrSlug === "function") {
      const resolved = await opts.courseStore.findByIdOrSlug(clean);
      if (resolved && resolved.course && resolved.course.deletedAt === null) {
        return resolved.course.id;
      }
    }
    if (UUID_RE.test(clean)) {
      return clean as CourseId;
    }
    throw new DomainError("bad_request", "Invalid course ID");
  }

  /**
   * Helper to validate and extract generated content ID from params.
   */
  function getContentId(params: { contentId: string }): GeneratedContentId {
    return parseGeneratedContentId(params.contentId, "contentId");
  }

  // -----------------------------------------------------------------------
  // GET /v1/organizations/:organizationId/courses/:courseId/documents/:documentId/content-status
  // GET /v1/organizations/:organizationId/documents/:documentId/content-status
  // -----------------------------------------------------------------------
  const handleGetContentStatus = async (request: unknown) => {
    const req = request as {
      params: {
        organizationId: string;
        courseId?: string;
        documentId: string;
      };
      id: string;
    };
    const actor = getActor(req);
    const organizationId = getOrganizationId(req.params);
    const documentId = getDocumentId(req.params);
    const courseId = req.params.courseId ? await resolveCourseIdForActor(req.params.courseId, actor) : undefined;

    const status = await service.getDocumentContentStatus(
      actor,
      organizationId,
      documentId,
      courseId,
    );

    return {
      ...status,
      request_id: req.id,
    };
  };

  app.get(
    "/v1/organizations/:organizationId/courses/:courseId/documents/:documentId/content-status",
    { preHandler: [requireAuth] },
    handleGetContentStatus,
  );

  app.get(
    "/v1/organizations/:organizationId/documents/:documentId/content-status",
    { preHandler: [requireAuth] },
    handleGetContentStatus,
  );

  // -----------------------------------------------------------------------
  // POST /v1/organizations/:organizationId/courses/:courseId/documents/:documentId/estimate-cost
  // POST /v1/organizations/:organizationId/documents/:documentId/estimate-cost
  // -----------------------------------------------------------------------
  const handleEstimateCost = async (request: unknown) => {
    const req = request as {
      params: {
        organizationId: string;
        courseId?: string;
        documentId: string;
      };
      body?: {
        types?: string[];
        lesson?: boolean;
        flashcards?: boolean;
        exam?: boolean;
        review_summary?: boolean;
        mind_map?: boolean;
      };
      id: string;
    };
    const actor = getActor(req);
    const organizationId = getOrganizationId(req.params);
    const documentId = getDocumentId(req.params);
    const courseId = req.params.courseId ? await resolveCourseIdForActor(req.params.courseId, actor) : undefined;

    const body = req.body ?? {};
    let requestedTypes: GeneratedContentType[] = [];
    if (Array.isArray(body.types) && body.types.length > 0) {
      requestedTypes = body.types as GeneratedContentType[];
    } else {
      if (body.lesson === true) requestedTypes.push("lesson");
      if (body.flashcards === true) requestedTypes.push("flashcard");
      if (body.exam === true) requestedTypes.push("quiz");
      if (body.review_summary === true) requestedTypes.push("review_summary");
      if (body.mind_map === true) requestedTypes.push("mind_map");
    }
    if (requestedTypes.length === 0) {
      requestedTypes = ["lesson", "flashcard", "quiz", "review_summary"];
    }

    if (opts.courseStore && courseId) {
      const sysOrgId =
        opts.systemOrganizationId ??
        (process.env.SYSTEM_ORGANIZATION_ID as OrganizationId);
      const course = await opts.courseStore.findById(courseId);
      if (course && isOfficialCourse(course, sysOrgId)) {
        if (!canManageOfficialContent(actor, sysOrgId)) {
          throw new DomainError(
            "forbidden",
            "امکان تولید یا تخمین هزینه محتوا برای دوره‌های رسمی آوانا وجود ندارد.",
          );
        }
      }
    }

    const estimate = await service.estimateCostForDocument(
      actor,
      organizationId,
      documentId,
      requestedTypes,
      courseId,
    );

    return {
      request_id: req.id,
      estimated_price_toman: estimate.userPrice.totalPriceToman,
      formatted_price: estimate.userPrice.formattedTotalPrice,
      currency: estimate.currency,
      disclaimer: estimate.disclaimer,
      stage_prices: {
        lesson: estimate.userPrice.stagePrices.lesson?.roundedPriceToman,
        flashcard: estimate.userPrice.stagePrices.flashcard?.roundedPriceToman,
        quiz: estimate.userPrice.stagePrices.quiz?.roundedPriceToman,
        review_summary:
          estimate.userPrice.stagePrices.review_summary?.roundedPriceToman,
        mind_map: estimate.userPrice.stagePrices.mind_map?.roundedPriceToman,
      },
    };
  };

  app.post(
    "/v1/organizations/:organizationId/courses/:courseId/documents/:documentId/estimate-cost",
    { preHandler: [requireAuth] },
    handleEstimateCost,
  );

  app.post(
    "/v1/organizations/:organizationId/documents/:documentId/estimate-cost",
    { preHandler: [requireAuth] },
    handleEstimateCost,
  );

  // -----------------------------------------------------------------------
  // POST /v1/organizations/:organizationId/courses/:courseId/documents/:documentId/generate
  // POST /v1/organizations/:organizationId/documents/:documentId/generate
  // Shared handler; standalone route works without courseId.
  // -----------------------------------------------------------------------
  const handleGenerateDocument = async (request: unknown, reply: { code: (code: number) => unknown }) => {
      const req = request as {
        id: string;
        params: {
          organizationId: string;
          courseId?: string;
          documentId: string;
        };
        body?: {
          types?: string[];
          lesson?: boolean;
          flashcards?: boolean;
          exam?: boolean;
          review_summary?: boolean;
          mind_map?: boolean;
          force?: boolean;
          prompt_version?: string;
          question_pattern_id?: string | null;
          question_pattern_version?: number | null;
          question_pattern_ids?: string[] | null;
        };
      };
      const actor = getActor(req);
      const params = req.params;
      const organizationId = getOrganizationId(params);
      const documentId = getDocumentId(params);
      const explicitCourseId = params.courseId
        ? await resolveCourseIdForActor(params.courseId, actor)
        : undefined;

      const body = req.body ?? {};

      let requestedTypes: GeneratedContentType[] = [];
      if (Array.isArray(body.types) && body.types.length > 0) {
        requestedTypes = body.types as GeneratedContentType[];
      } else {
        if (body.lesson === true) requestedTypes.push("lesson");
        if (body.flashcards === true) requestedTypes.push("flashcard");
        if (body.exam === true) requestedTypes.push("quiz");
        if (body.review_summary === true) requestedTypes.push("review_summary");
        if (body.mind_map === true) requestedTypes.push("mind_map");
      }
      if (requestedTypes.length === 0) {
        requestedTypes = ["lesson"];
      }

      // Authorization: the queue job will itself call GenerationService which
      // re-authorizes `content:generate`. We still resolve the document here to
      // fail fast (non-disclosing 404) before enqueueing.
      const doc = await documentStore.findByIdForOrganization(
        documentId,
        organizationId,
      );
      if (!doc) {
        throw new DomainError("not_found", "Document not found");
      }

      const courseId = explicitCourseId ?? doc.courseId ?? undefined;

      // Course validation & authorization check when a course is specified
      if (opts.courseStore && courseId) {
        const sysOrgId =
          opts.systemOrganizationId ??
          (process.env.SYSTEM_ORGANIZATION_ID as OrganizationId);
        const course = await opts.courseStore.findById(courseId);
        if (!course) {
          throw new DomainError("not_found", "Course not found");
        }
        const isOfficial = isOfficialCourse(course, sysOrgId);
        if (isOfficial) {
          if (!canManageOfficialContent(actor, sysOrgId)) {
            throw new DomainError(
              "forbidden",
              "امکان تولید یا ارسال محتوا برای دوره‌های رسمی آوانا وجود ندارد.",
            );
          }
        } else {
          if (course.organizationId !== organizationId) {
            throw new DomainError("forbidden", "Access denied to this course");
          }
        }
      }

      if (explicitCourseId) {
        await assertDocumentAssociatedWithCourse(
          { documentStore: opts.documentStore, sourcePackStore: opts.sourcePackStore },
          documentId,
          explicitCourseId,
          organizationId,
        );
      }

      // Server-side validation against DB content status:
      // Filter out any requested types that already exist in DB.
      // `force: true` is scoped strictly to mind_map regeneration so other types are unaffected.
      const shouldForceMindMap = Boolean(
        body.force === true && requestedTypes.includes("mind_map"),
      );
      const contentStatus = await service.getDocumentContentStatus(
        actor,
        organizationId,
        documentId,
        courseId,
      );

      const nonExistingTypes = requestedTypes.filter((t) => {
        if (t === "lesson" && contentStatus.lesson.generated) return false;
        if (t === "flashcard" && contentStatus.flashcards.generated) return false;
        if (t === "quiz" && contentStatus.exam.generated) return false;
        if (t === "mind_map" && contentStatus.mind_map?.generated && !shouldForceMindMap) {
          return false;
        }
        return true;
      });

      if (nonExistingTypes.length === 0) {
        throw new DomainError(
          "conflict",
          "تمام محتواهای درخواستی از قبل برای این فایل وجود دارند.",
        );
      }

      const isActorAdmin =
        actor.role === "platform_admin" ||
        actor.role === "organization_admin" ||
        actor.role === "course_editor";
      const generationContext: GenerationContext = isActorAdmin ? "admin" : "public";

      // 0. Validate requested question patterns before taking any reservation or billing action
      let resolvedPatternId: import("@avana/domain").QuestionPatternId | undefined;
      let resolvedPatternVersion: number | undefined;
      let resolvedPatternIds: import("@avana/domain").QuestionPatternId[] | undefined;

      const rawPatternIds: string[] = [];
      if (Array.isArray(body.question_pattern_ids)) {
        for (const id of body.question_pattern_ids) {
          if (typeof id === "string" && id.trim()) {
            rawPatternIds.push(id.trim());
          }
        }
      }
      if (typeof body.question_pattern_id === "string" && body.question_pattern_id.trim()) {
        rawPatternIds.push(body.question_pattern_id.trim());
      }
      const requestedPatternIds = Array.from(new Set(rawPatternIds)) as import("@avana/domain").QuestionPatternId[];

      if (requestedPatternIds.length > 0) {
        if (!opts.questionPatternStore) {
          throw new DomainError("bad_request", "سرویس الگوهای سؤال در دسترس نیست.");
        }
        const patterns = await opts.questionPatternStore.findByIds(requestedPatternIds);
        const foundMap = new Map(patterns.map((p) => [p.id, p]));

        for (const id of requestedPatternIds) {
          const pattern = foundMap.get(id);
          if (!pattern || pattern.deletedAt) {
            throw new DomainError("bad_request", `الگوی سؤال درخواستی با شناسه ${id} نامعتبر یا حذف‌شده است.`);
          }
          if (!isActorAdmin && !pattern.isActive) {
            throw new DomainError("bad_request", `الگوی سؤال درخواستی با شناسه ${id} غیرفعال است.`);
          }
        }

        const validPatterns = requestedPatternIds
          .map((id) => foundMap.get(id)!)
          .filter((p) => (isActorAdmin ? !p.deletedAt : p.isActive && !p.deletedAt));

        if (validPatterns.length > 0) {
          resolvedPatternIds = validPatterns.map((p) => p.id);
          resolvedPatternId = validPatterns[0].id;
          resolvedPatternVersion =
            typeof body.question_pattern_version === "number"
              ? body.question_pattern_version
              : validPatterns[0].version;
        }
      }

      // 1. Concurrency control: atomically reserve document for generation.
      // If already generating or pending_generation, reject with HTTP 409 conflict.
      let reservation: { previousStatus: typeof doc.status; document: typeof doc } | undefined;
      if (documentStore.reserveForGeneration) {
        reservation = await documentStore.reserveForGeneration(documentId, organizationId);
      } else {
        if (doc.status === "generating" || doc.status === "pending_generation") {
          reservation = undefined;
        } else {
          const prev = doc.status;
          const updatedDoc = await documentStore.update({
            ...doc,
            status: "pending_generation",
            updatedAt: new Date().toISOString(),
          });
          reservation = { previousStatus: prev, document: updatedDoc };
        }
      }

      if (!reservation) {
        throw new DomainError(
          "conflict",
          "این سند در حال حاضر در حال پردازش یا تولید محتوا است. لطفاً منتظر بمانید.",
        );
      }

      // Pre-generate generation job ID so the exact same ID is used for debit, job row, queue, and refund.
      const jobId = randomUUID() as GenerationJobId;
      const generationKey = `doc:${documentId}:async:${randomUUID()}`;

      // 2. Billing: For public generation, charge user wallet via calculateReferenceBasedUserPrice
      if (generationContext === "public") {
        if (!walletService) {
          throw new DomainError("bad_request", "Wallet service is not configured");
        }

        const estimate = await service.estimateCostForDocument(
          actor,
          organizationId,
          documentId,
          nonExistingTypes,
          courseId,
        );

        const chargedAmountToman = estimate.userPrice.totalPriceToman;

        if (chargedAmountToman > 0) {
          try {
            await walletService.debit({
              userId: actor.userId,
              amount: chargedAmountToman,
              source: "content_generation",
              referenceType: "generation_job",
              referenceId: jobId,
              idempotencyKey: `generation-debit:${jobId}`,
              metadata: {
                jobId,
                documentId,
                courseId,
                organizationId,
                types: nonExistingTypes,
                chargedAmountToman,
              },
            });
          } catch (debitErr) {
            // Restore document status to its state prior to reservation
            await documentStore.update({
              ...reservation.document,
              status: reservation.previousStatus,
              updatedAt: new Date().toISOString(),
            });
            throw debitErr;
          }
        }
      }

      // Synchronously mark generation progress as queued so immediate GET /generation/active
      // or frontend invalidations instantly see the queued item before worker starts.
      await service.progressService.queue(documentId, organizationId);

      // 3. Enqueue generation job with pre-allocated jobId
      let result;
      try {
        result = await queue.enqueueGenerationJob({
          jobId,
          requestId: req.id,
          actorUserId: actor.userId,
          actorRole: actor.role,
          organizationId,
          documentId,
          courseId: courseId as never,
          types: nonExistingTypes,
          promptVersion: body.prompt_version,
          generationKey,
          force: shouldForceMindMap ? true : undefined,
          generationContext,
          questionPatternId: resolvedPatternId,
          questionPatternVersion: resolvedPatternVersion,
          questionPatternIds: resolvedPatternIds,
        });
      } catch (enqueueErr) {
        // Enqueue compensation: refund debit if public generation was charged
        if (generationContext === "public" && walletService && walletStore) {
          await refundGenerationJobDebit({
            walletService,
            walletStore,
            jobId,
            actorUserId: actor.userId,
            documentId,
            organizationId,
            reason: "enqueue_failed",
          });
        }

        // Restore document status and mark progress failed
        await documentStore.update({
          ...reservation.document,
          status: reservation.previousStatus,
          updatedAt: new Date().toISOString(),
        });
        await service.progressService.fail(
          documentId,
          organizationId,
          enqueueErr instanceof Error ? enqueueErr.message : "خطا در صف‌بندی عملیات تولید محتوا.",
        );

        throw enqueueErr;
      }

      // Async job accepted — return 202 with the job id the client polls.
      reply.code(202);
      return {
        request_id: req.id,
        job_id: result.generationJobId,
        status: result.status,
      };
  };

  app.post(
    "/v1/organizations/:organizationId/courses/:courseId/documents/:documentId/generate",
    { preHandler: [requireAuth] },
    handleGenerateDocument,
  );

  app.post(
    "/v1/organizations/:organizationId/documents/:documentId/generate",
    { preHandler: [requireAuth] },
    handleGenerateDocument,
  );

  // -----------------------------------------------------------------------
  // POST /v1/organizations/:organizationId/courses/:courseId/generate
  // Multi-source unified content generation endpoint.
  // -----------------------------------------------------------------------
  app.post(
    "/v1/organizations/:organizationId/courses/:courseId/generate",
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const actor = getActor(request);
      const params = request.params as {
        organizationId: string;
        courseId: string;
      };
      const organizationId = getOrganizationId(params);
      const courseId = await resolveCourseIdForActor(params.courseId, actor);

      const body = (request.body ?? {}) as {
        sources?: Array<{ documentId: string; order?: number }>;
        types?: string[];
        prompt_version?: string;
        question_pattern_id?: string | null;
        question_pattern_version?: number | null;
        question_pattern_ids?: string[] | null;
      };

      // 1. Validate sources input
      const normalizedSources = normalizeGenerationSources(body.sources);

      // 2. Authorize course access
      if (opts.courseStore) {
        const sysOrgId =
          opts.systemOrganizationId ??
          (process.env.SYSTEM_ORGANIZATION_ID as OrganizationId);
        const course = await opts.courseStore.findById(courseId);
        if (!course) {
          throw new DomainError("not_found", "Course not found");
        }
        const isOfficial = isOfficialCourse(course, sysOrgId);
        if (isOfficial) {
          if (!canManageOfficialContent(actor, sysOrgId)) {
            throw new DomainError(
              "forbidden",
              "امکان تولید یا ارسال محتوا برای دوره‌های رسمی آوانا وجود ندارد.",
            );
          }
        } else {
          if (course.organizationId !== organizationId) {
            throw new DomainError("forbidden", "Access denied to this course");
          }
        }
      }

      // 3. Verify all source documents belong to org, course, and are in extracted/ready state
      const sourceDocs: DocumentRecord[] = [];
      for (const s of normalizedSources) {
        const doc = await assertDocumentAssociatedWithCourse(
          { documentStore, sourcePackStore: opts.sourcePackStore },
          s.documentId,
          courseId,
          organizationId,
        );
        const allowedStatuses = ["extracted", "review_pending", "ready"];
        if (!allowedStatuses.includes(doc.status)) {
          throw new DomainError(
            "conflict",
            `Document ${s.documentId} is not in a valid state for generation (status: ${doc.status})`,
          );
        }
        sourceDocs.push(doc);
      }

      // Resolve requested content types
      let requestedTypes: GeneratedContentType[] = ["lesson", "flashcard", "quiz", "review_summary"];
      if (Array.isArray(body.types) && body.types.length > 0) {
        requestedTypes = body.types as GeneratedContentType[];
      }

      const isActorAdmin =
        actor.role === "platform_admin" ||
        actor.role === "organization_admin" ||
        actor.role === "course_editor";
      const generationContext: GenerationContext = isActorAdmin ? "admin" : "public";

      // 0. Validate requested question patterns before taking any reservation or billing action
      let resolvedPatternId: import("@avana/domain").QuestionPatternId | undefined;
      let resolvedPatternVersion: number | undefined;
      let resolvedPatternIds: import("@avana/domain").QuestionPatternId[] | undefined;

      const rawPatternIds: string[] = [];
      if (Array.isArray(body.question_pattern_ids)) {
        for (const id of body.question_pattern_ids) {
          if (typeof id === "string" && id.trim()) {
            rawPatternIds.push(id.trim());
          }
        }
      }
      if (typeof body.question_pattern_id === "string" && body.question_pattern_id.trim()) {
        rawPatternIds.push(body.question_pattern_id.trim());
      }
      const requestedPatternIds = Array.from(new Set(rawPatternIds)) as import("@avana/domain").QuestionPatternId[];

      if (requestedPatternIds.length > 0) {
        if (!opts.questionPatternStore) {
          throw new DomainError("bad_request", "سرویس الگوهای سؤال در دسترس نیست.");
        }
        const patterns = await opts.questionPatternStore.findByIds(requestedPatternIds);
        const foundMap = new Map(patterns.map((p) => [p.id, p]));

        for (const id of requestedPatternIds) {
          const pattern = foundMap.get(id);
          if (!pattern || pattern.deletedAt) {
            throw new DomainError("bad_request", `الگوی سؤال درخواستی با شناسه ${id} نامعتبر یا حذف‌شده است.`);
          }
          if (!isActorAdmin && !pattern.isActive) {
            throw new DomainError("bad_request", `الگوی سؤال درخواستی با شناسه ${id} غیرفعال است.`);
          }
        }

        const validPatterns = requestedPatternIds
          .map((id) => foundMap.get(id)!)
          .filter((p) => (isActorAdmin ? !p.deletedAt : p.isActive && !p.deletedAt));

        if (validPatterns.length > 0) {
          resolvedPatternIds = validPatterns.map((p) => p.id);
          resolvedPatternId = validPatterns[0].id;
          resolvedPatternVersion =
            typeof body.question_pattern_version === "number"
              ? body.question_pattern_version
              : validPatterns[0].version;
        }
      }

      // 4. Concurrency control: atomically reserve ALL documents
      const reservedDocs: Array<{ doc: DocumentRecord; prevStatus: DocumentRecord["status"] }> = [];
      try {
        for (const doc of sourceDocs) {
          let res: { previousStatus: DocumentRecord["status"]; document: DocumentRecord } | undefined;
          if (documentStore.reserveForGeneration) {
            res = await documentStore.reserveForGeneration(doc.id, organizationId);
          } else {
            if (doc.status === "generating" || doc.status === "pending_generation") {
              res = undefined;
            } else {
              const prev = doc.status;
              const updatedDoc = await documentStore.update({
                ...doc,
                status: "pending_generation",
                updatedAt: new Date().toISOString(),
              });
              res = { previousStatus: prev, document: updatedDoc };
            }
          }

          if (!res) {
            throw new DomainError(
              "conflict",
              `سند ${doc.originalName} در حال حاضر در حال پردازش یا تولید محتوا است.`,
            );
          }
          reservedDocs.push({ doc: res.document, prevStatus: res.previousStatus });
        }
      } catch (reserveErr) {
        // Rollback already-reserved documents
        for (const r of reservedDocs) {
          await documentStore.update({
            ...r.doc,
            status: r.prevStatus,
            updatedAt: new Date().toISOString(),
          });
        }
        throw reserveErr;
      }

      const primarySource = normalizedSources[0];
      const jobId = randomUUID() as GenerationJobId;
      const generationKey = `multi:${courseId}:${randomUUID()}`;

      // 5. Billing: Single charge for aggregate multi-source generation
      if (generationContext === "public") {
        if (!walletService) {
          throw new DomainError("bad_request", "Wallet service is not configured");
        }

        const estimate = await service.estimateCostForSources(
          actor,
          organizationId,
          normalizedSources.map((s) => s.documentId),
          requestedTypes,
          courseId,
        );

        const chargedAmountToman = estimate.userPrice.totalPriceToman;

        if (chargedAmountToman > 0) {
          try {
            await walletService.debit({
              userId: actor.userId,
              amount: chargedAmountToman,
              source: "content_generation",
              referenceType: "generation_job",
              referenceId: jobId,
              idempotencyKey: `generation-debit:${jobId}`,
              metadata: {
                jobId,
                documentId: primarySource.documentId,
                courseId,
                organizationId,
                sourcesCount: normalizedSources.length,
                types: requestedTypes,
                chargedAmountToman,
              },
            });
          } catch (debitErr) {
            // Revert all reservations
            for (const r of reservedDocs) {
              await documentStore.update({
                ...r.doc,
                status: r.prevStatus,
                updatedAt: new Date().toISOString(),
              });
            }
            throw debitErr;
          }
        }
      }

      // Mark progress as queued for primary document
      await service.progressService.queue(primarySource.documentId, organizationId);

      // 6. Enqueue generation job with primary documentId and all sources
      let result;
      try {
        result = await queue.enqueueGenerationJob({
          jobId,
          requestId: request.id,
          actorUserId: actor.userId,
          actorRole: actor.role,
          organizationId,
          documentId: primarySource.documentId,
          courseId: courseId as never,
          types: requestedTypes,
          promptVersion: body.prompt_version,
          generationKey,
          generationContext,
          sources: normalizedSources,
          questionPatternId: resolvedPatternId,
          questionPatternVersion: resolvedPatternVersion,
          questionPatternIds: resolvedPatternIds,
        });
      } catch (enqueueErr) {
        if (generationContext === "public" && walletService && walletStore) {
          await refundGenerationJobDebit({
            walletService,
            walletStore,
            jobId,
            actorUserId: actor.userId,
            documentId: primarySource.documentId,
            organizationId,
            reason: "enqueue_failed",
          });
        }

        for (const r of reservedDocs) {
          await documentStore.update({
            ...r.doc,
            status: r.prevStatus,
            updatedAt: new Date().toISOString(),
          });
        }
        await service.progressService.fail(
          primarySource.documentId,
          organizationId,
          enqueueErr instanceof Error ? enqueueErr.message : "خطا در صف‌بندی عملیات تولید محتوا.",
        );

        throw enqueueErr;
      }

      reply.code(202);
      return {
        request_id: request.id,
        job_id: result.generationJobId,
        status: result.status,
      };
    },
  );

  // -----------------------------------------------------------------------
  // POST /v1/organizations/:organizationId/courses/:courseId/estimate-cost
  // Estimate cost for multi-source unified generation.
  // -----------------------------------------------------------------------
  app.post(
    "/v1/organizations/:organizationId/courses/:courseId/estimate-cost",
    { preHandler: [requireAuth] },
    async (request) => {
      const actor = getActor(request);
      const params = request.params as {
        organizationId: string;
        courseId: string;
      };
      const organizationId = getOrganizationId(params);
      const courseId = await resolveCourseIdForActor(params.courseId, actor);

      if (opts.courseStore) {
        const sysOrgId =
          opts.systemOrganizationId ??
          (process.env.SYSTEM_ORGANIZATION_ID as OrganizationId);
        const course = await opts.courseStore.findById(courseId);
        if (course && isOfficialCourse(course, sysOrgId)) {
          if (!canManageOfficialContent(actor, sysOrgId)) {
            throw new DomainError(
              "forbidden",
              "امکان تولید یا تخمین هزینه محتوا برای دوره‌های رسمی آوانا وجود ندارد.",
            );
          }
        }
      }

      const body = (request.body ?? {}) as {
        sources?: Array<{ documentId: string; order?: number }>;
        types?: string[];
      };

      const normalizedSources = normalizeGenerationSources(body.sources);
      const requestedTypes =
        Array.isArray(body.types) && body.types.length > 0
          ? (body.types as GeneratedContentType[])
          : (["lesson", "flashcard", "quiz", "review_summary"] as GeneratedContentType[]);

      const estimate = await service.estimateCostForSources(
        actor,
        organizationId,
        normalizedSources.map((s) => s.documentId),
        requestedTypes,
        courseId,
      );

      return {
        request_id: request.id,
        estimate,
      };
    },
  );

  // -----------------------------------------------------------------------
  // GET /v1/organizations/:organizationId/courses/:courseId/documents/:documentId/generate/jobs/:jobId
  // GET /v1/organizations/:organizationId/documents/:documentId/generate/jobs/:jobId
  // Returns the generation job lifecycle (queued/running/succeeded/failed).
  // -----------------------------------------------------------------------
  const handleGetGenerationJob = async (request: unknown) => {
    const req = request as {
      params: {
        organizationId: string;
        courseId?: string;
        documentId: string;
        jobId: string;
      };
      id: string;
    };
    const actor = getActor(req);
    const organizationId = getOrganizationId(req.params);
    const documentId = getDocumentId(req.params);
    const jobId = parseGenerationJobId(req.params.jobId, "jobId");

    // Authorization: content:review required to read job lifecycle.
    await service.authorize(actor, organizationId, "content:review");

    const doc = await documentStore.findByIdForOrganization(
      documentId,
      organizationId,
    );
    if (!doc) {
      throw new DomainError("not_found", "Document not found");
    }

    const job = await generationJobStore.findByIdForOrganization(
      jobId,
      organizationId,
    );
    if (!job || job.documentId !== documentId) {
      throw new DomainError("not_found", "Generation job not found");
    }

    const requestedTypes = normalizeRequestedContentTypes(job.type);
    const progress = await service.getGenerationProgress(
      documentId,
      organizationId,
      requestedTypes,
    );

    return {
      request_id: req.id,
      job: {
        id: job.id,
        organization_id: job.organizationId,
        document_id: job.documentId,
        course_id: job.courseId,
        type: job.type,
        status: job.status,
        attempts: job.attempts,
        error_code: job.errorCode,
        error_message: job.errorMessage,
        created_at: job.createdAt,
        updated_at: job.updatedAt,
        started_at: job.startedAt,
        completed_at: job.completedAt,
        progress,
      },
    };
  };

  app.get(
    "/v1/organizations/:organizationId/courses/:courseId/documents/:documentId/generate/jobs/:jobId",
    { preHandler: [requireAuth] },
    handleGetGenerationJob,
  );

  app.get(
    "/v1/organizations/:organizationId/documents/:documentId/generate/jobs/:jobId",
    { preHandler: [requireAuth] },
    handleGetGenerationJob,
  );

  // -----------------------------------------------------------------------
  // GET /v1/organizations/:organizationId/documents/:documentId/mind-map
  // GET /v1/organizations/:organizationId/courses/:courseId/documents/:documentId/mind-map
  // Reads the latest document-level mind_map directly from generated_contents
  // without requiring a Course or Module association.
  // -----------------------------------------------------------------------
  const handleGetDocumentMindMap = async (request: unknown) => {
    const req = request as {
      params: {
        organizationId: string;
        courseId?: string;
        documentId: string;
      };
      id: string;
    };
    const actor = getActor(req);
    const organizationId = getOrganizationId(req.params);
    const documentId = getDocumentId(req.params);

    const contents = await service.listByDocument(
      actor,
      organizationId,
      documentId,
    );

    const mindMapContents = contents
      .filter((c) => c.type === "mind_map" && c.payload && typeof c.payload === "object")
      .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime());

    const latest = mindMapContents[0];
    if (!latest) {
      return {
        request_id: req.id,
        has_mind_map: false,
        mind_map: null,
      };
    }

    const rawPayload = latest.payload as {
      title?: string;
      aiBase?: Record<string, unknown>;
      promptVersion?: string;
      model?: string;
    };

    return {
      request_id: req.id,
      has_mind_map: Boolean(rawPayload.aiBase),
      mind_map: {
        id: latest.id,
        document_id: latest.document_id,
        course_id: latest.course_id,
        status: latest.status,
        title: rawPayload.title ?? "نقشه ذهنی",
        aiBase: rawPayload.aiBase ?? null,
        model: latest.model ?? rawPayload.model ?? null,
        prompt_version: latest.prompt_version ?? rawPayload.promptVersion ?? null,
        token_usage: latest.token_usage,
        created_at: latest.created_at,
        updated_at: latest.updated_at,
      },
    };
  };

  app.get(
    "/v1/organizations/:organizationId/documents/:documentId/mind-map",
    { preHandler: [requireAuth] },
    handleGetDocumentMindMap,
  );

  app.get(
    "/v1/organizations/:organizationId/courses/:courseId/documents/:documentId/mind-map",
    { preHandler: [requireAuth] },
    handleGetDocumentMindMap,
  );

  // -----------------------------------------------------------------------
  // GET /v1/organizations/:organizationId/courses/:courseId/documents/:documentId/generated
  // -----------------------------------------------------------------------
  app.get(
    "/v1/organizations/:organizationId/courses/:courseId/documents/:documentId/generated",
    { preHandler: [requireAuth] },
    async (request, _reply) => {
      const actor = getActor(request);
      const params = request.params as {
        organizationId: string;
        courseId: string;
        documentId: string;
      };
      const query = (request.query as { page?: string; limit?: string }) || {};
      const organizationId = getOrganizationId(params);
      const documentId = getDocumentId(params);

      const contents = await service.listByDocument(
        actor,
        organizationId,
        documentId,
      );

      const sorted = [...contents].sort((a, b) => {
        const timeA = new Date(a.created_at).getTime();
        const timeB = new Date(b.created_at).getTime();
        if (timeA !== timeB) return timeA - timeB;
        return a.id.localeCompare(b.id);
      });

      const total = sorted.length;
      const page = query.page ? Math.max(1, parseInt(query.page, 10)) : 1;
      const limit = query.limit ? Math.max(1, parseInt(query.limit, 10)) : undefined;
      const effectiveLimit = limit ?? total;
      const totalPages = Math.ceil(total / (effectiveLimit || 1)) || 1;

      const paginated = limit !== undefined || query.page !== undefined
        ? sorted.slice((page - 1) * effectiveLimit, page * effectiveLimit)
        : sorted;

      return {
        request_id: request.id,
        contents: paginated,
        pagination: {
          page,
          limit: limit ?? total,
          total,
          totalPages,
          total_pages: totalPages,
          next_cursor: null,
        },
      };
    },
  );

  // -----------------------------------------------------------------------
  // GET /v1/organizations/:organizationId/courses/:courseId/documents/:documentId/generated/:contentId
  // -----------------------------------------------------------------------
  app.get(
    "/v1/organizations/:organizationId/courses/:courseId/documents/:documentId/generated/:contentId",
    { preHandler: [requireAuth] },
    async (request, _reply) => {
      const actor = getActor(request);
      const params = request.params as {
        organizationId: string;
        courseId: string;
        documentId: string;
        contentId: string;
      };
      const organizationId = getOrganizationId(params);
      const documentId = getDocumentId(params);
      const contentId = getContentId(params);

      const content = await service.getGeneratedContent(
        actor,
        organizationId,
        documentId,
        contentId,
      );

      return {
        request_id: request.id,
        content,
      };
    },
  );

  // -----------------------------------------------------------------------
  // GET /v1/organizations/:organizationId/courses/:courseId/documents/:documentId/review-summary
  // GET /v1/organizations/:organizationId/documents/:documentId/review-summary
  // -----------------------------------------------------------------------
  const handleGetReviewSummary = async (request: unknown) => {
    const req = request as {
      params: {
        organizationId: string;
        courseId?: string;
        documentId: string;
      };
      id: string;
    };
    const actor = getActor(req);
    const organizationId = getOrganizationId(req.params);
    const documentId = getDocumentId(req.params);
    const courseId = req.params.courseId ? await resolveCourseIdForActor(req.params.courseId, actor) : undefined;

    const content = await service.getReviewSummaryForDocument(
      actor,
      organizationId,
      documentId,
      courseId,
    );

    return {
      request_id: req.id,
      content: content ?? null,
    };
  };

  app.get(
    "/v1/organizations/:organizationId/courses/:courseId/documents/:documentId/review-summary",
    { preHandler: [requireAuth] },
    handleGetReviewSummary,
  );

  app.get(
    "/v1/organizations/:organizationId/documents/:documentId/review-summary",
    { preHandler: [requireAuth] },
    handleGetReviewSummary,
  );

  // -----------------------------------------------------------------------
  // POST /v1/organizations/:organizationId/courses/:courseId/documents/:documentId/review-summary
  // POST /v1/organizations/:organizationId/documents/:documentId/review-summary
  // -----------------------------------------------------------------------
  const handlePostReviewSummary = async (request: unknown) => {
    const req = request as {
      params: {
        organizationId: string;
        courseId?: string;
        documentId: string;
      };
      body?: { prompt_version?: string; force?: boolean };
      id: string;
    };
    const actor = getActor(req);
    const organizationId = getOrganizationId(req.params);
    const documentId = getDocumentId(req.params);
    const courseId = req.params.courseId ? await resolveCourseIdForActor(req.params.courseId, actor) : undefined;

    const sysOrgId =
      opts.systemOrganizationId ??
      (process.env.SYSTEM_ORGANIZATION_ID as OrganizationId);

    let effectiveOrgId: OrganizationId;

    if (courseId) {
      if (!opts.courseStore) {
        throw new DomainError("bad_request", "Course store is not configured");
      }
      const course = await opts.courseStore.findById(courseId);
      if (!course) {
        throw new DomainError("not_found", "Course not found");
      }

      const isOfficial = isOfficialCourse(course, sysOrgId);
      if (isOfficial) {
        if (!canManageOfficialContent(actor, sysOrgId)) {
          throw new DomainError(
            "forbidden",
            "امکان تولید یا ارسال محتوا برای دوره‌های رسمی آوانا وجود ندارد.",
          );
        }
        const realCourseOrgId = course.organizationId || sysOrgId;
        if (!realCourseOrgId) {
          throw new DomainError("bad_request", "سازمان مالک دوره رسمی یافت نشد.");
        }
        effectiveOrgId = realCourseOrgId;
      } else {
        if (!course.organizationId || course.organizationId !== organizationId) {
          throw new DomainError("forbidden", "Access denied to this course");
        }
        effectiveOrgId = course.organizationId;

        let isActorAdmin =
          actor.role === "platform_admin" ||
          actor.role === "organization_admin" ||
          actor.role === "course_editor";

        if (!isActorAdmin && organizationStore && typeof organizationStore.findMembership === "function") {
          const membership = await organizationStore.findMembership(effectiveOrgId, actor.userId);
          if (membership && (membership.role === "organization_admin" || membership.role === "course_editor")) {
            isActorAdmin = true;
          }
        }

        if (!isActorAdmin) {
          throw new DomainError(
            "forbidden",
            "Direct review summary generation is restricted to course editors and administrators",
          );
        }
      }

      await assertDocumentAssociatedWithCourse(
        { documentStore, sourcePackStore: opts.sourcePackStore },
        documentId,
        courseId,
        effectiveOrgId,
      );
    } else {
      effectiveOrgId = organizationId;

      let isActorAdmin =
        actor.role === "platform_admin" ||
        actor.role === "organization_admin" ||
        actor.role === "course_editor";

      if (!isActorAdmin && organizationStore && typeof organizationStore.findMembership === "function") {
        const membership = await organizationStore.findMembership(effectiveOrgId, actor.userId);
        if (membership && (membership.role === "organization_admin" || membership.role === "course_editor")) {
          isActorAdmin = true;
        }
      }

      if (!isActorAdmin) {
        throw new DomainError(
          "forbidden",
          "Direct review summary generation is restricted to course editors and administrators",
        );
      }

      const doc = await documentStore.findByIdForOrganization(
        documentId,
        effectiveOrgId,
      );
      if (!doc) {
        throw new DomainError("not_found", "Document not found");
      }
    }

    const generationContext: GenerationContext = "admin";

    const targetService = adminService ? adminService : service;

    const content = await targetService.generateReviewSummaryDirect(
      actor,
      effectiveOrgId,
      documentId,
      {
        force: req.body?.force ?? false,
        promptVersion: req.body?.prompt_version,
        courseId,
        generationContext,
      },
    );

    return {
      request_id: req.id,
      content,
    };
  };

  app.post(
    "/v1/organizations/:organizationId/courses/:courseId/documents/:documentId/review-summary",
    { preHandler: [requireAuth] },
    handlePostReviewSummary,
  );

  app.post(
    "/v1/organizations/:organizationId/documents/:documentId/review-summary",
    { preHandler: [requireAuth] },
    handlePostReviewSummary,
  );

  // -----------------------------------------------------------------------
  // GET /v1/organizations/:organizationId/generation/active
  // GET /v1/organizations/:organizationId/courses/:courseId/generation/active
  // Returns all active generation progress items for the authenticated user/org.
  // -----------------------------------------------------------------------
  const handleGetActiveGenerations = async (request: unknown) => {
    const req = request as {
      params: {
        organizationId: string;
        courseId?: string;
      };
      id: string;
    };
    const actor = getActor(req);
    const organizationId = getOrganizationId(req.params);
    const courseId = req.params.courseId ? await resolveCourseIdForActor(req.params.courseId, actor) : undefined;

    const items = await service.getActiveGenerations(
      actor,
      organizationId,
      courseId,
    );

    return {
      request_id: req.id,
      items,
    };
  };

  // -----------------------------------------------------------------------
  // GET /v1/generation/active
  // Returns all active generation progress items across all accessible organizations for the authenticated actor.
  // -----------------------------------------------------------------------
  app.get(
    "/v1/generation/active",
    { preHandler: [requireAuth] },
    async (request) => {
      const req = request as { id: string };
      const actor = getActor(req);
      const items = await service.getGlobalActiveGenerations(actor);
      return {
        request_id: req.id,
        items,
      };
    },
  );

  app.get(
    "/v1/organizations/:organizationId/generation/active",
    { preHandler: [requireAuth] },
    handleGetActiveGenerations,
  );

  app.get(
    "/v1/organizations/:organizationId/courses/:courseId/generation/active",
    { preHandler: [requireAuth] },
    handleGetActiveGenerations,
  );


  // -----------------------------------------------------------------------
  // GET /v1/organizations/:organizationId/documents/:documentId/progress
  // GET /v1/organizations/:organizationId/courses/:courseId/documents/:documentId/progress
  // Returns canonical generation progress for a single document.
  // -----------------------------------------------------------------------
  const handleGetDocumentProgress = async (request: unknown) => {
    const req = request as {
      params: {
        organizationId: string;
        documentId: string;
        courseId?: string;
      };
      id: string;
    };
    const actor = getActor(req);
    const organizationId = getOrganizationId(req.params);
    const documentId = getDocumentId(req.params);
    const courseId = req.params.courseId ? await resolveCourseIdForActor(req.params.courseId, actor) : undefined;

    const result = await service.getDocumentGenerationProgress(
      actor,
      organizationId,
      documentId,
      courseId,
    );

    return {
      request_id: req.id,
      document_id: result.documentId,
      document_name: result.documentName,
      course_id: result.courseId,
      generationProgress: result.generationProgress,
    };
  };

  app.get(
    "/v1/organizations/:organizationId/documents/:documentId/progress",
    { preHandler: [requireAuth] },
    handleGetDocumentProgress,
  );

  app.get(
    "/v1/organizations/:organizationId/courses/:courseId/documents/:documentId/progress",
    { preHandler: [requireAuth] },
    handleGetDocumentProgress,
  );

  // -----------------------------------------------------------------------
  // POST /v1/organizations/:organizationId/courses/:courseId/documents/:documentId/generation/stop
  // POST /v1/organizations/:organizationId/documents/:documentId/generation/stop
  // Stop active or queued generation for a document.
  // -----------------------------------------------------------------------
  const handleStopDocumentGeneration = async (request: unknown) => {
    const req = request as {
      params: {
        organizationId: string;
        documentId: string;
        courseId?: string;
      };
      id: string;
    };
    const actor = getActor(req);
    const organizationId = getOrganizationId(req.params);
    const documentId = getDocumentId(req.params);

    const doc = await documentStore.findByIdForOrganization(
      documentId,
      organizationId,
    );
    if (!doc) {
      throw new DomainError("not_found", "Document not found");
    }

    const result = await service.stopGenerationForDocument(
      actor,
      organizationId,
      documentId,
    );

    // Immediate refund if the job was stopped while queued (or completed stop)
    if (result.status === "stopped" && result.jobId && walletService && walletStore) {
      await refundGenerationJobDebit({
        walletService,
        walletStore,
        jobId: result.jobId,
        actorUserId: actor.userId,
        documentId,
        organizationId,
        reason: "user_stopped_generation",
      });
    }

    return {
      request_id: req.id,
      status: result.status,
      previous_status: result.previousStatus,
      job_id: result.jobId,
    };
  };

  app.post(
    "/v1/organizations/:organizationId/courses/:courseId/documents/:documentId/generation/stop",
    { preHandler: [requireAuth] },
    handleStopDocumentGeneration,
  );

  app.post(
    "/v1/organizations/:organizationId/documents/:documentId/generation/stop",
    { preHandler: [requireAuth] },
    handleStopDocumentGeneration,
  );

  // -----------------------------------------------------------------------
  // POST /v1/organizations/:organizationId/generation/:jobId/stop
  // Stop a specific active or queued generation job.
  // -----------------------------------------------------------------------
  app.post(
    "/v1/organizations/:organizationId/generation/:jobId/stop",
    { preHandler: [requireAuth] },
    async (request, _reply) => {
      const actor = getActor(request);
      const params = request.params as {
        organizationId: string;
        jobId: string;
      };
      const organizationId = getOrganizationId(params);
      const jobId = parseGenerationJobId(params.jobId, "jobId");

      const result = await service.stopGenerationJob(
        actor,
        organizationId,
        jobId,
      );

      // Immediate refund if the job was stopped while queued (or completed stop)
      if (result.status === "stopped" && walletService && walletStore) {
        await refundGenerationJobDebit({
          walletService,
          walletStore,
          jobId,
          actorUserId: actor.userId,
          organizationId,
          reason: "user_stopped_generation",
        });
      }

      return {
        request_id: request.id,
        status: result.status,
        previous_status: result.previousStatus,
        job_id: result.jobId,
      };
    },
  );

  // -----------------------------------------------------------------------
  // DELETE /v1/organizations/:organizationId/courses/:courseId/documents/:documentId/generation
  // DELETE /v1/organizations/:organizationId/documents/:documentId/generation
  // Safely delete generation processes and unaccepted drafts for a document.
  // -----------------------------------------------------------------------
  const handleDeleteDocumentGeneration = async (request: unknown) => {
    const req = request as {
      params: {
        organizationId: string;
        documentId: string;
        courseId?: string;
      };
      id: string;
    };
    const actor = getActor(req);
    const organizationId = getOrganizationId(req.params);
    const documentId = getDocumentId(req.params);

    const doc = await documentStore.findByIdForOrganization(
      documentId,
      organizationId,
    );
    if (!doc) {
      throw new DomainError("not_found", "Document not found");
    }

    const result = await service.deleteGenerationForDocument(
      actor,
      organizationId,
      documentId,
    );

    return {
      request_id: req.id,
      status: result.status,
    };
  };

  app.delete(
    "/v1/organizations/:organizationId/courses/:courseId/documents/:documentId/generation",
    { preHandler: [requireAuth] },
    handleDeleteDocumentGeneration,
  );

  app.delete(
    "/v1/organizations/:organizationId/documents/:documentId/generation",
    { preHandler: [requireAuth] },
    handleDeleteDocumentGeneration,
  );

  // -----------------------------------------------------------------------
  // DELETE /v1/organizations/:organizationId/generation/:jobId
  // Safely delete a specific generation job and clean up transient chunks.
  // -----------------------------------------------------------------------
  app.delete(
    "/v1/organizations/:organizationId/generation/:jobId",
    { preHandler: [requireAuth] },
    async (request, _reply) => {
      const actor = getActor(request);
      const params = request.params as {
        organizationId: string;
        jobId: string;
      };
      const organizationId = getOrganizationId(params);
      const jobId = parseGenerationJobId(params.jobId, "jobId");

      const result = await service.deleteGenerationJob(
        actor,
        organizationId,
        jobId,
      );

      return {
        request_id: request.id,
        status: result.status,
        previous_status: result.previousStatus,
        job_id: result.jobId,
      };
    },
  );

  // -----------------------------------------------------------------------
  // POST /v1/organizations/:organizationId/courses/:courseId/documents/:documentId/pack/export
  // POST /v1/organizations/:organizationId/documents/:documentId/pack/export
  // Exports a standalone offline interactive HTML AVANA Pack (Standard & Protected Pack).
  // -----------------------------------------------------------------------
  const protectedPackLicenseService = opts.protectedPackLicenseStore
    ? new ProtectedPackLicenseService({
        licenseStore: opts.protectedPackLicenseStore,
        orgStore: organizationStore,
        serverEncryptionKey: opts.serverEncryptionKey,
      })
    : undefined;

  const packExportService = new PackExportService({
    contentStatusService: service.contentStatusService,
    documentStore,
    generatedContentStore,
    courseStore: opts.courseStore,
    coursePublicationStore: opts.coursePublicationStore,
    moduleStore: opts.moduleStore,
    lessonStore: opts.lessonStore,
    flashcardStore: opts.flashcardStore,
    quizStore: opts.quizStore,
    quizQuestionStore: opts.quizQuestionStore,
    mindMapService: opts.mindMapService,
    entitlementService: opts.entitlementService,
    systemOrganizationId: opts.systemOrganizationId,
    protectedPackLicenseService,
    protectedPackActivationUrl: opts.protectedPackActivationUrl,
    pricingSnapshotProvider: async ({ documentId, organizationId }) => {
      const [chunks, doc, baseline] = await Promise.all([
        documentChunkStore.listByDocument(documentId),
        documentStore.findByIdForOrganization(documentId, organizationId),
        opts.referencePricingProvider
          ? opts.referencePricingProvider().catch(() => undefined)
          : Promise.resolve(undefined),
      ]);
      const targetUsableTokens = chunks.reduce(
        (acc, c) => acc + (c.tokenEstimate || 0),
        0,
      );
      const priceMultiplier =
        doc && isAudioMimeType(doc.mimeType)
          ? AUDIO_GENERATION_PRICE_MULTIPLIER
          : 1;
      return {
        targetUsableTokens,
        baseline,
        priceMultiplier,
      };
    },
  });

  const ALLOWED_PACK_TYPES = new Set<AvanaPackSectionType>([
    "lesson",
    "flashcard",
    "quiz",
    "review_summary",
    "mind_map",
  ]);

  const handleExportAvanaPack = async (request: unknown, reply: unknown) => {
    const req = request as {
      params: {
        organizationId: string;
        courseId?: string;
        documentId: string;
      };
      body?: {
        types?: string[];
      };
    };
    const rep = reply as {
      header: (key: string, value: string) => typeof rep;
      send: (payload: string) => unknown;
    };

    const actor = getActor(req);
    const organizationId = getOrganizationId(req.params);
    const documentId = getDocumentId(req.params);
    const courseId = req.params.courseId
      ? await resolveCourseIdForActor(req.params.courseId, actor)
      : undefined;

    const rawTypes = Array.isArray(req.body?.types) ? req.body.types : undefined;
    const requestedTypes = rawTypes
      ? rawTypes
          .map((t) => String(t).trim().toLowerCase())
          .filter((t): t is AvanaPackSectionType =>
            ALLOWED_PACK_TYPES.has(t as AvanaPackSectionType),
          )
      : undefined;

    const result = await packExportService.exportStandardPack({
      actor,
      organizationId,
      documentId,
      courseId,
      requestedTypes:
        requestedTypes && requestedTypes.length > 0 ? requestedTypes : undefined,
    });

    const encodedFilename = encodeURIComponent(result.filename);
    return rep
      .header("Content-Type", "text/html; charset=utf-8")
      .header(
        "Content-Disposition",
        `attachment; filename="avana-pack.html"; filename*=UTF-8''${encodedFilename}`,
      )
      .header("X-Avana-Pack-Sections", result.includedSections.join(","))
      .send(result.html);
  };

  app.post(
    "/v1/organizations/:organizationId/courses/:courseId/documents/:documentId/pack/export",
    { preHandler: [requireAuth] },
    handleExportAvanaPack,
  );

  app.post(
    "/v1/organizations/:organizationId/documents/:documentId/pack/export",
    { preHandler: [requireAuth] },
    handleExportAvanaPack,
  );

  const handleExportProtectedAvanaPack = async (
    request: unknown,
    reply: unknown,
  ) => {
    const req = request as {
      ip?: string;
      headers?: Record<string, string | string[] | undefined>;
      params: {
        organizationId: string;
        courseId?: string;
        documentId: string;
      };
      body?: {
        types?: string[];
        password?: unknown;
        idempotencyKey?: unknown;
        claimMode?: unknown;
        ownerUserId?: unknown;
      };
    };
    const rep = reply as {
      header: (key: string, value: string) => typeof rep;
      send: (payload: string) => unknown;
    };

    const actor = getActor(req);
    const organizationId = getOrganizationId(req.params);
    const documentId = getDocumentId(req.params);
    const courseId = req.params.courseId
      ? await resolveCourseIdForActor(req.params.courseId, actor)
      : undefined;

    const rawTypes = Array.isArray(req.body?.types) ? req.body.types : undefined;
    const requestedTypes = rawTypes
      ? rawTypes
          .map((t) => String(t).trim().toLowerCase())
          .filter((t): t is AvanaPackSectionType =>
            ALLOWED_PACK_TYPES.has(t as AvanaPackSectionType),
          )
      : undefined;

    const password =
      typeof req.body?.password === "string" && req.body.password.length > 0
        ? req.body.password
        : undefined;
    const claimMode =
      req.body?.claimMode === "first_claim" ? "first_claim" : "assigned";
    const ownerUserId =
      typeof req.body?.ownerUserId === "string" && req.body.ownerUserId.trim()
        ? (req.body.ownerUserId.trim() as import("@avana/domain").UserId)
        : undefined;
    const headerIdem = req.headers?.["x-idempotency-key"];
    const idempotencyKey =
      typeof req.body?.idempotencyKey === "string"
        ? req.body.idempotencyKey
        : typeof headerIdem === "string"
          ? headerIdem
          : undefined;
    const rawUa = req.headers?.["user-agent"];
    const userAgent = Array.isArray(rawUa) ? rawUa[0] ?? null : rawUa ?? null;

    const result = await packExportService.exportProtectedPack({
      actor,
      organizationId,
      documentId,
      courseId,
      requestedTypes:
        requestedTypes && requestedTypes.length > 0 ? requestedTypes : undefined,
      password,
      claimMode,
      ownerUserId,
      idempotencyKey,
      ipAddress: req.ip ?? null,
      userAgent,
    });

    const encodedFilename = encodeURIComponent(result.filename);
    return rep
      .header("Content-Type", "text/html; charset=utf-8")
      .header("Cache-Control", "no-store")
      .header(
        "Content-Disposition",
        `attachment; filename="avana-pack-protected.html"; filename*=UTF-8''${encodedFilename}`,
      )
      .header("X-Avana-Pack-Sections", result.includedSections.join(","))
      .header("X-Avana-Pack-License-Id", result.licenseId)
      .send(result.html);
  };

  app.post(
    "/v1/organizations/:organizationId/courses/:courseId/documents/:documentId/pack/export-protected",
    {
      preHandler: [requireAuth],
      config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
    },
    handleExportProtectedAvanaPack,
  );

  app.post(
    "/v1/organizations/:organizationId/documents/:documentId/pack/export-protected",
    {
      preHandler: [requireAuth],
      config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
    },
    handleExportProtectedAvanaPack,
  );

  // -----------------------------------------------------------------------
  // Personal AVANA Pack Export routes (authenticated document owner only).
  // Never accepts ownerUserId or claimMode from client input.
  // -----------------------------------------------------------------------
  app.post(
    "/v1/organizations/:organizationId/documents/:documentId/pack/export-personal",
    { preHandler: [requireAuth] },
    async (request: unknown, reply: unknown) => {
      const req = request as {
        params: { organizationId: string; documentId: string };
        body?: { types?: string[] };
      };
      const rep = reply as {
        header: (key: string, value: string) => typeof rep;
        send: (payload: string) => unknown;
      };

      const actor = getActor(req);
      const organizationId = getOrganizationId(req.params);
      const documentId = getDocumentId(req.params);

      const rawTypes = Array.isArray(req.body?.types) ? req.body.types : undefined;
      const requestedTypes = rawTypes
        ? rawTypes
            .map((t) => String(t).trim().toLowerCase())
            .filter((t): t is AvanaPackSectionType =>
              ALLOWED_PACK_TYPES.has(t as AvanaPackSectionType),
            )
        : undefined;

      const result = await packExportService.exportPersonalStandardPack({
        actor,
        organizationId,
        documentId,
        requestedTypes:
          requestedTypes && requestedTypes.length > 0 ? requestedTypes : undefined,
      });

      const encodedFilename = encodeURIComponent(result.filename);
      return rep
        .header("Content-Type", "text/html; charset=utf-8")
        .header(
          "Content-Disposition",
          `attachment; filename="avana-pack.html"; filename*=UTF-8''${encodedFilename}`,
        )
        .header("X-Avana-Pack-Sections", result.includedSections.join(","))
        .send(result.html);
    },
  );

  app.post(
    "/v1/organizations/:organizationId/documents/:documentId/pack/export-personal-protected",
    {
      preHandler: [requireAuth],
      config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
    },
    async (request: unknown, reply: unknown) => {
      const req = request as {
        ip?: string;
        headers?: Record<string, string | string[] | undefined>;
        params: { organizationId: string; documentId: string };
        body?: {
          types?: string[];
          password?: unknown;
          idempotencyKey?: unknown;
        };
      };
      const rep = reply as {
        header: (key: string, value: string) => typeof rep;
        send: (payload: string) => unknown;
      };

      const actor = getActor(req);
      const organizationId = getOrganizationId(req.params);
      const documentId = getDocumentId(req.params);

      const rawTypes = Array.isArray(req.body?.types) ? req.body.types : undefined;
      const requestedTypes = rawTypes
        ? rawTypes
            .map((t) => String(t).trim().toLowerCase())
            .filter((t): t is AvanaPackSectionType =>
              ALLOWED_PACK_TYPES.has(t as AvanaPackSectionType),
            )
        : undefined;

      const headerIdem = req.headers?.["x-idempotency-key"];
      const idempotencyKey =
        typeof req.body?.idempotencyKey === "string"
          ? req.body.idempotencyKey
          : typeof headerIdem === "string"
            ? headerIdem
            : undefined;
      const rawUa = req.headers?.["user-agent"];
      const userAgent = Array.isArray(rawUa) ? rawUa[0] ?? null : rawUa ?? null;

      const result = await packExportService.exportPersonalProtectedPack({
        actor,
        organizationId,
        documentId,
        requestedTypes:
          requestedTypes && requestedTypes.length > 0 ? requestedTypes : undefined,
        idempotencyKey,
        ipAddress: req.ip ?? null,
        userAgent,
      });

      const encodedFilename = encodeURIComponent(result.filename);
      return rep
        .header("Content-Type", "text/html; charset=utf-8")
        .header("Cache-Control", "no-store")
        .header(
          "Content-Disposition",
          `attachment; filename="avana-pack-protected.html"; filename*=UTF-8''${encodedFilename}`,
        )
        .header("X-Avana-Pack-Sections", result.includedSections.join(","))
        .header("X-Avana-Pack-License-Id", result.licenseId)
        .send(result.html);
    },
  );

  // -----------------------------------------------------------------------
  // Official Published Course Module AVANA Pack routes.
  // - GET  .../pack/status            -> published section availability (entitled students & admins)
  // - POST .../pack/export            -> Standard Pack (official content admins ONLY)
  // - POST .../pack/export-protected  -> Protected Pack (entitled students & admins; license bound to caller)
  // Authorized strictly via EntitlementService (non-preview access required).
  // Serves published content only — never drafts or private source files.
  // -----------------------------------------------------------------------
  app.get(
    "/v1/courses/:courseId/modules/:moduleId/pack/status",
    { preHandler: [requireAuth] },
    async (request: unknown) => {
      const req = request as {
        id: string;
        params: { courseId: string; moduleId: string };
      };
      const actor = getActor(req);
      const courseId = await resolveCourseIdForActor(req.params.courseId, actor);
      const moduleIdRaw = req.params.moduleId?.trim();
      if (!moduleIdRaw || !UUID_RE.test(moduleIdRaw)) {
        throw new DomainError("bad_request", "Invalid module ID");
      }

      const status = await packExportService.getOfficialModulePackStatus({
        actor,
        courseId,
        moduleId: moduleIdRaw as ModuleId,
      });

      return {
        request_id: req.id,
        course_id: status.courseId,
        module_id: status.moduleId,
        module_title: status.moduleTitle,
        sections: status.sections,
        available_sections: status.availableSections,
      };
    },
  );

  app.post(
    "/v1/courses/:courseId/modules/:moduleId/pack/export",
    {
      preHandler: [requireAuth],
      config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
    },
    async (request: unknown, reply: unknown) => {
      const req = request as {
        params: { courseId: string; moduleId: string };
        body?: { types?: string[] };
      };
      const rep = reply as {
        header: (key: string, value: string) => typeof rep;
        send: (payload: string) => unknown;
      };

      const baseActor = getActor(req);
      const sysOrgId =
        opts.systemOrganizationId ??
        (process.env.SYSTEM_ORGANIZATION_ID as OrganizationId);
      const memberships =
        baseActor.memberships ??
        (organizationStore &&
        typeof organizationStore.listMembershipsByUserId === "function"
          ? await organizationStore.listMembershipsByUserId(baseActor.userId)
          : undefined);
      const actor: Actor = memberships
        ? { ...baseActor, memberships }
        : baseActor;
      if (!canManageOfficialContent(actor, sysOrgId)) {
        throw new DomainError(
          "forbidden",
          "برای دریافت محتوای دوره‌های رسمی، استفاده از نسخه محافظت‌شده (Protected Pack) الزامی است.",
        );
      }

      const courseId = await resolveCourseIdForActor(req.params.courseId, actor);
      const moduleIdRaw = req.params.moduleId?.trim();
      if (!moduleIdRaw || !UUID_RE.test(moduleIdRaw)) {
        throw new DomainError("bad_request", "Invalid module ID");
      }

      const rawTypes = Array.isArray(req.body?.types) ? req.body.types : undefined;
      const requestedTypes = rawTypes
        ? rawTypes
            .map((t) => String(t).trim().toLowerCase())
            .filter((t): t is AvanaPackSectionType =>
              ALLOWED_PACK_TYPES.has(t as AvanaPackSectionType),
            )
        : undefined;

      if (rawTypes && rawTypes.length > 0 && (!requestedTypes || requestedTypes.length === 0)) {
        throw new DomainError(
          "bad_request",
          "هیچ بخش معتبری برای ساخت بسته آموزشی انتخاب نشده است.",
        );
      }

      const result = await packExportService.exportOfficialModuleStandardPack({
        actor,
        courseId,
        moduleId: moduleIdRaw as ModuleId,
        requestedTypes:
          requestedTypes && requestedTypes.length > 0 ? requestedTypes : undefined,
      });

      const encodedFilename = encodeURIComponent(result.filename);
      return rep
        .header("Content-Type", "text/html; charset=utf-8")
        .header(
          "Content-Disposition",
          `attachment; filename="avana-pack.html"; filename*=UTF-8''${encodedFilename}`,
        )
        .header("X-Avana-Pack-Sections", result.includedSections.join(","))
        .header("X-Avana-Pack-Id", result.packId)
        .send(result.html);
    },
  );

  app.post(
    "/v1/courses/:courseId/modules/:moduleId/pack/export-protected",
    {
      preHandler: [requireAuth],
      config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
    },
    async (request: unknown, reply: unknown) => {
      const req = request as {
        ip?: string;
        headers?: Record<string, string | string[] | undefined>;
        params: { courseId: string; moduleId: string };
        body?: {
          types?: string[];
          password?: unknown;
          idempotencyKey?: unknown;
        };
      };
      const rep = reply as {
        header: (key: string, value: string) => typeof rep;
        send: (payload: string) => unknown;
      };

      const actor = getActor(req);
      const courseId = await resolveCourseIdForActor(req.params.courseId, actor);
      const moduleIdRaw = req.params.moduleId?.trim();
      if (!moduleIdRaw || !UUID_RE.test(moduleIdRaw)) {
        throw new DomainError("bad_request", "Invalid module ID");
      }

      const rawTypes = Array.isArray(req.body?.types) ? req.body.types : undefined;
      const requestedTypes = rawTypes
        ? rawTypes
            .map((t) => String(t).trim().toLowerCase())
            .filter((t): t is AvanaPackSectionType =>
              ALLOWED_PACK_TYPES.has(t as AvanaPackSectionType),
            )
        : undefined;

      if (rawTypes && rawTypes.length > 0 && (!requestedTypes || requestedTypes.length === 0)) {
        throw new DomainError(
          "bad_request",
          "هیچ بخش معتبری برای ساخت بسته آموزشی انتخاب نشده است.",
        );
      }

      // Never accept ownerUserId or claimMode from client input on student official-module export.
      const headerIdem = req.headers?.["x-idempotency-key"];
      const idempotencyKey =
        typeof req.body?.idempotencyKey === "string"
          ? req.body.idempotencyKey
          : typeof headerIdem === "string"
            ? headerIdem
            : undefined;
      const rawUa = req.headers?.["user-agent"];
      const userAgent = Array.isArray(rawUa) ? rawUa[0] ?? null : rawUa ?? null;

      const result = await packExportService.exportOfficialModuleProtectedPack({
        actor,
        courseId,
        moduleId: moduleIdRaw as ModuleId,
        requestedTypes:
          requestedTypes && requestedTypes.length > 0 ? requestedTypes : undefined,
        idempotencyKey,
        ipAddress: req.ip ?? null,
        userAgent,
      });

      const encodedFilename = encodeURIComponent(result.filename);
      return rep
        .header("Content-Type", "text/html; charset=utf-8")
        .header("Cache-Control", "no-store")
        .header(
          "Content-Disposition",
          `attachment; filename="avana-pack-protected.html"; filename*=UTF-8''${encodedFilename}`,
        )
        .header("X-Avana-Pack-Sections", result.includedSections.join(","))
        .header("X-Avana-Pack-Id", result.packId)
        .header("X-Avana-Pack-License-Id", result.licenseId)
        .send(result.html);
    },
  );
};

