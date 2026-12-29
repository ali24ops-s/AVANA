import type { FastifyPluginAsync, FastifyRequest, FastifyReply } from "fastify";
import type { OrganizationId } from "@avana/domain";
import { defaultPolicy, DomainError } from "@avana/domain";
import { makeAuthMiddleware } from "../http/authMiddleware.js";
import { healthRoutes } from "./health.js";
import { readinessRoutes } from "./readiness.js";
import { seoRoutes } from "./seo.js";
import { organizationRoutes } from "../modules/organizations/index.js";
import { courseRoutes } from "../modules/courses/index.js";
import { learningRoutes } from "../modules/learning/index.js";
import { documentRoutes } from "../modules/documents/index.js";
import {
  generationRoutes,
  protectedPackRoutes,
  reviewRoutes,
  type ProtectedPackChallengeStore,
  type ProtectedPackLicenseStore,
} from "../modules/generation/index.js";
import {
  type SourcePackStore,
  SourcePackService,
  sourcePackRoutes,
  DrizzleSourcePackStore,
} from "../modules/source-packs/index.js";
import { libraryRoutes } from "../modules/library/index.js";
import type {
  ContentPackStore,
  ContentPackUsageStore,
} from "../modules/library/index.js";
import { searchRoutes, type SearchStore } from "../modules/search/index.js";
import {
  commerceRoutes,
  type CommerceStore,
  type PaymentGateway,
  EntitlementService,
  MockPaymentGateway,
} from "../modules/commerce/index.js";
import {
  walletRoutes,
  WalletService,
  type WalletStore,
} from "../modules/wallet/index.js";
import {
  referralRoutes,
  ReferralService,
  type ReferralStore,
} from "../modules/referral/index.js";
import {
  studyRoutes,
  StudyService,
  assistantRoutes,
  type AssistantConversationStore,
  type StudySessionStore,
  type FlashcardStudySessionStore,
} from "../modules/study/index.js";
import type {
  FlashcardStore,
  FlashcardReviewStore,
  UserFlashcardScheduleStore,
  QuizStore,
  QuizQuestionStore,
  QuizAttemptStore,
} from "../modules/study/index.js";
import type {
  GeneratedContentStore,
  GeneratedContentCitationStore,
} from "../modules/generation/generation-store.js";
import {
  DrizzleQuestionPatternStore,
  InMemoryQuestionPatternStore,
} from "../modules/generation/question-patterns-store.js";
import type { DbClient } from "@avana/database/client";
import type { GenerationChunkStore } from "../modules/generation/generation-chunk-store.js";
import type { GenerationJobStore } from "../modules/generation/generation-jobs-store.js";
import type { GenerationQueue } from "../modules/generation/generation-queue.js";
import {
  createModelGateway,
  type ModelGateway,
} from "../modules/generation/gateway/index.js";
import type { OrganizationStore } from "../modules/organizations/organization-store.js";
import type { CourseStore, CoursePublicationStore } from "../modules/courses/course-store.js";
import { CourseDraftService } from "../modules/courses/course-draft-service.js";
import {
  DrizzleCourseDraftSessionStore,
  DrizzleCourseDraftChangeStore,
  DrizzleCourseReleaseStore,
} from "../modules/courses/drizzle-draft-store.js";
import type {
  ModuleStore,
  LessonStore,
  ProgressStore,
  SubCourseGroupStore,
  DocumentStore,
  DocumentChunkStore,
} from "../modules/learning/learning-store.js";
import type { SessionStore } from "../modules/identity/session-store.js";
import type { DeviceStore } from "../modules/identity/device-store.js";
import type { UserStore } from "../modules/identity/user-store.js";
import {
  SessionService,
  DeviceService,
  registerIdentityModule,
  type IdentityPluginOptions,
  type WelcomeGiftStore,
  WelcomeGiftService,
  DrizzleWelcomeGiftStore,
  InMemoryWelcomeGiftStore,
  type OnboardingTourStore,
  OnboardingTourService,
  DrizzleOnboardingTourStore,
  InMemoryOnboardingTourStore,
} from "../modules/identity/index.js";
import type { StorageProvider } from "../modules/storage/index.js";
import type { AuditService } from "../observability/audit-service.js";
import { Ga4MeasurementProtocolService } from "../modules/observability/ga4-measurement-protocol.js";

import type {
  EmailVerificationStore,
  PasswordResetStore,
  EmailService,
} from "../modules/identity/index.js";

import type { AdminStore } from "../modules/admin/admin-store.js";
import {
  adminRoutes,
  OfficialContentService,
  ContentExportService,
  ContentImportService,
} from "../modules/admin/index.js";
import { PromotionService } from "../modules/commerce/promotion-service.js";
import { GenerationService } from "../modules/generation/generation-service.js";
import { GenerationRecoveryService } from "../modules/generation/generation-recovery-service.js";
import { ReviewService } from "../modules/generation/review-service.js";
import { SpecialExamAutomationService } from "../modules/study/special-exam-automation-service.js";
import { DocumentProcessingService } from "../modules/documents/document-processing-service.js";
import { DocumentService } from "../modules/documents/document-service.js";
import {
  type GenerationProgressStore,
  InMemoryGenerationProgressStore,
  DrizzleGenerationProgressStore,
} from "../modules/generation/generation-progress-store.js";
import { GenerationProgressService } from "../modules/generation/generation-progress-service.js";
import {
  blogRoutes,
  adminBlogRoutes,
  type BlogStore,
} from "../modules/blog/index.js";
import {
  notificationRoutes,
  NotificationService,
  type NotificationStore,
} from "../modules/notifications/index.js";
import {
  supportRoutes,
  adminSupportRoutes,
  SupportService,
  type SupportStore,
  InMemorySupportNotificationQueue,
  type SupportNotificationQueue,
} from "../modules/support/index.js";

import type { SmsProvider } from "../modules/identity/sms-service.js";
import {
  ClassroomService,
  TeacherExamService,
  TeacherExamAttemptService,
  TeacherExamResultService,
  AssignmentService,
  ClassroomContentService,
  TeacherMessageService,
  DrizzleAssignmentStore,
  DrizzleAssignmentSubmissionStore,
  DrizzleClassroomContentStore,
  DrizzleTeacherConversationStore,
  DrizzleTeacherConversationMessageStore,
  InMemoryAssignmentStore,
  InMemoryAssignmentSubmissionStore,
  InMemoryClassroomContentStore,
  InMemoryTeacherConversationStore,
  InMemoryTeacherConversationMessageStore,
  teacherRoutes,
  studentTeacherPlatformRoutes,
} from "../modules/teacher-platform/index.js";
import {
  studioRoutes,
  publicQuizRoutes,
  studioPollRoutes,
  publicPollRoutes,
  StudioService,
  StudioAiService,
  PollService,
  type MarketingQuizStore,
  type MarketingQuestionBankStore,
  type MarketingQuizAttemptStore,
  type PollStore,
  type PollResponseStore,
  DrizzleMarketingQuizStore,
  DrizzleMarketingQuestionBankStore,
  DrizzleMarketingQuizAttemptStore,
  DrizzlePollStore,
  DrizzlePollResponseStore,
  InMemoryMarketingQuizStore,
  InMemoryMarketingQuestionBankStore,
  InMemoryMarketingQuizAttemptStore,
  InMemoryPollStore,
  InMemoryPollResponseStore,
} from "../modules/studio/index.js";
import {
  presentationProjectRoutes,
  presentationReferenceRoutes,
  PresentationReferenceService,
  PresentationGenerationService,
  PresentationLayoutService,
  PresentationReferenceIntegrationService,
  type PresentationProjectStore,
  type PresentationSlideStore,
  type PresentationReferenceStore,
} from "../modules/presentation/index.js";
import {
  pocketReviewerRoutes,
  pocketAssertionReviewRoutes,
  pocketAssertionVerificationRoutes,
  pocketAssertionPublishingRoutes,
  pocketAssertionConsumptionRoutes,
  pocketSearchRoutes,
  pocketSafetyOverrideRoutes,
  pocketAdminRoutes,
  ReviewerService,
  AssertionReviewService,
  AssertionVerificationService,
  AssertionPublishingService,
  AssertionConsumptionService,
  PocketSearchService,
  SafetyOverrideService,
  PocketAdminService,
  DrizzleReviewerStore,
  DrizzleAssertionReviewStore,
  DrizzleAssertionVerificationStore,
  DrizzleAssertionPublishingStore,
  DrizzleAssertionConsumptionStore,
  DrizzlePocketSearchStore,
  DrizzleSafetyOverrideStore,
  DrizzlePocketAdminStore,
  PocketOutboxDispatcher,
  type ReviewerStore,
  type AssertionReviewStore,
  type AssertionVerificationStore,
  type AssertionPublishingStore,
  type AssertionConsumptionStore,
  type PocketSearchStore,
  type SafetyOverrideStore,
  type PocketAdminStore,
} from "../modules/pocket/index.js";

export interface V1RouteOptions {
  config: IdentityPluginOptions["config"];
  sessionStore: SessionStore;
  userStore: UserStore;
  notificationStore?: NotificationStore;
  notificationService?: NotificationService;
  supportStore?: SupportStore;
  supportService?: SupportService;
  supportNotificationQueue?: SupportNotificationQueue;
  deviceStore?: DeviceStore;
  emailVerificationStore?: EmailVerificationStore;
  passwordResetStore?: PasswordResetStore;
  emailService?: EmailService;
  smsProvider?: SmsProvider;
  organizationStore: OrganizationStore;
  courseStore?: CourseStore;
  coursePublicationStore?: CoursePublicationStore;
  moduleStore?: ModuleStore;
  subCourseGroupStore?: SubCourseGroupStore;
  lessonStore?: LessonStore;
  progressStore?: ProgressStore;
  documentStore?: DocumentStore;
  documentChunkStore?: DocumentChunkStore;
  storageProvider?: StorageProvider;
  generatedContentStore?: GeneratedContentStore;
  generatedContentCitationStore?: GeneratedContentCitationStore;
  generationJobStore?: GenerationJobStore;
  generationChunkStore?: GenerationChunkStore;
  generationProgressStore?: GenerationProgressStore;
  generationProgressService?: GenerationProgressService;
  queue?: GenerationQueue;
  gateway?: ModelGateway;
  adminGateway?: ModelGateway;
  flashcardStore?: FlashcardStore;
  flashcardReviewStore?: FlashcardReviewStore;
  userFlashcardScheduleStore?: UserFlashcardScheduleStore;
  quizStore?: QuizStore;
  quizQuestionStore?: QuizQuestionStore;
  quizAttemptStore?: QuizAttemptStore;
  conversationStore?: AssistantConversationStore;
  assistantGateway?: ModelGateway;
  studySessionStore?: StudySessionStore;
  flashcardStudySessionStore?: FlashcardStudySessionStore;
  auditService?: AuditService;
  adminStore?: AdminStore;
  contentPackStore?: ContentPackStore;
  protectedPackLicenseStore?: ProtectedPackLicenseStore;
  protectedPackChallengeStore?: ProtectedPackChallengeStore;
  contentPackUsageStore?: ContentPackUsageStore;
  searchStore?: SearchStore;
  commerceStore?: CommerceStore;
  walletStore?: WalletStore;
  referralStore?: ReferralStore;
  referralService?: ReferralService;
  promotionService?: PromotionService;
  paymentGateway?: PaymentGateway;
  paymentRateLimiter?: import("../modules/commerce/payment-rate-limiter.js").PaymentExtractionRateLimiter;
  redis?: import("ioredis").Redis;
  entitlementService?: EntitlementService;
  officialContentService?: OfficialContentService;
  courseDraftService?: CourseDraftService;
  contentExportService?: ContentExportService;
  contentImportService?: ContentImportService;
  blogStore?: BlogStore;
  annotationStore?: import("../modules/study/index.js").LessonAnnotationStore;
  reportStore?: import("../modules/study/index.js").ContentReportStore;
  annotationService?: import("../modules/study/index.js").AnnotationService;
  dailyPlanStore?: import("../modules/study/index.js").DailyStudyPlanStore;
  studyPlannerService?: import("../modules/study/index.js").StudyPlannerService;
  classroomStore?: import("../modules/teacher-platform/stores.js").ClassroomStore;
  classroomMemberStore?: import("../modules/teacher-platform/stores.js").ClassroomMemberStore;
  teacherExamStore?: import("../modules/teacher-platform/stores.js").TeacherExamStore;
  teacherExamQuestionStore?: import("../modules/teacher-platform/stores.js").TeacherExamQuestionStore;
  teacherExamAttemptStore?: import("../modules/teacher-platform/stores.js").TeacherExamAttemptStore;
  teacherExamAttemptAnswerStore?: import("../modules/teacher-platform/stores.js").TeacherExamAttemptAnswerStore;
  assignmentStore?: import("../modules/teacher-platform/stores.js").AssignmentStore;
  assignmentSubmissionStore?: import("../modules/teacher-platform/stores.js").AssignmentSubmissionStore;
  assignmentService?: AssignmentService;
  contentStore?: import("../modules/teacher-platform/stores.js").ClassroomContentStore;
  contentService?: ClassroomContentService;
  teacherConversationStore?: import("../modules/teacher-platform/stores.js").TeacherConversationStore;
  teacherConversationMessageStore?: import("../modules/teacher-platform/stores.js").TeacherConversationMessageStore;
  teacherMessageService?: TeacherMessageService;
  questionPatternStore?: import("../modules/generation/question-patterns-store.js").QuestionPatternStore;
  sourcePackStore?: SourcePackStore;
  sourcePackService?: SourcePackService;
  welcomeGiftStore?: WelcomeGiftStore;
  welcomeGiftService?: WelcomeGiftService;
  onboardingTourStore?: OnboardingTourStore;
  onboardingTourService?: OnboardingTourService;
  db?: import("@avana/database/client").DbClient;
  ga4Service?: Ga4MeasurementProtocolService;
  systemOrganizationId?: import("@avana/domain").OrganizationId;
  errorStore?: import("../observability/error-monitoring-store.js").ErrorMonitoringStore;
  errorMonitoringService?: import("../observability/error-monitoring-service.js").ErrorMonitoringService;
  personalSummaryStore?: import("../modules/study/index.js").PersonalSummaryStore;
  personalSummaryService?: import("../modules/study/index.js").PersonalSummaryService;
  mindMapService?: import("../modules/study/index.js").MindMapService;
  crmStore?: import("../modules/admin/crm/crm-store.js").CrmStore;
  crmService?: import("../modules/admin/crm/crm-service.js").CrmService;
  crmCampaignQueue?: import("../modules/admin/crm/crm-campaign-queue.js").CrmCampaignQueue;
  crmChannelAdapterRegistry?: import("../modules/admin/crm/crm-channel-adapter.js").CrmChannelAdapterRegistry;
  marketingQuizStore?: MarketingQuizStore;
  marketingQuestionBankStore?: MarketingQuestionBankStore;
  marketingQuizAttemptStore?: MarketingQuizAttemptStore;
  studioService?: StudioService;
  studioAiService?: StudioAiService;
  pollStore?: PollStore;
  pollResponseStore?: PollResponseStore;
  pollService?: PollService;
  presentationProjectStore?: PresentationProjectStore;
  presentationSlideStore?: PresentationSlideStore;
  presentationReferenceStore?: PresentationReferenceStore;
  presentationGenerationService?: PresentationGenerationService;
  presentationLayoutService?: PresentationLayoutService;
  presentationReferenceService?: PresentationReferenceService;
  presentationReferenceIntegrationService?: PresentationReferenceIntegrationService;
  presentationGenerationOperationStore?: import("../modules/presentation/index.js").PresentationGenerationOperationStore;
  presentationGenerationOperationService?: import("../modules/presentation/index.js").PresentationGenerationOperationService;
  pocketReviewerStore?: ReviewerStore;
  pocketReviewerService?: ReviewerService;
  pocketAssertionReviewStore?: AssertionReviewStore;
  pocketAssertionReviewService?: AssertionReviewService;
  pocketAssertionVerificationStore?: AssertionVerificationStore;
  pocketAssertionVerificationService?: AssertionVerificationService;
  pocketAssertionPublishingStore?: AssertionPublishingStore;
  pocketAssertionPublishingService?: AssertionPublishingService;
  pocketAssertionConsumptionStore?: AssertionConsumptionStore;
  pocketAssertionConsumptionService?: AssertionConsumptionService;
  pocketSearchStore?: PocketSearchStore;
  pocketSearchService?: PocketSearchService;
  pocketSafetyOverrideStore?: SafetyOverrideStore;
  pocketSafetyOverrideService?: SafetyOverrideService;
  pocketAdminStore?: PocketAdminStore;
  pocketAdminService?: PocketAdminService;
  pocketOutboxDispatcher?: PocketOutboxDispatcher;
  studioExamStore?: import("../modules/studio/studio-exam-store.js").StudioExamStore;
  studioExamQueue?: import("../modules/studio/studio-exam-queue.js").StudioExamQueue;
}



export const v1Routes: FastifyPluginAsync<Partial<V1RouteOptions>> = async (
  app,
  opts,
) => {
  void app.register(healthRoutes);
  void app.register(readinessRoutes);
  void app.register(seoRoutes, {
    blogStore: opts.blogStore,
    courseStore: opts.courseStore,
    coursePublicationStore: opts.coursePublicationStore,
    appUrl: opts.config?.appUrl,
  });

  if (opts.coursePublicationStore) {
    if (typeof (opts.courseStore as any)?.setPublicationStore === "function") {
      (opts.courseStore as any).setPublicationStore(opts.coursePublicationStore);
    }
    if (typeof (opts.contentPackStore as any)?.setCourseStore === "function") {
      (opts.contentPackStore as any).setCourseStore(opts.courseStore);
    }
    if (typeof (opts.contentPackStore as any)?.setCoursePublicationStore === "function") {
      (opts.contentPackStore as any).setCoursePublicationStore(opts.coursePublicationStore);
    }
    if (typeof (opts.searchStore as any)?.setCoursePublicationStore === "function") {
      (opts.searchStore as any).setCoursePublicationStore(opts.coursePublicationStore);
    }
  }

  const ga4Service =
    opts.ga4Service ??
    (opts.config?.analytics?.ga4MeasurementId && opts.config?.analytics?.ga4ApiSecret
      ? new Ga4MeasurementProtocolService({
          measurementId: opts.config.analytics.ga4MeasurementId,
          apiSecret: opts.config.analytics.ga4ApiSecret,
          debugMode: opts.config.analytics.debugMode,
        })
      : undefined);

  const notificationService =
    opts.notificationService ??
    (opts.notificationStore
      ? new NotificationService(opts.notificationStore)
      : undefined);

  const walletService = opts.walletStore
    ? new WalletService(opts.walletStore, opts.auditService, opts.commerceStore)
    : undefined;

  const referralService =
    opts.referralService ??
    (opts.referralStore
      ? new ReferralService(
          opts.referralStore,
          walletService,
          notificationService,
          opts.auditService,
        )
      : undefined);

  const adminDb = (opts.adminStore as unknown as { db?: DbClient })?.db;
  const effectiveDb = opts.db ?? adminDb;

  const welcomeGiftStore =
    opts.welcomeGiftStore ??
    (effectiveDb
      ? new DrizzleWelcomeGiftStore(effectiveDb)
      : opts.walletStore || opts.commerceStore
        ? new InMemoryWelcomeGiftStore(opts.walletStore, opts.commerceStore)
        : undefined);

  const welcomeGiftService =
    opts.welcomeGiftService ??
    (welcomeGiftStore && opts.userStore
      ? new WelcomeGiftService({
          store: welcomeGiftStore,
          userStore: opts.userStore,
          notificationService,
          auditService: opts.auditService,
        })
      : undefined);

  const onboardingTourStore =
    opts.onboardingTourStore ??
    (effectiveDb
      ? new DrizzleOnboardingTourStore(effectiveDb)
      : new InMemoryOnboardingTourStore());

  const onboardingTourService =
    opts.onboardingTourService ??
    (onboardingTourStore && opts.userStore
      ? new OnboardingTourService({
          store: onboardingTourStore,
          userStore: opts.userStore,
        })
      : undefined);

  // Register identity (auth) module if stores are provided
  if (opts.config && opts.sessionStore && opts.userStore) {
    await registerIdentityModule(app, {
      config: opts.config,
      sessionStore: opts.sessionStore,
      userStore: opts.userStore,
      deviceStore: opts.deviceStore,
      emailVerificationStore: opts.emailVerificationStore,
      passwordResetStore: opts.passwordResetStore,
      emailService: opts.emailService,
      smsProvider: opts.smsProvider,
      organizationStore: opts.organizationStore,
      notificationService,
      referralService,
      auditService: opts.auditService,
      welcomeGiftStore,
      welcomeGiftService,
      onboardingTourStore,
      onboardingTourService,
    });
  }

  // Register organization routes if all stores provided
  if (
    opts.config &&
    opts.sessionStore &&
    opts.userStore &&
    opts.organizationStore
  ) {
    await app.register(organizationRoutes, {
      sessionService: new SessionService(
        opts.sessionStore,
        opts.config.session,
      ),
      userStore: opts.userStore,
      organizationStore: opts.organizationStore,
      auditService: opts.auditService,
    });
  }

  // Register course routes if all stores provided
  if (
    opts.config &&
    opts.sessionStore &&
    opts.userStore &&
    opts.organizationStore &&
    opts.courseStore
  ) {
    await app.register(courseRoutes, {
      sessionService: new SessionService(
        opts.sessionStore,
        opts.config.session,
      ),
      userStore: opts.userStore,
      organizationStore: opts.organizationStore,
      courseStore: opts.courseStore,
      coursePublicationStore: opts.coursePublicationStore,
      subCourseGroupStore: opts.subCourseGroupStore,
      moduleStore: opts.moduleStore,
      lessonStore: opts.lessonStore,
      documentStore: opts.documentStore,
      generatedContentStore: opts.generatedContentStore,
      quizStore: opts.quizStore,
      flashcardStore: opts.flashcardStore,
      auditService: opts.auditService,
      sourcePackStore: opts.sourcePackStore,
      systemOrganizationId: opts.config.systemOrganizationId as OrganizationId,
    });
  }

  // Construct entitlementService if commerce store is provided
  const entitlementService =
    opts.entitlementService ??
    (opts.commerceStore
      ? new EntitlementService({
          commerceStore: opts.commerceStore,
          courseStore: opts.courseStore,
          coursePublicationStore: opts.coursePublicationStore,
          moduleStore: opts.moduleStore,
          lessonStore: opts.lessonStore,
          documentStore: opts.documentStore,
          flashcardStore: opts.flashcardStore,
          quizStore: opts.quizStore,
          contentPackStore: opts.contentPackStore,
          organizationStore: opts.organizationStore,
        })
      : undefined);

  // Register learning routes if all stores provided
  if (
    opts.config &&
    opts.sessionStore &&
    opts.userStore &&
    opts.organizationStore &&
    opts.courseStore &&
    opts.moduleStore &&
    opts.lessonStore &&
    opts.progressStore
  ) {
    await app.register(learningRoutes, {
      sessionService: new SessionService(
        opts.sessionStore,
        opts.config.session,
      ),
      userStore: opts.userStore,
      courseStore: opts.courseStore,
      organizationStore: opts.organizationStore,
      moduleStore: opts.moduleStore,
      lessonStore: opts.lessonStore,
      progressStore: opts.progressStore,
      subCourseGroupStore: opts.subCourseGroupStore,
      auditService: opts.auditService,
      systemOrganizationId: opts.config.systemOrganizationId as OrganizationId,
      entitlementService,
      studySessionStore: opts.studySessionStore,
      coursePublicationStore: opts.coursePublicationStore,
    });
  }

  // Register document routes if all stores provided
  if (
    opts.config &&
    opts.sessionStore &&
    opts.userStore &&
    opts.organizationStore &&
    opts.documentStore &&
    opts.documentChunkStore &&
    opts.storageProvider
  ) {
    await app.register(documentRoutes, {
      audioTranscriber:
        opts.gateway && "transcribeAudio" in opts.gateway && typeof opts.gateway.transcribeAudio === "function"
          ? (opts.gateway as import("../modules/documents/extraction/audio-extractor.js").AudioTranscriber)
          : undefined,
      sessionService: new SessionService(
        opts.sessionStore,
        opts.config.session,
      ),
      userStore: opts.userStore,
      organizationStore: opts.organizationStore,
      documentStore: opts.documentStore,
      documentChunkStore: opts.documentChunkStore,
      storageProvider: opts.storageProvider,
      generatedContentStore: opts.generatedContentStore,
      generationJobStore: opts.generationJobStore,
      flashcardStore: opts.flashcardStore,
      quizStore: opts.quizStore,
      courseStore: opts.courseStore,
      moduleStore: opts.moduleStore,
      lessonStore: opts.lessonStore,
      auditService: opts.auditService,
      entitlementService: opts.entitlementService ?? entitlementService,
      systemOrganizationId: opts.config.systemOrganizationId as OrganizationId,
      sourcePackStore: opts.sourcePackStore,
      coursePublicationStore: opts.coursePublicationStore,
      generationQueue: opts.queue,
    });
  }

  const questionPatternStore =
    opts.questionPatternStore ??
    (adminDb
      ? new DrizzleQuestionPatternStore(adminDb)
      : opts.db
        ? new DrizzleQuestionPatternStore(opts.db)
        : new InMemoryQuestionPatternStore());

  if (opts.config && opts.sessionStore && opts.userStore) {
    const patternSessionService = new SessionService(
      opts.sessionStore,
      opts.config.session,
    );
    const { requireAuth } = makeAuthMiddleware({
      sessionService: patternSessionService,
      userStore: opts.userStore,
    });
    const handleListUserQuestionPatterns = async (
      request: FastifyRequest,
      reply: FastifyReply,
    ) => {
      const category = (request.query as { category?: string } | undefined)?.category;
      const patterns = await questionPatternStore.listPatterns({
        activeOnly: true,
        category,
      });

      return reply.code(200).send({
        patterns: patterns.map((p) => ({
          id: p.id,
          title: p.title,
          description: p.description,
          category: p.category ?? "exam",
          cognitiveLevel: p.cognitiveLevel,
          skills: p.skills,
          version: p.version,
          examplesCount: p.examplesCount,
        })),
      });
    };

    app.get("/v1/question-patterns", { preHandler: [requireAuth] }, handleListUserQuestionPatterns);
    app.get("/v1/generation/question-patterns", { preHandler: [requireAuth] }, handleListUserQuestionPatterns);
  }

  // Register generation routes if all stores and a gateway are provided
  if (
    opts.config &&
    opts.sessionStore &&
    opts.userStore &&
    opts.organizationStore &&
    opts.documentStore &&
    opts.documentChunkStore &&
    opts.generatedContentStore &&
    opts.generatedContentCitationStore &&
    opts.generationJobStore &&
    opts.queue &&
    opts.gateway
  ) {
    await app.register(generationRoutes, {
      sessionService: new SessionService(
        opts.sessionStore,
        opts.config.session,
      ),
      userStore: opts.userStore,
      documentStore: opts.documentStore,
      documentChunkStore: opts.documentChunkStore,
      generatedContentStore: opts.generatedContentStore,
      generatedContentCitationStore: opts.generatedContentCitationStore,
      generationJobStore: opts.generationJobStore,
      queue: opts.queue,
      gateway: opts.gateway,
      adminGateway: opts.adminGateway,
      organizationStore: opts.organizationStore,
      auditService: opts.auditService,
      courseStore: opts.courseStore,
      moduleStore: opts.moduleStore,
      lessonStore: opts.lessonStore,
      flashcardStore: opts.flashcardStore,
      quizStore: opts.quizStore,
      quizQuestionStore: opts.quizQuestionStore,
      systemOrganizationId: opts.config.systemOrganizationId as OrganizationId,
      generationChunkStore: opts.generationChunkStore,
      generationProgressStore: opts.generationProgressStore,
      generationProgressService: opts.generationProgressService,
      notificationService,
      pricingConfig: opts.config.generation.pricing,
      referencePricingProvider: opts.adminStore
        ? () => opts.adminStore!.getContentGenerationPricing()
        : undefined,
      walletService,
      walletStore: opts.walletStore,
      entitlementService: opts.entitlementService ?? entitlementService,
      coursePublicationStore: opts.coursePublicationStore,
      questionPatternStore,
      sourcePackStore: opts.sourcePackStore,
      mindMapService: opts.mindMapService,
      personalSummaryStore: opts.personalSummaryStore,
      protectedPackLicenseStore: opts.protectedPackLicenseStore,
      protectedPackActivationUrl: `${opts.config.appUrl.replace(/\/+$/, "")}/protected-pack/activate`,
    });
  }

  if (
    opts.config &&
    opts.sessionStore &&
    opts.userStore &&
    opts.protectedPackLicenseStore &&
    opts.protectedPackChallengeStore
  ) {
    await app.register(protectedPackRoutes, {
      sessionService: new SessionService(
        opts.sessionStore,
        opts.config.session,
      ),
      userStore: opts.userStore,
      organizationStore: opts.organizationStore,
      commerceStore: opts.commerceStore,
      walletService,
      licenseStore: opts.protectedPackLicenseStore,
      challengeStore: opts.protectedPackChallengeStore,
    });
  }

  // Register review routes (PR6-6) if all required stores are provided.
  // Requires generation + learning stores (moduleStore/lessonStore) for
  // materializing accepted lessons into the Learning Core.
  if (
    opts.config &&
    opts.sessionStore &&
    opts.userStore &&
    opts.documentStore &&
    opts.documentChunkStore &&
    opts.generatedContentStore &&
    opts.generatedContentCitationStore &&
    opts.moduleStore &&
    opts.lessonStore &&
    opts.queue
  ) {
    await app.register(reviewRoutes, {
      sessionService: new SessionService(
        opts.sessionStore,
        opts.config.session,
      ),
      userStore: opts.userStore,
      generatedContentStore: opts.generatedContentStore,
      generatedContentCitationStore: opts.generatedContentCitationStore,
      documentStore: opts.documentStore,
      documentChunkStore: opts.documentChunkStore,
      moduleStore: opts.moduleStore,
      lessonStore: opts.lessonStore,
      queue: opts.queue,
      flashcardStore: opts.flashcardStore,
      quizStore: opts.quizStore,
      quizQuestionStore: opts.quizQuestionStore,
      organizationStore: opts.organizationStore,
      auditService: opts.auditService,
      db: opts.db,
      systemOrganizationId: opts.config?.systemOrganizationId as OrganizationId,
      courseStore: opts.courseStore,
      studyService: () => sharedStudyService,
    });
  }

  // Register Source Pack routes
  if (
    opts.config &&
    opts.sessionStore &&
    opts.userStore &&
    opts.documentStore &&
    opts.courseStore
  ) {
    const packStore: SourcePackStore =
      opts.sourcePackStore ??
      (opts.db ? new DrizzleSourcePackStore(opts.db as any) : undefined!);

    if (packStore) {
      let generationServiceForPacks: GenerationService | undefined;
      if (
        opts.generatedContentStore &&
        opts.generatedContentCitationStore &&
        opts.gateway
      ) {
        generationServiceForPacks = new GenerationService(
          opts.generatedContentStore,
          opts.generatedContentCitationStore,
          opts.gateway,
          opts.documentStore,
          opts.documentChunkStore ?? ({
            listByDocument: async () => [],
            listByDocuments: async () => [],
            findById: async () => undefined,
          } as any),
          defaultPolicy,
          opts.auditService,
          opts.organizationStore,
          opts.moduleStore,
          opts.lessonStore,
          opts.flashcardStore,
          opts.quizStore,
          opts.quizQuestionStore,
          opts.courseStore,
          opts.config.systemOrganizationId as OrganizationId,
          opts.generationChunkStore,
          opts.generationJobStore,
          opts.generationProgressService,
          notificationService,
          undefined,
          undefined,
          undefined,
          undefined,
          opts.config.generation?.pricing,
          opts.adminStore
            ? () => opts.adminStore!.getContentGenerationPricing()
            : undefined,
        );
      }
      if (generationServiceForPacks) {
        generationServiceForPacks.setQuestionPatternStore(questionPatternStore);
      }

      const packService =
        opts.sourcePackService ??
        new SourcePackService({
          store: packStore,
          documentStore: opts.documentStore,
          courseStore: opts.courseStore,
          generationService: generationServiceForPacks,
          generationQueue: opts.queue,
          walletService,
          walletStore: opts.walletStore,
          systemOrganizationId: opts.config.systemOrganizationId as OrganizationId,
          questionPatternStore,
        });

      await app.register(sourcePackRoutes, {
        service: packService,
        sessionService: new SessionService(
          opts.sessionStore,
          opts.config.session,
        ),
        userStore: opts.userStore,
      });
    }
  }

  let sharedStudyService: StudyService | undefined;
  let specialExamAutomationService: SpecialExamAutomationService | undefined;
  // Register study consumption routes (PR6-7) if all required stores are provided.
  if (
    opts.config &&
    opts.sessionStore &&
    opts.userStore &&
    opts.flashcardStore &&
    opts.flashcardReviewStore &&
    opts.quizStore &&
    opts.quizQuestionStore &&
    opts.quizAttemptStore &&
    opts.moduleStore &&
    opts.lessonStore &&
    opts.progressStore
  ) {
    sharedStudyService = new StudyService(
      opts.flashcardStore,
      opts.flashcardReviewStore,
      opts.quizStore,
      opts.quizQuestionStore,
      opts.quizAttemptStore,
      opts.moduleStore,
      opts.lessonStore,
      opts.progressStore,
      defaultPolicy,
      opts.auditService,
      opts.organizationStore,
      opts.userFlashcardScheduleStore,
      opts.courseStore,
      opts.config.systemOrganizationId as OrganizationId,
      opts.studySessionStore,
      opts.flashcardStudySessionStore,
      entitlementService,
      opts.subCourseGroupStore,
      opts.coursePublicationStore,
    );

    if (
      sharedStudyService &&
      opts.commerceStore &&
      opts.courseStore &&
      opts.moduleStore
    ) {
      specialExamAutomationService = new SpecialExamAutomationService({
        commerceStore: opts.commerceStore,
        studyService: sharedStudyService,
        courseStore: opts.courseStore,
        moduleStore: opts.moduleStore,
        systemOrganizationId: opts.config?.systemOrganizationId
          ? (opts.config.systemOrganizationId as OrganizationId)
          : undefined,
      });
    }

    await app.register(studyRoutes, {
      sessionService: new SessionService(
        opts.sessionStore,
        opts.config.session,
      ),
      userStore: opts.userStore,
      organizationStore: opts.organizationStore,
      courseStore: opts.courseStore,
      flashcardStore: opts.flashcardStore,
      flashcardReviewStore: opts.flashcardReviewStore,
      userFlashcardScheduleStore: opts.userFlashcardScheduleStore,
      quizStore: opts.quizStore,
      quizQuestionStore: opts.quizQuestionStore,
      quizAttemptStore: opts.quizAttemptStore,
      moduleStore: opts.moduleStore,
      lessonStore: opts.lessonStore,
      progressStore: opts.progressStore,
      auditService: opts.auditService,
      systemOrganizationId: opts.config.systemOrganizationId as OrganizationId,
      studySessionStore: opts.studySessionStore,
      flashcardStudySessionStore: opts.flashcardStudySessionStore,
      entitlementService,
      studyService: sharedStudyService,
      subCourseGroupStore: opts.subCourseGroupStore,
      annotationStore:
        opts.annotationStore ??
        (opts.db
          ? new (await import("../modules/study/index.js")).DrizzleLessonAnnotationStore(opts.db)
          : new (await import("../modules/study/index.js")).InMemoryLessonAnnotationStore()),
      reportStore:
        opts.reportStore ??
        (opts.db
          ? new (await import("../modules/study/index.js")).DrizzleContentReportStore(opts.db)
          : new (await import("../modules/study/index.js")).InMemoryContentReportStore()),
      annotationService: opts.annotationService,
      dailyPlanStore:
        opts.dailyPlanStore ??
        (opts.db
          ? new (await import("../modules/study/index.js")).DrizzleDailyStudyPlanStore(opts.db)
          : undefined),
      studyPlannerService: opts.studyPlannerService,
      coursePublicationStore: opts.coursePublicationStore,
      personalSummaryService: opts.personalSummaryService,
      mindMapService: opts.mindMapService,
    });
  }

  // Register AI Study Assistant routes (POST /v1/ai/ask)
  // Dedicated OpenRouter/DeepSeek gateway with zero fallback to Gemini or Cloudflare.
  if (
    opts.config &&
    opts.sessionStore &&
    opts.userStore &&
    opts.conversationStore &&
    opts.lessonStore &&
    opts.moduleStore &&
    opts.courseStore &&
    opts.organizationStore
  ) {
    // Register AI Study Assistant routes (POST /v1/ai/ask)
    // AI Study Assistant strictly uses Google Gemini (gemini-3.5-flash-lite) with zero fallback to GapGPT, OpenRouter, DeepSeek, or Cloudflare.
    const assistantGateway =
      opts.assistantGateway ??
      opts.adminGateway ??
      opts.gateway ??
      (() => {
        if (
          opts.config.generation.aiProvider !== "mock" &&
          opts.config.nodeEnv === "production" &&
          !opts.redis
        ) {
          throw new DomainError(
            "service_unavailable",
            "Assistant Gemini gateway cannot be initialized without Redis rate limiter in production.",
          );
        }
        return createModelGateway({
          provider: opts.config.generation.aiProvider === "mock" ? "mock" : "gemini",
          enableFallback: false,
          geminiApiKey: opts.config.generation.geminiApiKey,
          geminiApiKeys: opts.config.generation.geminiApiKeys,
          geminiKeyConfigs: opts.config.generation.geminiKeyConfigs,
          geminiRedis: opts.redis,
          geminiQuotas: opts.config.generation.geminiQuotas,
          geminiModel: opts.config.generation.geminiModel,
          geminiSocksProxyUrl: opts.config.generation.geminiSocksProxyUrl,
        });
      })();

    await app.register(assistantRoutes, {
      sessionService: new SessionService(
        opts.sessionStore,
        opts.config.session,
      ),
      userStore: opts.userStore,
      assistantGateway,
      conversationStore: opts.conversationStore,
      lessonStore: opts.lessonStore,
      moduleStore: opts.moduleStore,
      courseStore: opts.courseStore,
      organizationStore: opts.organizationStore,
      auditService: opts.auditService,
      systemOrganizationId: opts.config.systemOrganizationId as OrganizationId,
      entitlementService,
    });
  }

  // Register Admin routes
  if (
    opts.config &&
    opts.sessionStore &&
    opts.userStore &&
    opts.adminStore
  ) {
    const progressStore =
      opts.generationProgressStore ??
      ((opts.adminStore as any)?.db
        ? new DrizzleGenerationProgressStore((opts.adminStore as any).db)
        : new InMemoryGenerationProgressStore());

    const progressService =
      opts.generationProgressService ??
      new GenerationProgressService(progressStore);

    const recoveryService =
      (opts.adminStore as any)?.db &&
      opts.courseStore &&
      opts.documentStore &&
      opts.generatedContentStore &&
      opts.documentChunkStore
        ? new GenerationRecoveryService(
            (opts.adminStore as any).db,
            opts.courseStore,
            opts.documentStore,
            opts.generatedContentStore,
            opts.documentChunkStore,
            opts.generationJobStore,
            opts.generationChunkStore,
            opts.auditService,
            progressStore,
            progressService,
            walletService,
            opts.walletStore,
          )
        : undefined;

    const officialGateway = opts.adminGateway ?? opts.gateway;

    const courseDraftService =
      opts.courseDraftService ??
      ((opts.adminStore as any)?.db && opts.courseStore
        ? new CourseDraftService({
            db: (opts.adminStore as any).db,
            draftSessionStore: new DrizzleCourseDraftSessionStore((opts.adminStore as any).db),
            draftChangeStore: new DrizzleCourseDraftChangeStore((opts.adminStore as any).db),
            releaseStore: new DrizzleCourseReleaseStore((opts.adminStore as any).db),
            courseStore: opts.courseStore,
            coursePublicationStore: opts.coursePublicationStore,
            systemOrganizationId: opts.systemOrganizationId,
            moduleStore: opts.moduleStore,
            lessonStore: opts.lessonStore,
            flashcardStore: opts.flashcardStore,
            quizStore: opts.quizStore,
            quizQuestionStore: opts.quizQuestionStore,
            subCourseGroupStore: opts.subCourseGroupStore,
            adminStore: opts.adminStore,
          })
        : undefined);

    const officialContentService =
      opts.officialContentService ??
      (opts.courseStore &&
      opts.moduleStore &&
      opts.lessonStore &&
      opts.flashcardStore &&
      opts.quizStore &&
      opts.quizQuestionStore &&
      opts.documentStore &&
      opts.generatedContentStore &&
      opts.documentChunkStore &&
      officialGateway &&
      opts.queue &&
      opts.generatedContentCitationStore
        ? new OfficialContentService(
            (opts.adminStore as any).db,
            opts.courseStore,
            opts.moduleStore,
            opts.lessonStore,
            opts.flashcardStore,
            opts.quizStore,
            opts.quizQuestionStore,
            opts.documentStore,
            opts.generatedContentStore,
            (() => {
              const gs = new GenerationService(
                opts.generatedContentStore,
                opts.generatedContentCitationStore,
                officialGateway,
                opts.documentStore,
                opts.documentChunkStore,
                defaultPolicy,
                opts.auditService,
                opts.organizationStore,
                opts.moduleStore,
                opts.lessonStore,
                opts.flashcardStore,
                opts.quizStore,
                opts.quizQuestionStore,
                opts.courseStore,
                opts.config.systemOrganizationId as OrganizationId,
                opts.generationChunkStore,
                opts.generationJobStore,
                progressService,
              );
              gs.setQuestionPatternStore(questionPatternStore);
              if (opts.sourcePackStore) {
                gs.setSourcePackStore(opts.sourcePackStore);
              }
              return gs;
            })(),
            new ReviewService(
              opts.generatedContentStore,
              opts.generatedContentCitationStore,
              opts.documentStore,
              opts.documentChunkStore,
              opts.moduleStore,
              opts.lessonStore,
              defaultPolicy,
              opts.queue,
              opts.auditService,
              opts.flashcardStore,
              opts.quizStore,
              opts.quizQuestionStore,
              opts.organizationStore,
              opts.commerceStore,
              undefined,
              specialExamAutomationService,
              opts.config.systemOrganizationId as OrganizationId,
            ),
            opts.adminStore,
            opts.config.systemOrganizationId as OrganizationId,
            recoveryService,
            progressService,
            courseDraftService,
            opts.sourcePackStore,
          )
        : undefined);

    const deviceService = opts.deviceStore
      ? new DeviceService(opts.deviceStore)
      : undefined;

    const contentExportService =
      opts.contentExportService ??
      ((opts.adminStore as any)?.db && opts.storageProvider
        ? new ContentExportService((opts.adminStore as any).db, opts.storageProvider)
        : undefined);

    const contentImportService =
      opts.contentImportService ??
      ((opts.adminStore as any)?.db && opts.storageProvider
        ? new ContentImportService((opts.adminStore as any).db, opts.storageProvider)
        : undefined);

    const promotionService =
      opts.promotionService ??
      ((opts.adminStore as any)?.db
        ? new PromotionService((opts.adminStore as any).db, walletService)
        : (opts.commerceStore as any)?.db
          ? new PromotionService((opts.commerceStore as any).db, walletService)
          : undefined);

    await app.register(adminRoutes, {
      prefix: "/v1/admin",
      sessionService: new SessionService(
        opts.sessionStore,
        opts.config.session,
      ),
      userStore: opts.userStore,
      adminStore: opts.adminStore,
      deviceService,
      documentProcessingService: opts.documentStore && opts.documentChunkStore && opts.storageProvider ? new DocumentProcessingService(opts.documentStore, opts.documentChunkStore, opts.storageProvider, defaultPolicy, opts.auditService, opts.organizationStore, progressService, opts.generationChunkStore, opts.generatedContentStore, opts.config?.systemOrganizationId, opts.gateway && "transcribeAudio" in opts.gateway && typeof opts.gateway.transcribeAudio === "function" ? (opts.gateway as import("../modules/documents/extraction/audio-extractor.js").AudioTranscriber) : undefined) : undefined,
      documentService: opts.documentStore && opts.storageProvider && opts.organizationStore ? new DocumentService(opts.documentStore, opts.storageProvider, opts.organizationStore, defaultPolicy, opts.auditService, opts.documentChunkStore, opts.generatedContentStore, opts.generationJobStore, opts.flashcardStore, opts.quizStore, opts.courseStore, opts.moduleStore, opts.lessonStore, opts.entitlementService ?? entitlementService, opts.config?.systemOrganizationId, opts.sourcePackStore, opts.coursePublicationStore) : undefined,
      generationQueue: opts.queue,
      generationJobStore: opts.generationJobStore,
      officialContentService,
      courseDraftService,
      contentPackStore: opts.contentPackStore,
      coursePublicationStore: opts.coursePublicationStore,
      commerceStore: opts.commerceStore,
      studyService: sharedStudyService,
      specialExamAutomationService,
      auditService: opts.auditService,
      contentExportService,
      contentImportService,
      systemOrganizationId: opts.config?.systemOrganizationId,
      organizationStore: opts.organizationStore,
      courseStore: opts.courseStore,
      moduleStore: opts.moduleStore,
      lessonStore: opts.lessonStore,
      generatedContentStore: opts.generatedContentStore,
      subCourseGroupStore: opts.subCourseGroupStore,
      contentReportStore: opts.reportStore,
      notificationService,
      walletService,
      promotionService,
      referralService,
      questionPatternStore,
      quizQuestionStore: opts.quizQuestionStore,
      gateway: opts.adminGateway ?? opts.gateway,
      redis: opts.redis,
      ga4Service,
      errorStore: opts.errorStore,
      errorMonitoringService: opts.errorMonitoringService,
      crmStore: opts.crmStore,
      crmService: opts.crmService,
      crmCampaignQueue: opts.crmCampaignQueue,
      crmChannelAdapterRegistry: opts.crmChannelAdapterRegistry,
    });
  }

  // Register Library & Content Pack routes
  if (
    opts.config &&
    opts.sessionStore &&
    opts.userStore &&
    opts.contentPackStore &&
    opts.contentPackUsageStore &&
    opts.documentStore &&
    opts.generatedContentStore
  ) {
    await app.register(libraryRoutes, {
      sessionService: new SessionService(
        opts.sessionStore,
        opts.config.session,
      ),
      userStore: opts.userStore,
      contentPackStore: opts.contentPackStore,
      contentPackUsageStore: opts.contentPackUsageStore,
      documentStore: opts.documentStore,
      generatedContentStore: opts.generatedContentStore,
      organizationStore: opts.organizationStore,
      courseStore: opts.courseStore,
      auditService: opts.auditService,
      entitlementService,
      commerceStore: opts.commerceStore,
      systemOrganizationId: opts.config?.systemOrganizationId
        ? (opts.config.systemOrganizationId as OrganizationId)
        : undefined,
    });
  }

  // Register Commerce & Monetization routes
  if (
    opts.config &&
    opts.sessionStore &&
    opts.userStore &&
    opts.commerceStore
  ) {
    const gateway = opts.paymentGateway ?? new MockPaymentGateway();
    const promotionService =
      opts.promotionService ??
      ((opts.adminStore as any)?.db
        ? new PromotionService((opts.adminStore as any).db, walletService)
        : (opts.commerceStore as any)?.db
          ? new PromotionService((opts.commerceStore as any).db, walletService)
          : undefined);

    await app.register(commerceRoutes, {
      sessionService: new SessionService(
        opts.sessionStore,
        opts.config.session,
      ),
      userStore: opts.userStore,
      commerceStore: opts.commerceStore,
      gateway,
      storageProvider: opts.storageProvider,
      courseStore: opts.courseStore,
      moduleStore: opts.moduleStore,
      lessonStore: opts.lessonStore,
      documentStore: opts.documentStore,
      flashcardStore: opts.flashcardStore,
      quizStore: opts.quizStore,
      contentPackStore: opts.contentPackStore,
      auditService: opts.auditService,
      cardToCardConfig: opts.config?.commerce?.cardToCard,
      onlinePaymentEnabled:
        opts.config?.commerce?.onlinePaymentEnabled ?? false,
      mockPaymentEnabled: opts.config?.commerce?.mockPaymentEnabled ?? false,
      modelGateway: opts.gateway,
      studyService: sharedStudyService,
      notificationService,
      walletService,
      subscriptionCreditBonusesProvider: opts.adminStore
        ? () => opts.adminStore!.getSubscriptionCreditBonuses()
        : undefined,
      promotionService,
      referralService,
      paymentRateLimiter: opts.paymentRateLimiter,
      redis: opts.redis,
      ga4Service,
      systemOrganizationId: opts.config?.systemOrganizationId
        ? (opts.config.systemOrganizationId as OrganizationId)
        : undefined,
    });
  }

  // Register Wallet & Credits routes
  if (
    opts.config &&
    opts.sessionStore &&
    opts.userStore &&
    opts.walletStore
  ) {
    await app.register(walletRoutes, {
      sessionService: new SessionService(
        opts.sessionStore,
        opts.config.session,
      ),
      userStore: opts.userStore,
      walletStore: opts.walletStore,
      commerceStore: opts.commerceStore,
      promotionService: opts.promotionService,
      auditService: opts.auditService,
    });
  }

  // Register Referral & Invite routes
  if (
    opts.config &&
    opts.sessionStore &&
    opts.userStore &&
    (opts.referralStore || referralService)
  ) {
    await app.register(referralRoutes, {
      sessionService: new SessionService(
        opts.sessionStore,
        opts.config.session,
      ),
      userStore: opts.userStore,
      referralStore: opts.referralStore!,
      walletService,
      notificationService,
      auditService: opts.auditService,
      referralService,
    });
  }

  // Register Notifications routes
  if (
    opts.config &&
    opts.sessionStore &&
    opts.userStore &&
    notificationService
  ) {
    await app.register(notificationRoutes, {
      sessionService: new SessionService(
        opts.sessionStore,
        opts.config.session,
      ),
      userStore: opts.userStore,
      notificationService,
    });
  }

  // Register Search routes if all stores provided
  if (
    opts.config &&
    opts.sessionStore &&
    opts.userStore &&
    opts.searchStore
  ) {
    await app.register(searchRoutes, {
      sessionService: new SessionService(
        opts.sessionStore,
        opts.config.session,
      ),
      userStore: opts.userStore,
      searchStore: opts.searchStore,
      systemOrganizationId: opts.config.systemOrganizationId as OrganizationId,
    });
  }

  // Register Public Blog routes
  if (opts.blogStore) {
    await app.register(blogRoutes, {
      blogStore: opts.blogStore,
      storageProvider: opts.storageProvider,
    });
  }

  // Register Admin Blog routes
  if (
    opts.config &&
    opts.sessionStore &&
    opts.userStore &&
    opts.blogStore
  ) {
    await app.register(adminBlogRoutes, {
      sessionService: new SessionService(
        opts.sessionStore,
        opts.config.session,
      ),
      userStore: opts.userStore,
      blogStore: opts.blogStore,
      storageProvider: opts.storageProvider,
    });
  }

  // Register User Support & Feedback routes
  if (
    opts.config &&
    opts.sessionStore &&
    opts.userStore &&
    (opts.supportStore || opts.supportService)
  ) {
    const supportNotificationQueue =
      opts.supportNotificationQueue ??
      (opts.emailService
        ? new InMemorySupportNotificationQueue({
            emailService: opts.emailService,
            notificationStore: opts.notificationStore,
            userStore: opts.userStore,
            appUrl: opts.config.appUrl,
          })
        : undefined);

    const supportService =
      opts.supportService ??
      new SupportService(
        opts.supportStore!,
        notificationService,
        opts.auditService,
        supportNotificationQueue,
        opts.userStore,
      );

    await app.register(supportRoutes, {
      sessionService: new SessionService(
        opts.sessionStore,
        opts.config.session,
      ),
      userStore: opts.userStore,
      supportService,
      storageProvider: opts.storageProvider,
    });

    await app.register(adminSupportRoutes, {
      sessionService: new SessionService(
        opts.sessionStore,
        opts.config.session,
      ),
      userStore: opts.userStore,
      supportService,
    });
  }

  // Register Teacher Platform routes
  if (
    opts.config &&
    opts.sessionStore &&
    opts.userStore &&
    opts.organizationStore &&
    opts.classroomStore &&
    opts.classroomMemberStore &&
    opts.teacherExamStore &&
    opts.teacherExamQuestionStore &&
    opts.teacherExamAttemptStore &&
    opts.teacherExamAttemptAnswerStore
  ) {
    const classroomService = new ClassroomService(
      opts.classroomStore,
      opts.classroomMemberStore,
      opts.teacherExamStore,
      opts.organizationStore,
      opts.userStore,
    );

    const examService = new TeacherExamService(
      opts.teacherExamStore,
      opts.teacherExamQuestionStore,
      opts.classroomStore,
      opts.organizationStore,
      opts.classroomMemberStore,
      notificationService,
    );

    const attemptService = new TeacherExamAttemptService(
      opts.teacherExamAttemptStore,
      opts.teacherExamAttemptAnswerStore,
      opts.teacherExamStore,
      opts.teacherExamQuestionStore,
      opts.classroomStore,
      opts.classroomMemberStore,
    );

    const resultService = new TeacherExamResultService(
      opts.teacherExamStore,
      opts.teacherExamAttemptStore,
      opts.teacherExamAttemptAnswerStore,
      opts.classroomStore,
      opts.classroomMemberStore,
      opts.organizationStore,
      opts.userStore,
    );

    const assignmentStore =
      opts.assignmentStore ??
      (opts.db
        ? new DrizzleAssignmentStore(opts.db)
        : new InMemoryAssignmentStore());

    const assignmentSubmissionStore =
      opts.assignmentSubmissionStore ??
      (opts.db
        ? new DrizzleAssignmentSubmissionStore(opts.db)
        : new InMemoryAssignmentSubmissionStore());

    const assignmentService =
      opts.assignmentService ??
      new AssignmentService(
        assignmentStore,
        assignmentSubmissionStore,
        opts.classroomStore,
        opts.classroomMemberStore,
        opts.organizationStore,
        opts.userStore,
        defaultPolicy,
        notificationService,
        opts.storageProvider,
      );

    const contentStore =
      opts.contentStore ??
      (opts.db
        ? new DrizzleClassroomContentStore(opts.db)
        : new InMemoryClassroomContentStore());

    const contentService =
      opts.contentService ??
      new ClassroomContentService(
        contentStore,
        opts.classroomStore,
        opts.classroomMemberStore,
        opts.organizationStore,
        opts.userStore,
        defaultPolicy,
        opts.storageProvider,
      );

    const teacherConversationStore =
      opts.teacherConversationStore ??
      (opts.db
        ? new DrizzleTeacherConversationStore(opts.db)
        : new InMemoryTeacherConversationStore());

    const teacherConversationMessageStore =
      opts.teacherConversationMessageStore ??
      (opts.db
        ? new DrizzleTeacherConversationMessageStore(opts.db)
        : new InMemoryTeacherConversationMessageStore());

    const teacherMessageService =
      opts.teacherMessageService ??
      new TeacherMessageService(
        teacherConversationStore,
        teacherConversationMessageStore,
        opts.classroomStore,
        opts.classroomMemberStore,
        opts.userStore,
        notificationService,
      );

    await app.register(teacherRoutes, {
      sessionService: new SessionService(
        opts.sessionStore,
        opts.config.session,
      ),
      userStore: opts.userStore,
      classroomService,
      examService,
      resultService,
      assignmentService,
      contentService,
      messageService: teacherMessageService,
      storageProvider: opts.storageProvider,
    });

    await app.register(studentTeacherPlatformRoutes, {
      sessionService: new SessionService(
        opts.sessionStore,
        opts.config.session,
      ),
      userStore: opts.userStore,
      classroomService,
      attemptService,
      resultService,
      assignmentService,
      contentService,
      messageService: teacherMessageService,
      storageProvider: opts.storageProvider,
    });
  }

  // ---------------------------------------------------------------------------
  // AVANA Studio & Marketing Quizzes Module
  // ---------------------------------------------------------------------------
  const effectiveDbForStudio = opts.db;
  const marketingQuizStore =
    opts.marketingQuizStore ??
    (effectiveDbForStudio
      ? new DrizzleMarketingQuizStore(effectiveDbForStudio)
      : new InMemoryMarketingQuizStore());

  const marketingQuestionBankStore =
    opts.marketingQuestionBankStore ??
    (effectiveDbForStudio
      ? new DrizzleMarketingQuestionBankStore(effectiveDbForStudio)
      : new InMemoryMarketingQuestionBankStore());

  const marketingQuizAttemptStore =
    opts.marketingQuizAttemptStore ??
    (effectiveDbForStudio
      ? new DrizzleMarketingQuizAttemptStore(effectiveDbForStudio)
      : new InMemoryMarketingQuizAttemptStore());

  const studioService =
    opts.studioService ??
    new StudioService(
      marketingQuizStore,
      marketingQuestionBankStore,
      marketingQuizAttemptStore,
      opts.quizQuestionStore,
      opts.organizationStore,
      effectiveDbForStudio,
      opts.studioExamStore,
      opts.studioExamQueue,
      questionPatternStore,
      opts.config?.systemOrganizationId,
    );

  const studioAiGateway = opts.gateway ?? opts.adminGateway;
  const studioAiService =
    opts.studioAiService ??
    (studioAiGateway ? new StudioAiService(studioAiGateway) : undefined);

  if (
    opts.config?.nodeEnv === "production" &&
    !opts.pollStore &&
    !effectiveDbForStudio
  ) {
    throw new Error(
      "Production configuration error: DrizzlePollStore requires a valid database connection in production",
    );
  }

  const pollStore =
    opts.pollStore ??
    (effectiveDbForStudio
      ? new DrizzlePollStore(effectiveDbForStudio)
      : new InMemoryPollStore());

  const pollResponseStore =
    opts.pollResponseStore ??
    (effectiveDbForStudio
      ? new DrizzlePollResponseStore(effectiveDbForStudio)
      : new InMemoryPollResponseStore());

  if (
    pollStore instanceof InMemoryPollStore &&
    pollResponseStore instanceof InMemoryPollResponseStore
  ) {
    pollStore.setResponseStore(pollResponseStore);
  }

  const pollService =
    opts.pollService ??
    new PollService({
      pollStore,
      responseStore: pollResponseStore,
      organizationStore: opts.organizationStore,
    });

  // Register Studio Management routes if auth is configured
  if (opts.config && opts.sessionStore && opts.userStore) {
    await app.register(studioRoutes, {
      sessionService: new SessionService(
        opts.sessionStore,
        opts.config.session,
      ),
      userStore: opts.userStore,
      studioService,
      studioAiService,
    });

    await app.register(studioPollRoutes, {
      sessionService: new SessionService(
        opts.sessionStore,
        opts.config.session,
      ),
      userStore: opts.userStore,
      pollService,
    });
  }

  // Register Public Quiz Taking routes (accessible to guests without auth)
  await app.register(publicQuizRoutes, {
    sessionService:
      opts.config && opts.sessionStore
        ? new SessionService(opts.sessionStore, opts.config.session)
        : undefined,
    userStore: opts.userStore,
    studioService,
  });

  // Register Public Poll Taking routes (accessible to guests without auth)
  await app.register(publicPollRoutes, {
    pollService,
    allowedOrigins: opts.config?.security?.cors?.origin ?? [],
  });

  // Register Presentation Assistant routes
  if (
    opts.presentationProjectStore &&
    opts.presentationSlideStore &&
    opts.organizationStore &&
    opts.config &&
    opts.sessionStore &&
    opts.userStore
  ) {
    const sessionService = new SessionService(
      opts.sessionStore,
      opts.config.session,
    );

    const effectiveGateway = opts.adminGateway ?? opts.gateway;
    const generationService =
      opts.presentationGenerationService ??
      (effectiveGateway
        ? new PresentationGenerationService({
            projectStore: opts.presentationProjectStore,
            slideStore: opts.presentationSlideStore,
            organizationStore: opts.organizationStore,
            gateway: effectiveGateway,
          })
        : undefined);

    const layoutService =
      opts.presentationLayoutService ??
      new PresentationLayoutService({
        projectStore: opts.presentationProjectStore,
        slideStore: opts.presentationSlideStore,
        organizationStore: opts.organizationStore,
      });

    const referenceIntegrationService =
      opts.presentationReferenceIntegrationService ??
      (opts.presentationReferenceStore && opts.documentChunkStore
        ? new PresentationReferenceIntegrationService({
            referenceStore: opts.presentationReferenceStore,
            projectStore: opts.presentationProjectStore,
            organizationStore: opts.organizationStore,
            chunkStore: opts.documentChunkStore,
            documentStore: opts.documentStore,
          })
        : undefined);

    if (generationService) {
      await app.register(presentationProjectRoutes, {
        projectStore: opts.presentationProjectStore,
        slideStore: opts.presentationSlideStore,
        referenceStore: opts.presentationReferenceStore,
        generationService,
        layoutService,
        referenceIntegrationService,
        organizationStore: opts.organizationStore,
        sessionService,
        userStore: opts.userStore,
        storageProvider: opts.storageProvider,
        walletService,
        operationStore: opts.presentationGenerationOperationStore,
        operationService: opts.presentationGenerationOperationService,
      });
    }

    if (opts.presentationReferenceStore) {
      const referenceService =
        opts.presentationReferenceService ??
        new PresentationReferenceService({
          referenceStore: opts.presentationReferenceStore,
          projectStore: opts.presentationProjectStore,
          organizationStore: opts.organizationStore,
          documentStore: opts.documentStore,
        });

      await app.register(presentationReferenceRoutes, {
        service: referenceService,
        sessionService,
        userStore: opts.userStore,
        storageProvider: opts.storageProvider,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Pocket Clinical Reviewer Governance Routes (/v1/pocket/reviewers)
  // ---------------------------------------------------------------------------
  const avanaPocketEnabled =
    opts.config?.features?.avanaPocketEnabled ??
    process.env.FEATURE_AVANA_POCKET === "true";

  if (
    (opts.db || opts.pocketReviewerStore || opts.pocketReviewerService) &&
    opts.userStore &&
    opts.sessionStore &&
    opts.config
  ) {
    const reviewerStore =
      opts.pocketReviewerStore ??
      (opts.db ? new DrizzleReviewerStore(opts.db) : undefined);

    const sharedReviewerService =
      opts.pocketReviewerService ??
      (reviewerStore
        ? new ReviewerService({
            reviewerStore,
            db: opts.db,
          })
        : undefined);

    if (sharedReviewerService) {
      const reviewerSessionService = new SessionService(
        opts.sessionStore,
        opts.config.session,
      );

      await app.register(pocketReviewerRoutes, {
        reviewerService: sharedReviewerService,
        sessionService: reviewerSessionService,
        userStore: opts.userStore,
        avanaPocketEnabled,
      });
    }

    const assertionReviewStore =
      opts.pocketAssertionReviewStore ??
      (opts.db ? new DrizzleAssertionReviewStore(opts.db) : undefined);

    if (assertionReviewStore || opts.pocketAssertionReviewService) {
      const assertionReviewService =
        opts.pocketAssertionReviewService ??
        new AssertionReviewService({
          assertionReviewStore: assertionReviewStore!,
          reviewerService: sharedReviewerService,
          db: opts.db,
        });

      const assertionSessionService = new SessionService(
        opts.sessionStore,
        opts.config.session,
      );

      await app.register(pocketAssertionReviewRoutes, {
        assertionReviewService,
        sessionService: assertionSessionService,
        userStore: opts.userStore,
        avanaPocketEnabled,
      });
    }

    const assertionVerificationStore =
      opts.pocketAssertionVerificationStore ??
      (opts.db ? new DrizzleAssertionVerificationStore(opts.db) : undefined);

    if (
      (assertionVerificationStore || opts.pocketAssertionVerificationService) &&
      (assertionReviewStore || opts.pocketAssertionReviewService) &&
      (reviewerStore || opts.pocketReviewerService)
    ) {
      const activeReviewerService =
        opts.pocketReviewerService ??
        new ReviewerService({
          reviewerStore: reviewerStore!,
          db: opts.db,
        });

      const activeAssertionReviewStore =
        opts.pocketAssertionReviewStore ??
        (opts.db ? new DrizzleAssertionReviewStore(opts.db) : undefined);

      const assertionVerificationService =
        opts.pocketAssertionVerificationService ??
        new AssertionVerificationService({
          verificationStore: assertionVerificationStore!,
          assertionStore: activeAssertionReviewStore!,
          reviewerService: activeReviewerService,
          db: opts.db,
        });

      const verificationSessionService = new SessionService(
        opts.sessionStore,
        opts.config.session,
      );

      await app.register(pocketAssertionVerificationRoutes, {
        assertionVerificationService,
        sessionService: verificationSessionService,
        userStore: opts.userStore,
        avanaPocketEnabled,
      });
    }

    const assertionPublishingStore =
      opts.pocketAssertionPublishingStore ??
      (opts.db ? new DrizzleAssertionPublishingStore(opts.db) : undefined);

    if (
      (assertionPublishingStore || opts.pocketAssertionPublishingService) &&
      (assertionReviewStore || opts.pocketAssertionReviewService) &&
      (assertionVerificationStore || opts.pocketAssertionVerificationService)
    ) {
      const activeAssertionReviewStore =
        opts.pocketAssertionReviewStore ??
        (opts.db ? new DrizzleAssertionReviewStore(opts.db) : undefined);

      const activeAssertionVerificationStore =
        opts.pocketAssertionVerificationStore ??
        (opts.db ? new DrizzleAssertionVerificationStore(opts.db) : undefined);

      const assertionPublishingService =
        opts.pocketAssertionPublishingService ??
        new AssertionPublishingService({
          publishingStore: assertionPublishingStore!,
          assertionStore: activeAssertionReviewStore!,
          verificationStore: activeAssertionVerificationStore!,
          db: opts.db,
          onPublicationCommitted: opts.pocketOutboxDispatcher
            ? () => opts.pocketOutboxDispatcher!.trigger()
            : undefined,
        });

      const publishingSessionService = new SessionService(
        opts.sessionStore,
        opts.config.session,
      );

      await app.register(pocketAssertionPublishingRoutes, {
        assertionPublishingService,
        sessionService: publishingSessionService,
        userStore: opts.userStore,
        avanaPocketEnabled,
      });
    }

    const assertionConsumptionStore =
      opts.pocketAssertionConsumptionStore ??
      (opts.db ? new DrizzleAssertionConsumptionStore(opts.db) : undefined);

    if (assertionConsumptionStore || opts.pocketAssertionConsumptionService) {
      const assertionConsumptionService =
        opts.pocketAssertionConsumptionService ??
        new AssertionConsumptionService({
          consumptionStore: assertionConsumptionStore!,
        });

      const consumptionSessionService = new SessionService(
        opts.sessionStore,
        opts.config.session,
      );

      await app.register(pocketAssertionConsumptionRoutes, {
        assertionConsumptionService,
        sessionService: consumptionSessionService,
        userStore: opts.userStore,
        avanaPocketEnabled,
      });
    }

    // Pocket Clinical Search & Discovery Routes (/v1/pocket/search, /discovery, /related)
    const pocketSearchStore =
      opts.pocketSearchStore ??
      (opts.db ? new DrizzlePocketSearchStore(opts.db) : undefined);

    if (pocketSearchStore || opts.pocketSearchService) {
      const pocketSearchService =
        opts.pocketSearchService ??
        new PocketSearchService({
          searchStore: pocketSearchStore!,
        });

      const searchSessionService = new SessionService(
        opts.sessionStore,
        opts.config.session,
      );

      await app.register(pocketSearchRoutes, {
        pocketSearchService,
        sessionService: searchSessionService,
        userStore: opts.userStore,
        avanaPocketEnabled,
      });
    }

    // Pocket Safety Override Administrative Routes (/v1/pocket/safety-overrides)
    const safetyOverrideStore =
      opts.pocketSafetyOverrideStore ??
      (opts.db ? new DrizzleSafetyOverrideStore(opts.db) : undefined);

    if (safetyOverrideStore || opts.pocketSafetyOverrideService) {
      const safetyOverrideService =
        opts.pocketSafetyOverrideService ??
        new SafetyOverrideService({
          safetyOverrideStore: safetyOverrideStore!,
          db: opts.db,
        });

      const safetyOverrideSessionService = new SessionService(
        opts.sessionStore,
        opts.config.session,
      );

      await app.register(pocketSafetyOverrideRoutes, {
        safetyOverrideService,
        sessionService: safetyOverrideSessionService,
        userStore: opts.userStore,
        avanaPocketEnabled,
      });
    }

    // Pocket Admin Dashboard Routes (/v1/pocket/admin/summary)
    const pocketAdminStore =
      opts.pocketAdminStore ??
      (opts.db ? new DrizzlePocketAdminStore(opts.db) : undefined);

    if (pocketAdminStore || opts.pocketAdminService) {
      const reviewerServiceForAdmin =
        opts.pocketReviewerService ??
        (reviewerStore
          ? new ReviewerService({
              reviewerStore,
              db: opts.db,
            })
          : undefined);

      const pocketAdminService =
        opts.pocketAdminService ??
        new PocketAdminService({
          adminStore: pocketAdminStore!,
          reviewerService: reviewerServiceForAdmin,
          verificationStore: assertionVerificationStore,
        });

      const pocketAdminSessionService = new SessionService(
        opts.sessionStore,
        opts.config.session,
      );

      await app.register(pocketAdminRoutes, {
        pocketAdminService,
        sessionService: pocketAdminSessionService,
        userStore: opts.userStore,
        avanaPocketEnabled,
      });
    }
  }
};
