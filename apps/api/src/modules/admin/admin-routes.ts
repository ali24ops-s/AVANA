/**
 * Admin HTTP routes (Phase 1).
 */

import { randomUUID } from "node:crypto";
import type { FastifyPluginAsync } from "fastify";
import type { AuthMiddlewareDeps } from "../../http/authMiddleware.js";
import { makeAuthMiddleware } from "../../http/authMiddleware.js";
import { AdminService } from "./admin-service.js";
import type { AdminStore, AdminLessonDetailRecord } from "./admin-store.js";
import {
  Roles,
  asUserId,
  asCourseId,
  asModuleId,
  asLessonId,
  asOrganizationId,
  asDocumentId,
  asProductId,
  asContentPackId,
  asCoursePublicationId,
  buildAdminContentPackPreview,
  type Role,
  type UserId,
  type OrganizationId,
  type CourseId,
  type DocumentId,
  type LessonId,
  type QuestionPatternId,
  type SourcePackRole,
  normalizeRequestedContentTypes,
  asCourseDraftSessionId,
  asCourseDraftChangeId,
  type DraftEntityType,
  type DraftAction,
  type DraftChangePayload,
  type DraftSessionSource,
  buildActor,
  defaultPolicy,
  type ResourceContext,
  buildPdfFilename,
} from "@avana/domain";
import type { DocumentProcessingService } from "../documents/document-processing-service.js";
import type { DocumentService } from "../documents/document-service.js";
import type {
  GenerationQueue,
  GenerationJobPayload,
} from "../generation/generation-queue.js";
import type { GenerationJobStore } from "../generation/generation-jobs-store.js";
import { getPromptRegistry } from "../generation/prompt-registry.js";
import type { OfficialContentService } from "./official-content-service.js";
import type { ContentPackStore } from "../library/library-store.js";
import type { CommerceStore } from "../commerce/commerce-store.js";
import type {
  QuestionPatternStore,
} from "../generation/question-patterns-store.js";
import {
  DrizzleQuestionPatternStore,
  InMemoryQuestionPatternStore,
} from "../generation/question-patterns-store.js";
import { PatternExtractionService } from "../generation/pattern-extraction-service.js";
import {
  isQuestionPatternId,
  isQuestionPatternExampleId,
  parseQuestionPatternId,
  parseQuestionPatternExampleId,
} from "@avana/domain";
import type { PromotionService } from "../commerce/promotion-service.js";
import type { AuditService } from "../../observability/audit-service.js";
import type { DeviceService } from "../identity/device-service.js";
import type { ContentExportService } from "./content-export-service.js";
import type { ContentImportService } from "./content-import-service.js";
import type { ExportScope } from "./content-export-import-types.js";
import type { OrganizationStore } from "../organizations/organization-store.js";
import type { CourseStore, CoursePublicationStore } from "../courses/course-store.js";
import type { CourseDraftService } from "../courses/course-draft-service.js";
import type {
  ModuleStore,
  SubCourseGroupStore,
} from "../learning/learning-store.js";
import {
  DrizzleModuleStore,
  DrizzleSubCourseGroupStore,
  DrizzleLessonStore,
} from "../learning/drizzle-stores.js";
import type { StudyService } from "../study/study-service.js";
import type { SpecialExamAutomationService } from "../study/special-exam-automation-service.js";
import type { NotificationService } from "../notifications/notification-service.js";
import type { WalletService } from "../wallet/wallet-service.js";
import {
  type ContentReportStore,
  DrizzleContentReportStore,
  InMemoryContentReportStore,
} from "../study/index.js";
import {
  DomainError,
  calculateSpecialExamPrice,
  parseCourseId,
  parseModuleId,
  parseSubCourseGroupId,
  asSubCourseGroupId,
  auditContentReportStatusChanged,
  type SubCourseGroupId,
  type ModuleId,
  type ExamBlueprintItem,
  type SpecialExamScope,
} from "@avana/domain";

import { writeErrorEnvelope } from "../../http/errorEnvelope.js";
import { ContentRepairService } from "./content-repair-service.js";
import { ContentRepairAuditService } from "./content-repair-audit-service.js";
import {
  PdfGenerationService,
  defaultPdfGenerationService,
} from "./pdf-generation-service.js";
import type { ReviewSummaryPdfData } from "./pdf-template.js";
import {
  type ErrorMonitoringStore,
  DrizzleErrorStore,
  InMemoryErrorStore,
  type ErrorMonitoringService,
  type ErrorGroupStatus,
  type ErrorSeverity,
  type ErrorSource,
} from "../../observability/index.js";
import { crmRoutes } from "./crm/crm-routes.js";
import { CrmService } from "./crm/crm-service.js";
import { DrizzleCrmStore, InMemoryCrmStore, type CrmStore } from "./crm/crm-store.js";

export interface AdminRouteOptions extends AuthMiddlewareDeps {
  adminStore: AdminStore;
  crmStore?: CrmStore;
  crmService?: CrmService;
  crmCampaignQueue?: import("./crm/crm-campaign-queue.js").CrmCampaignQueue;
  crmChannelAdapterRegistry?: import("./crm/crm-channel-adapter.js").CrmChannelAdapterRegistry;
  pdfGenerationService?: PdfGenerationService;
  contentRepairService?: ContentRepairService;
  contentRepairAuditService?: ContentRepairAuditService;
  deviceService?: DeviceService;
  documentProcessingService?: DocumentProcessingService;
  documentService?: DocumentService;
  generationQueue?: GenerationQueue;
  generationJobStore?: GenerationJobStore;
  generatedContentStore?: import("../generation/generation-store.js").GeneratedContentStore;
  officialContentService?: OfficialContentService;
  courseDraftService?: CourseDraftService;
  contentPackStore?: ContentPackStore;
  coursePublicationStore?: CoursePublicationStore;
  commerceStore?: CommerceStore;
  studyService?: StudyService;
  specialExamAutomationService?: SpecialExamAutomationService;
  auditService?: AuditService;
  contentExportService?: ContentExportService;
  contentImportService?: ContentImportService;
  systemOrganizationId?: string;
  organizationStore?: OrganizationStore;
  courseStore?: CourseStore;
  moduleStore?: ModuleStore;
  subCourseGroupStore?: SubCourseGroupStore;
  lessonStore?: import("../learning/learning-store.js").LessonStore;
  contentReportStore?: ContentReportStore;
  notificationService?: NotificationService;
  walletService?: WalletService;
  promotionService?: PromotionService;
  referralService?: import("../referral/referral-service.js").ReferralService;
  questionPatternStore?: QuestionPatternStore;
  quizQuestionStore?: import("../study/index.js").QuizQuestionStore;
  gateway?: import("../generation/gateway/index.js").ModelGateway;
  adminGateway?: import("../generation/gateway/index.js").ModelGateway;
  redis?: import("ioredis").Redis;
  ga4Service?: import("../observability/ga4-measurement-protocol.js").Ga4MeasurementProtocolService;
  errorStore?: ErrorMonitoringStore;
  errorMonitoringService?: ErrorMonitoringService;
}

export const adminRoutes: FastifyPluginAsync<AdminRouteOptions> = async (
  app,
  opts,
) => {
  const { sessionService, userStore, adminStore, walletService, commerceStore, notificationService, promotionService, referralService, studyService, ga4Service } = opts;
  if (commerceStore && typeof (adminStore as any).setCommerceStore === "function") {
    (adminStore as any).setCommerceStore(commerceStore);
  }
  const adminService = new AdminService(adminStore, walletService, commerceStore, notificationService, promotionService, referralService, studyService, ga4Service, opts.auditService);
  const { requireAuth, requireRole } = makeAuthMiddleware({ sessionService, userStore });
  const pdfGenerationService = opts.pdfGenerationService ?? defaultPdfGenerationService;


  const contentRepairService =
    opts.contentRepairService ??
    new ContentRepairService({
      adminStore: opts.adminStore,
      lessonStore: opts.lessonStore ?? (opts.adminStore as any)?.learningStores?.lessonStore,
      generatedContentStore: opts.generatedContentStore ?? (opts.adminStore as any)?.generationStores?.generatedContentStore,
      auditService: opts.auditService,
    });

  const contentRepairAuditService =
    opts.contentRepairAuditService ??
    new ContentRepairAuditService({
      adminStore: opts.adminStore,
      lessonStore: opts.lessonStore ?? (opts.adminStore as any)?.learningStores?.lessonStore,
    });

  const contentReportStore: ContentReportStore =
    opts.contentReportStore ??
    ((opts.adminStore as any)?.db
      ? new DrizzleContentReportStore((opts.adminStore as any).db)
      : new InMemoryContentReportStore());

  const questionPatternStore: QuestionPatternStore =
    opts.questionPatternStore ??
    ((opts.adminStore as any)?.db
      ? new DrizzleQuestionPatternStore((opts.adminStore as any).db)
      : new InMemoryQuestionPatternStore());

  const errorStore: ErrorMonitoringStore =
    opts.errorStore ??
    opts.errorMonitoringService?.getStore() ??
    (opts.adminStore as any)?.errorStore ??
    ((opts.adminStore as any)?.db
      ? new DrizzleErrorStore((opts.adminStore as any).db)
      : new InMemoryErrorStore());

  // All routes here require platform_admin, EXCEPT authorized workspaces for support_agent, content_worker, course_editor, and organization_admin
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", async (request, reply) => {
    const rawPath = request.url.split("?")[0];
    const user = (request as unknown as { user?: { userId: string; email: string; role: string; globalRole?: string | null } }).user;
    if (!user) {
      throw new DomainError("unauthorized", "Not signed in");
    }

    // Superuser platform admin has full access
    if (user.globalRole === Roles.platform_admin || user.role === Roles.platform_admin) {
      return;
    }

    // Support Agent explicit operational boundaries:
    // Allowed: content problem reports, content repair (preview & apply & audit)
    // Strictly Denied: dashboard, users, commerce, system, settings, courses, documents, generation, export/import
    const isSupport = user.globalRole === Roles.support_agent || user.role === Roles.support_agent;
    if (isSupport) {
      const isSupportAllowed =
        rawPath.includes("/content-reports") ||
        rawPath.includes("/content-repair") ||
        rawPath === "/crm" ||
        rawPath.startsWith("/crm/") ||
        rawPath === "/v1/admin/crm" ||
        rawPath.startsWith("/v1/admin/crm/");

      if (isSupportAllowed) {
        return;
      }
      throw new DomainError("forbidden", "Access denied. Insufficient permissions.");
    }

    const normalizedPath = rawPath.replace(/\/+$/, "");
    if (normalizedPath.endsWith("/prompts") || normalizedPath.includes("/prompts/")) {
      if (
        user.globalRole === Roles.content_worker ||
        user.role === Roles.content_worker
      ) {
        return;
      }
      throw new DomainError("forbidden", "Access denied. Insufficient permissions.");
    }

    const isWorkerAllowed =
      rawPath.endsWith("/courses") ||
      rawPath.includes("/courses/") ||
      rawPath.includes("/content-studio/") ||
      rawPath.endsWith("/documents") ||
      rawPath.includes("/documents/") ||
      rawPath.endsWith("/generation") ||
      rawPath.includes("/generation/") ||
      rawPath.includes("/content/") ||
      rawPath.includes("/content-reports") ||
      rawPath.includes("/content-repair") ||
      rawPath.includes("/course-submissions") ||
      rawPath.includes("/content-packs") ||
      (rawPath.includes("/question-patterns") && (request.method === "GET" || rawPath.endsWith("/extract")));

    if (isWorkerAllowed) {
      if (
        user.globalRole === Roles.content_worker ||
        user.role === Roles.content_worker ||
        user.role === Roles.organization_admin ||
        user.role === Roles.course_editor ||
        user.globalRole === Roles.course_editor
      ) {
        return;
      }

      // Check if user is the genuine creator of the requested user/community course
      if (rawPath.includes("/content-studio/courses/") && opts.courseStore) {
        const match = rawPath.match(/\/content-studio\/courses\/([a-fA-F0-9-]+)/);
        if (match && match[1]) {
          try {
            const cId = parseCourseId(match[1]);
            const course = await opts.courseStore.findById(cId);
            if (course && !course.deletedAt) {
              const isOfficial =
                course.isOfficial === true ||
                !course.organizationId ||
                (Boolean(opts.systemOrganizationId) && course.organizationId === opts.systemOrganizationId);
              if (!isOfficial && course.creatorUserId && user.userId === course.creatorUserId) {
                return;
              }
            }
          } catch {
            // Ignore parse errors and let standard guard handle
          }
        }
      }

      // Check if user is the genuine creator of the community course containing this lesson
      if (rawPath.includes("/content/lessons/") && opts.adminStore && opts.courseStore) {
        const match = rawPath.match(/\/content\/lessons\/([a-fA-F0-9-]+)/);
        if (match && match[1]) {
          try {
            let existing: any = null;
            if (typeof opts.adminStore.getLesson === "function") {
              existing = await opts.adminStore.getLesson(match[1]);
            }
            if (!existing && (opts.adminStore as any).lessonStore) {
              existing = await (opts.adminStore as any).lessonStore.findById(asLessonId(match[1] as any));
            }
            if (existing?.moduleId) {
              let mod: any = null;
              if (typeof (opts.adminStore as any).getModule === "function") {
                mod = await (opts.adminStore as any).getModule(existing.moduleId);
              } else if ((opts.adminStore as any).moduleStore) {
                mod = await (opts.adminStore as any).moduleStore.findById(asModuleId(existing.moduleId as any));
              }
              if (mod?.courseId) {
                const course = await opts.courseStore.findById(asCourseId(mod.courseId as any));
                if (course && !course.deletedAt) {
                  const isOfficial =
                    course.isOfficial === true ||
                    !course.organizationId ||
                    (Boolean(opts.systemOrganizationId) && course.organizationId === opts.systemOrganizationId);
                  if (!isOfficial && course.creatorUserId && user.userId === course.creatorUserId) {
                    return;
                  }
                }
              }
            }
          } catch {
            // Ignore and fall through
          }
        }
      }

      throw new DomainError("forbidden", "Access denied. Insufficient permissions.");
    }

    await requireRole(Roles.platform_admin)(request, reply);
  });

  const crmStore: CrmStore =
    opts.crmStore ??
    ((opts.adminStore as any)?.db
      ? new DrizzleCrmStore((opts.adminStore as any).db)
      : new InMemoryCrmStore());

  const crmService: CrmService =
    opts.crmService ??
    new CrmService(
      crmStore,
      opts.auditService,
      opts.crmCampaignQueue,
      opts.crmChannelAdapterRegistry,
    );

  await app.register(crmRoutes, { crmService, prefix: "/crm" });

  const courseDraftService =
    opts.courseDraftService ?? opts.officialContentService?.courseDraftService;

  app.get("/dashboard", async (_request, reply) => {
    const stats = await adminService.getDashboardStats();
    return reply.send(stats);
  });

  app.get("/users", async (request, reply) => {
    const query = request.query as { page?: string; pageSize?: string; search?: string; role?: string; status?: string };
    const page = query.page ? parseInt(query.page, 10) : 1;
    const pageSize = query.pageSize ? parseInt(query.pageSize, 10) : 20;
    
    const result = await adminService.listUsers(page, pageSize, query.search, query.role, query.status);
    return reply.send(result);
  });

  app.get("/teachers", async (request, reply) => {
    const query = request.query as { page?: string; pageSize?: string; search?: string; status?: string };
    const page = query.page ? parseInt(query.page, 10) : 1;
    const pageSize = query.pageSize ? parseInt(query.pageSize, 10) : 20;

    const result = await adminService.listTeachers(page, pageSize, query.search, query.status);
    return reply.send(result);
  });

  app.get<{ Params: { id: string } }>("/teachers/:id", async (request, reply) => {
    const { id } = request.params;
    const result = await adminService.getTeacherOverview(id);
    return reply.send(result);
  });

  app.post<{ Params: { id: string } }>("/teachers/:id/approve", async (request, reply) => {
    const user = (request as unknown as { user: { userId: string } }).user;
    const { id } = request.params;
    await adminService.approveTeacher(user.userId, id);
    return reply.send({ success: true, teacherId: id, status: "approved" });
  });

  app.post<{ Params: { id: string }; Body: { reason?: string } }>("/teachers/:id/reject", async (request, reply) => {
    const user = (request as unknown as { user: { userId: string } }).user;
    const { id } = request.params;
    const body = (request.body || {}) as { reason?: string };
    await adminService.rejectTeacher(user.userId, id, body.reason);
    return reply.send({ success: true, teacherId: id, status: "rejected" });
  });

  app.get("/generation", async (request, reply) => {
    const query = request.query as { page?: string; pageSize?: string; status?: string };
    const page = query.page ? parseInt(query.page, 10) : 1;
    const pageSize = query.pageSize ? parseInt(query.pageSize, 10) : 20;
    
    const result = await adminService.listGenerationJobs(page, pageSize, query.status);
    return reply.send(result);
  });

  app.get("/generation/rejected-contents", async (request, reply) => {
    const query = request.query as {
      page?: string;
      pageSize?: string;
      type?: string;
      courseId?: string;
      search?: string;
    };
    const page = query.page ? parseInt(query.page, 10) : 1;
    const pageSize = query.pageSize ? parseInt(query.pageSize, 10) : 20;

    const result = await adminService.listRejectedGeneratedContents({
      page,
      pageSize,
      type: query.type,
      courseId: query.courseId,
      search: query.search,
    });
    return reply.send(result);
  });

  app.get("/system/integrity", async (_request, reply) => {
    const report = await adminService.getDataIntegrityReport();
    return reply.send(report);
  });

  // --- Phase 2 ---

  app.get("/courses", async (request, reply) => {
    try {
      const query = request.query as {
        page?: string;
        pageSize?: string;
        search?: string;
        scope?: "official" | "teacher" | "user" | "all";
      };
      const page = parseInt(query.page || "1", 10);
      const pageSize = parseInt(query.pageSize || "20", 10);
      const data = await opts.adminStore.listCourses({
        page,
        pageSize,
        search: query.search,
        scope: query.scope,
      });
      return reply.send(data);
    } catch (error) {
      request.log.error({ err: error }, "Failed to list courses");
      return reply.status(500).send({ code: "internal_error" });
    }
  });

  app.get("/courses/:id", async (request, reply) => {
    try {
      const { id } = request.params as { id: string };
      const course = await opts.adminStore.getCourseById(id);
      if (!course) {
        return reply.status(404).send({
          code: "not_found",
          error: "not_found",
          message: "دوره مورد نظر یافت نشد یا ممکن است حذف شده باشد.",
        });
      }
      return reply.send({ course });
    } catch (error) {
      request.log.error({ err: error }, "Failed to get course details");
      return reply.status(500).send({ code: "internal_error" });
    }
  });

  app.get("/documents", async (request, reply) => {
    try {
      const query = request.query as { page?: string; pageSize?: string; search?: string; status?: string };
      const page = parseInt(query.page || "1", 10);
      const pageSize = parseInt(query.pageSize || "20", 10);
      const data = await opts.adminStore.listDocuments({ page, pageSize, search: query.search, status: query.status });
      return reply.send(data);
    } catch (error) {
      request.log.error({ err: error }, "Failed to list documents");
      return reply.status(500).send({ code: "internal_error" });
    }
  });

  app.get("/documents/:id", async (request, reply) => {
    try {
      const params = request.params as { id: string }; void params.id;
      const data = await opts.adminStore.getDocument(params.id);
      if (!data) return reply.status(404).send({ code: "not_found" });
      return reply.send(data);
    } catch (error) {
      request.log.error({ err: error }, "Failed to get document");
      return reply.status(500).send({ code: "internal_error" });
    }
  });

  app.delete("/documents/:id", async (request, reply) => {
    try {
      const user = (request as unknown as { user: { userId: string; email: string; role: string } }).user;
      const params = request.params as { id: string };
      
      const doc = await opts.adminStore.getDocument(params.id);
      if (!doc) return reply.status(404).send({ code: "not_found" });
      
      if (!opts.documentService) {
        return reply.status(500).send({ code: "internal_error", message: "DocumentService not available" });
      }

      await opts.documentService.adminDeleteDocument(
        { userId: asUserId(user.userId as unknown as import("@avana/domain").UUID), role: user.role as Role },
        asOrganizationId(doc.organizationId as unknown as import("@avana/domain").UUID),
        asDocumentId(params.id as unknown as import("@avana/domain").UUID)
      );

      reply.code(204);
      return;
    } catch (error: unknown) {
      const err = error as { code?: string; message?: string };
      request.log.error({ err: error }, "Failed to delete document");
      return reply.status(500).send({ code: "internal_error", message: err.message || "Unknown error" });
    }
  });

  app.get("/documents/:id/download", async (request, reply) => {
    try {
      const user = (request as unknown as { user: { userId: string; email: string; role: string } }).user;
      const params = request.params as { id: string };
      
      const doc = await opts.adminStore.getDocument(params.id);
      if (!doc) return reply.status(404).send({ code: "not_found" });
      
      if (!opts.documentService) {
        return reply.status(500).send({ code: "internal_error", message: "DocumentService not available" });
      }

      const { stream, sizeBytes, mimeType, originalName } = await opts.documentService.adminDownloadDocument(
        { userId: asUserId(user.userId as unknown as import("@avana/domain").UUID), role: user.role as Role },
        asOrganizationId(doc.organizationId as unknown as import("@avana/domain").UUID),
        asDocumentId(params.id as unknown as import("@avana/domain").UUID)
      );

      const ext = (originalName || "").includes(".") ? `.${(originalName || "").split(".").pop()}` : "";
      let safeAsciiFallback = (originalName || "document")
        .replace(/[^\x20-\x7E]/g, "")
        .replace(/["\\]/g, "")
        .trim();
      const base = safeAsciiFallback.replace(/\.[^/.]+$/, "");
      if (!base || /^[_.\s-]+$/.test(base)) {
        safeAsciiFallback = `document${ext}`;
      }
      const encodedFilename = encodeURIComponent(originalName || "document");

      return reply
        .header("Content-Type", mimeType || "application/octet-stream")
        .header(
          "Content-Disposition",
          `attachment; filename="${safeAsciiFallback}"; filename*=UTF-8''${encodedFilename}`
        )
        .header("Content-Length", sizeBytes)
        .header("Cache-Control", "private, max-age=3600")
        .send(stream);
    } catch (error: unknown) {
      const err = error as { code?: string; message?: string };
      request.log.error({ err: error }, "Failed to download document");
      if (
        err.code === "not_found" ||
        err.message === "Document not found" ||
        err.message === "Document file not found in storage"
      ) {
        return reply.status(404).send({ code: "not_found", message: "Document not found" });
      }
      if (
        err.code === "forbidden" ||
        err.message?.includes("Only platform admins")
      ) {
        return reply.status(403).send({ code: "forbidden", message: err.message || "Forbidden" });
      }
      return reply.status(500).send({ code: "internal_error", message: err.message || "Unknown error" });
    }
  });

  app.get("/system/health", async (request, reply) => {
    try {
      const data = await opts.adminStore.getSystemHealth();
      return reply.send(data);
    } catch (error) {
      request.log.error({ err: error }, "Failed to get system health");
      return reply.status(500).send({ code: "internal_error" });
    }
  });

  app.get("/system/logs", async (request, reply) => {
    try {
      const query = request.query as { page?: string; pageSize?: string; level?: string };
      const page = parseInt(query.page || "1", 10);
      const pageSize = parseInt(query.pageSize || "20", 10);
      const data = await opts.adminStore.listLogs({ page, pageSize, level: query.level });
      return reply.send(data);
    } catch (error) {
      request.log.error({ err: error }, "Failed to list logs");
      return reply.status(500).send({ code: "internal_error" });
    }
  });

  app.get("/system/errors/groups", async (request, reply) => {
    try {
      const query = request.query as {
        page?: string;
        pageSize?: string;
        status?: string;
        severity?: string;
        source?: string;
        feature?: string;
        search?: string;
        from?: string;
        to?: string;
      };

      const rawPage = parseInt(query.page || "1", 10);
      const rawPageSize = parseInt(query.pageSize || "20", 10);
      const page = Math.max(1, isNaN(rawPage) ? 1 : rawPage);
      const pageSize = Math.min(100, Math.max(1, isNaN(rawPageSize) ? 20 : rawPageSize));

      const validStatuses = new Set(["unresolved", "investigating", "resolved", "ignored"]);
      const validSeverities = new Set(["critical", "error", "warning", "info"]);
      const validSources = new Set(["backend", "worker", "external", "frontend"]);

      const status = query.status && validStatuses.has(query.status) ? (query.status as ErrorGroupStatus) : undefined;
      const severity = query.severity && validSeverities.has(query.severity) ? (query.severity as ErrorSeverity) : undefined;
      const source = query.source && validSources.has(query.source) ? (query.source as ErrorSource) : undefined;
      const feature = typeof query.feature === "string" ? query.feature.trim() || undefined : undefined;
      const search = typeof query.search === "string" ? query.search.trim() || undefined : undefined;
      const from = typeof query.from === "string" ? query.from.trim() || undefined : undefined;
      const to = typeof query.to === "string" ? query.to.trim() || undefined : undefined;

      const data = await errorStore.listGroups({
        page,
        pageSize,
        status,
        severity,
        source,
        feature,
        search,
        from,
        to,
      });

      reply.header("Cache-Control", "no-store, no-cache, must-revalidate");
      return reply.send(data);
    } catch (error) {
      request.log.error({ err: error }, "Failed to list error groups");
      return reply.status(500).send({ code: "internal_error" });
    }
  });

  app.get("/system/errors/groups/:id", async (request, reply) => {
    try {
      const params = request.params as { id: string };
      const group = await errorStore.findGroupById(params.id);
      if (!group) {
        return reply.status(404).send({ code: "not_found", message: "Error group not found" });
      }
      return reply.send(group);
    } catch (error) {
      request.log.error({ err: error }, "Failed to get error group");
      return reply.status(500).send({ code: "internal_error" });
    }
  });

  app.get("/system/errors/groups/:id/events", async (request, reply) => {
    try {
      const params = request.params as { id: string };
      const query = request.query as { page?: string; pageSize?: string };
      const rawPage = parseInt(query.page || "1", 10);
      const rawPageSize = parseInt(query.pageSize || "20", 10);
      const page = Math.max(1, isNaN(rawPage) ? 1 : rawPage);
      const pageSize = Math.min(100, Math.max(1, isNaN(rawPageSize) ? 20 : rawPageSize));

      const group = await errorStore.findGroupById(params.id);
      if (!group) {
        return reply.status(404).send({ code: "not_found", message: "Error group not found" });
      }

      const data = await errorStore.listEvents({
        groupId: params.id,
        page,
        pageSize,
      });

      reply.header("Cache-Control", "no-store, no-cache, must-revalidate");
      return reply.send(data);
    } catch (error) {
      request.log.error({ err: error }, "Failed to list error events");
      return reply.status(500).send({ code: "internal_error" });
    }
  });

  app.patch("/system/errors/groups/:id/status", async (request, reply) => {
    try {
      const params = request.params as { id: string };
      const body = request.body as { status?: string };
      const validStatuses = new Set(["unresolved", "investigating", "resolved", "ignored"]);
      if (!body?.status || !validStatuses.has(body.status)) {
        return reply.status(400).send({ code: "bad_request", message: "Invalid error group status" });
      }

      const user = (request as unknown as { user?: { userId: string } }).user;
      const updated = await errorStore.updateGroupStatus(
        params.id,
        body.status as ErrorGroupStatus,
        user?.userId,
      );

      if (!updated) {
        return reply.status(404).send({ code: "not_found", message: "Error group not found" });
      }

      return reply.send(updated);
    } catch (error) {
      request.log.error({ err: error }, "Failed to update error group status");
      return reply.status(500).send({ code: "internal_error" });
    }
  });

  app.post("/system/errors/groups/:id/notes", async (request, reply) => {
    try {
      const params = request.params as { id: string };
      const body = request.body as { note?: string; action?: string };
      if (!body?.note || typeof body.note !== "string" || body.note.trim().length === 0) {
        return reply.status(400).send({ code: "bad_request", message: "Note text is required" });
      }

      const group = await errorStore.findGroupById(params.id);
      if (!group) {
        return reply.status(404).send({ code: "not_found", message: "Error group not found" });
      }

      const user = (request as unknown as { user?: { userId: string } }).user;
      if (!user?.userId) {
        return reply.status(401).send({ code: "unauthorized" });
      }

      const note = await errorStore.addAdminNote({
        groupId: params.id,
        adminUserId: user.userId,
        action: body.action || "comment",
        note: body.note.slice(0, 2000).trim(),
      });

      return reply.status(201).send(note);
    } catch (error) {
      request.log.error({ err: error }, "Failed to add admin note to error group");
      return reply.status(500).send({ code: "internal_error" });
    }
  });

  app.get("/system/errors/groups/:id/notes", async (request, reply) => {
    try {
      const params = request.params as { id: string };
      const group = await errorStore.findGroupById(params.id);
      if (!group) {
        return reply.status(404).send({ code: "not_found", message: "Error group not found" });
      }

      const notes = await errorStore.listAdminNotes(params.id);
      return reply.send({ notes });
    } catch (error) {
      request.log.error({ err: error }, "Failed to list admin notes for error group");
      return reply.status(500).send({ code: "internal_error" });
    }
  });

  app.get("/system/audit", async (request, reply) => {
    try {
      const query = request.query as { page?: string; pageSize?: string; search?: string; action?: string; entityType?: string; adminEmail?: string };
      const rawPage = parseInt(query.page || "1", 10);
      const rawPageSize = parseInt(query.pageSize || "20", 10);
      const page = Math.max(1, isNaN(rawPage) ? 1 : rawPage);
      const pageSize = Math.min(100, Math.max(1, isNaN(rawPageSize) ? 20 : rawPageSize));
      const search = typeof query.search === "string" ? query.search.trim() || undefined : undefined;
      const action = typeof query.action === "string" ? query.action.trim() || undefined : undefined;
      const entityType = typeof query.entityType === "string" ? query.entityType.trim() || undefined : undefined;
      const adminEmail = typeof query.adminEmail === "string" ? query.adminEmail.trim() || undefined : undefined;

      const data = await opts.adminStore.listAuditLogs({
        page,
        pageSize,
        search,
        action,
        entityType,
        adminEmail,
      });
      reply.header("Cache-Control", "no-store, no-cache, must-revalidate");
      return reply.send(data);
    } catch (error) {
      request.log.error({ err: error }, "Failed to get audit logs");
      return reply.status(500).send({ code: "internal_error" });
    }
  });

  app.get("/generation/:id", async (request, reply) => {
    try {
      const params = request.params as { id: string };
      const data = await opts.adminStore.getGenerationJob(params.id);
      if (!data) return reply.status(404).send({ code: "not_found" });
      return reply.send(data);
    } catch (error) {
      request.log.error({ err: error }, "Failed to get generation job");
      return reply.status(500).send({ code: "internal_error" });
    }
  });

  app.get("/content/courses/:id/hierarchy", async (request, reply) => {
    try {
      const params = request.params as { id: string };
      const data = await opts.adminStore.getCourseHierarchy(params.id);
      if (!data) return reply.status(404).send({ code: "not_found" });
      return reply.send(data);
    } catch (error) {
      request.log.error({ err: error }, "Failed to get course hierarchy");
      return reply.status(500).send({ code: "internal_error" });
    }
  });

  // ---------------------------------------------------------------------------
  // Course Sub-Course Groups & Module Reordering Endpoints
  // ---------------------------------------------------------------------------

  const subCourseGroupStore: SubCourseGroupStore =
    opts.subCourseGroupStore ??
    ((opts.adminStore as any)?.db
      ? new DrizzleSubCourseGroupStore((opts.adminStore as any).db)
      : (opts.adminStore as any)?.learningStores?.subCourseGroupStore);

  const moduleStore: ModuleStore =
    opts.moduleStore ??
    ((opts.adminStore as any)?.db
      ? new DrizzleModuleStore((opts.adminStore as any).db)
      : (opts.adminStore as any)?.learningStores?.moduleStore);

  // 1. Create a new sub-course group
  app.post<{
    Params: { id: string };
    Body: { title: string };
  }>("/content/courses/:id/groups", async (request, reply) => {
    try {
      const courseId = parseCourseId(request.params.id);
      const body = request.body || ({} as { title: string });
      if (!body.title || !body.title.trim()) {
        return reply.status(400).send({
          code: "bad_request",
          message: "عنوان گروه الزامی است.",
        });
      }

      const existingGroups = await subCourseGroupStore.listByCourse(courseId);
      const now = new Date().toISOString();
      const newGroup = await subCourseGroupStore.create({
        id: asSubCourseGroupId(randomUUID() as unknown as import("@avana/domain").UUID),
        courseId,
        title: body.title.trim(),
        sortOrder: existingGroups.length,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      });

      return reply.status(201).send({ success: true, group: newGroup });
    } catch (error) {
      if (error instanceof DomainError) {
        return reply.status(error.code === "bad_request" ? 400 : 500).send({
          code: error.code,
          message: error.message,
        });
      }
      request.log.error({ err: error }, "Failed to create sub-course group");
      return reply.status(500).send({ code: "internal_error" });
    }
  });

  // 2. Rename / update a sub-course group
  app.patch<{
    Params: { id: string; groupId: string };
    Body: { title?: string; sortOrder?: number };
  }>("/content/courses/:id/groups/:groupId", async (request, reply) => {
    try {
      const courseId = parseCourseId(request.params.id);
      const groupId = parseSubCourseGroupId(request.params.groupId);
      const body = request.body || {};

      const existingGroup = await subCourseGroupStore.findById(groupId);
      if (!existingGroup || existingGroup.courseId !== courseId) {
        return reply.status(404).send({
          code: "not_found",
          message: "گروه مورد نظر در این دوره یافت نشد.",
        });
      }

      const updated = await subCourseGroupStore.update({
        ...existingGroup,
        title: body.title !== undefined ? body.title.trim() : existingGroup.title,
        sortOrder: body.sortOrder !== undefined ? body.sortOrder : existingGroup.sortOrder,
        updatedAt: new Date().toISOString(),
      });

      return reply.send({ success: true, group: updated });
    } catch (error) {
      if (error instanceof DomainError) {
        return reply.status(error.code === "bad_request" ? 400 : error.code === "not_found" ? 404 : 500).send({
          code: error.code,
          message: error.message,
        });
      }
      request.log.error({ err: error }, "Failed to update sub-course group");
      return reply.status(500).send({ code: "internal_error" });
    }
  });

  // 3. Delete a sub-course group (unlinks modules to null, does not delete modules)
  app.delete<{
    Params: { id: string; groupId: string };
  }>("/content/courses/:id/groups/:groupId", async (request, reply) => {
    try {
      const courseId = parseCourseId(request.params.id);
      const groupId = parseSubCourseGroupId(request.params.groupId);

      const existingGroup = await subCourseGroupStore.findById(groupId);
      if (!existingGroup || existingGroup.courseId !== courseId) {
        return reply.status(404).send({
          code: "not_found",
          message: "گروه مورد نظر در این دوره یافت نشد.",
        });
      }

      await subCourseGroupStore.delete(groupId);
      return reply.send({ success: true });
    } catch (error) {
      if (error instanceof DomainError) {
        return reply.status(error.code === "not_found" ? 404 : 500).send({
          code: error.code,
          message: error.message,
        });
      }
      request.log.error({ err: error }, "Failed to delete sub-course group");
      return reply.status(500).send({ code: "internal_error" });
    }
  });

  // 4. Reorder groups within a course
  app.put<{
    Params: { id: string };
    Body: { groupIds: string[] };
  }>("/content/courses/:id/groups/reorder", async (request, reply) => {
    try {
      const courseId = parseCourseId(request.params.id);
      const body = request.body || ({} as { groupIds: string[] });
      if (!Array.isArray(body.groupIds)) {
        return reply.status(400).send({
          code: "bad_request",
          message: "groupIds باید آرایه‌ای از شناسه‌ها باشد.",
        });
      }

      const existingGroups = await subCourseGroupStore.listByCourse(courseId);
      const groupMap = new Map(existingGroups.map((g) => [g.id, g]));

      const validGroupIds: SubCourseGroupId[] = [];
      for (const rawId of body.groupIds) {
        const gid = parseSubCourseGroupId(rawId);
        if (!groupMap.has(gid)) {
          return reply.status(400).send({
            code: "bad_request",
            message: `گروه ${rawId} متعلق به این دوره نیست.`,
          });
        }
        validGroupIds.push(gid);
      }

      await subCourseGroupStore.reorder(courseId, validGroupIds);
      return reply.send({ success: true });
    } catch (error) {
      if (error instanceof DomainError) {
        return reply.status(error.code === "bad_request" ? 400 : 500).send({
          code: error.code,
          message: error.message,
        });
      }
      request.log.error({ err: error }, "Failed to reorder sub-course groups");
      return reply.status(500).send({ code: "internal_error" });
    }
  });

  // 5. Reorder and assign/move modules within a course (with Course Isolation enforcement)
  app.put<{
    Params: { id: string };
    Body: {
      items: Array<{
        id: string;
        sortOrder: number;
        subCourseGroupId?: string | null;
      }>;
    };
  }>("/content/courses/:id/modules/reorder", async (request, reply) => {
    try {
      const courseId = parseCourseId(request.params.id);
      const body = request.body || ({} as { items: Array<{ id: string; sortOrder: number; subCourseGroupId?: string | null }> });
      if (!Array.isArray(body.items)) {
        return reply.status(400).send({
          code: "bad_request",
          message: "items باید آرایه‌ای از فصل‌ها با ترتیب باشد.",
        });
      }

      // Fetch course modules and course groups for strict ownership validation
      const [existingModules, existingGroups] = await Promise.all([
        moduleStore.listByCourse(courseId),
        subCourseGroupStore.listByCourse(courseId),
      ]);
      const moduleMap = new Map(existingModules.map((m) => [m.id, m]));
      const groupMap = new Map(existingGroups.map((g) => [g.id, g]));

      const validatedItems: Array<{
        id: ModuleId;
        sortOrder: number;
        subCourseGroupId?: SubCourseGroupId | null;
      }> = [];

      for (const item of body.items) {
        const modId = parseModuleId(item.id);
        if (!moduleMap.has(modId)) {
          return reply.status(400).send({
            code: "bad_request",
            message: `فصل با شناسه ${item.id} متعلق به این دوره نیست.`,
          });
        }

        let groupIdVal: SubCourseGroupId | null | undefined = undefined;
        if (item.subCourseGroupId !== undefined) {
          if (item.subCourseGroupId === null || item.subCourseGroupId === "") {
            groupIdVal = null;
          } else {
            const parsedGid = parseSubCourseGroupId(item.subCourseGroupId);
            // Strict Course-Safe Invariant Check: Group MUST belong to this course!
            if (!groupMap.has(parsedGid)) {
              return reply.status(400).send({
                code: "bad_request",
                message: `گروه انتخابی با شناسه ${item.subCourseGroupId} متعلق به این دوره نیست.`,
              });
            }
            groupIdVal = parsedGid;
          }
        }

        validatedItems.push({
          id: modId,
          sortOrder: typeof item.sortOrder === "number" ? item.sortOrder : 0,
          subCourseGroupId: groupIdVal,
        });
      }

      if (typeof moduleStore.reorder === "function") {
        await moduleStore.reorder(courseId, validatedItems);
      } else {
        for (const v of validatedItems) {
          const mod = moduleMap.get(v.id);
          if (mod) {
            mod.sortOrder = v.sortOrder;
            if (v.subCourseGroupId !== undefined) {
              mod.subCourseGroupId = v.subCourseGroupId;
            }
            mod.updatedAt = new Date().toISOString();
            await moduleStore.update(mod);
          }
        }
      }

      return reply.send({ success: true });
    } catch (error) {
      if (error instanceof DomainError) {
        return reply.status(error.code === "bad_request" ? 400 : 500).send({
          code: error.code,
          message: error.message,
        });
      }
      request.log.error({ err: error }, "Failed to reorder modules");
      return reply.status(500).send({ code: "internal_error" });
    }
  });

  app.get("/content/lessons", async (request, reply) => {
    try {
      const query = request.query as { page?: string; pageSize?: string; search?: string };
      const page = parseInt(query.page || "1", 10);
      const pageSize = parseInt(query.pageSize || "20", 10);
      const data = await opts.adminStore.listLessons({ page, pageSize, search: query.search });
      return reply.send(data);
    } catch (error) {
      request.log.error({ err: error }, "Failed to list lessons");
      return reply.status(500).send({ code: "internal_error" });
    }
  });

  app.get<{
    Params: { id: string };
    Querystring: { submissionId?: string; courseId?: string };
  }>("/content/lessons/:id", async (request, reply) => {
    try {
      const lessonId = request.params.id;
      const { submissionId, courseId } = request.query;

      // 1. Live database lookup via adminStore
      if (typeof opts.adminStore.getLesson === "function") {
        const liveLesson = await opts.adminStore.getLesson(lessonId);
        if (liveLesson) {
          return reply.send(liveLesson);
        }
      }

      // 2. Publication snapshot lookup for submitted courses
      if (opts.coursePublicationStore) {
        let pub: import("@avana/domain").CoursePublicationRecord | undefined;
        if (submissionId) {
          pub = await opts.coursePublicationStore.findById(
            asCoursePublicationId(submissionId as any),
          );
        } else if (courseId) {
          pub = await opts.coursePublicationStore.findLatestByCourse(
            asCourseId(courseId as any),
          );
        }

        if (pub && pub.snapshot && Array.isArray(pub.snapshot.chapters)) {
          for (const ch of pub.snapshot.chapters) {
            const lesson = ch.lessons?.find((l) => l.id === lessonId);
            if (lesson) {
              const snapshotLesson: AdminLessonDetailRecord = {
                id: lesson.id,
                title: lesson.title,
                courseName: pub.snapshot.title || pub.title,
                moduleTitle: ch.title,
                moduleId: ch.id,
                publicationStatus: pub.status,
                contentMarkdown: lesson.contentMarkdown,
                createdAt: pub.createdAt
                  ? new Date(pub.createdAt).toISOString()
                  : new Date().toISOString(),
                flashcards:
                  ch.flashcards?.map((fc, idx) => ({
                    id: `pub-fc-${idx}`,
                    front: fc.front,
                    back: fc.back,
                    explanation: fc.explanation,
                    difficulty: fc.difficulty,
                  })) || [],
                quizQuestions:
                  ch.quiz?.questions?.map((qq, idx) => ({
                    id: `pub-qq-${idx}`,
                    question: qq.question,
                    choices: qq.choices,
                    correctAnswer: qq.correctAnswer,
                    explanation: qq.explanation,
                    difficulty: qq.difficulty,
                  })) || [],
              };
              return reply.send(snapshotLesson);
            }
          }
        }
      }

      return reply.status(404).send({
        code: "not_found",
        message: "درس مورد نظر یافت نشد.",
      });
    } catch (error) {
      request.log.error({ err: error }, "Failed to get lesson details");
      return reply.status(500).send({ code: "internal_error" });
    }
  });

  // =========================================================================
  // PDF Generation Endpoints (Lessons & Review Summaries)
  // =========================================================================

  app.get<{
    Params: { id: string };
    Querystring: { submissionId?: string; courseId?: string };
  }>("/content/lessons/:id/pdf", async (request, reply) => {
    try {
      const lessonId = request.params.id;
      const { submissionId, courseId } = request.query;
      const user = (request as unknown as { user: { userId: string; role: Role; globalRole?: Role | null } }).user;

      let lessonDetail: AdminLessonDetailRecord | null = null;
      let snapshotPub: import("@avana/domain").CoursePublicationRecord | undefined;

      // 1. Live database lookup via adminStore
      if (typeof opts.adminStore.getLesson === "function") {
        lessonDetail = await opts.adminStore.getLesson(lessonId);
      }

      // 2. Publication snapshot lookup for submitted courses
      if (!lessonDetail && opts.coursePublicationStore) {
        if (submissionId) {
          snapshotPub = await opts.coursePublicationStore.findById(
            asCoursePublicationId(submissionId as any),
          );
        } else if (courseId) {
          snapshotPub = await opts.coursePublicationStore.findLatestByCourse(
            asCourseId(courseId as any),
          );
        }

        if (snapshotPub && snapshotPub.snapshot && Array.isArray(snapshotPub.snapshot.chapters)) {
          for (const ch of snapshotPub.snapshot.chapters) {
            const found = ch.lessons?.find((l) => l.id === lessonId);
            if (found) {
              lessonDetail = {
                id: found.id,
                title: found.title,
                courseName: snapshotPub.snapshot.title || snapshotPub.title,
                moduleTitle: ch.title,
                moduleId: ch.id,
                publicationStatus: snapshotPub.status,
                contentMarkdown: found.contentMarkdown,
                createdAt: snapshotPub.createdAt
                  ? new Date(snapshotPub.createdAt).toISOString()
                  : new Date().toISOString(),
              };
              break;
            }
          }
        }
      }

      if (!lessonDetail) {
        return reply.status(404).send({
          code: "not_found",
          message: "درس مورد نظر یافت نشد.",
        });
      }

      if (!lessonDetail.contentMarkdown || !lessonDetail.contentMarkdown.trim()) {
        return reply.status(400).send({
          code: "empty_content",
          message: "محتوای درسنامه خالی است و امکان تولید PDF وجود ندارد.",
        });
      }

      // 3. Organization / tenant boundary check
      const isPlatformAdmin =
        user.globalRole === Roles.platform_admin || user.role === Roles.platform_admin;
      if (!isPlatformAdmin && opts.organizationStore) {
        let targetOrgId: string | undefined;

        if (snapshotPub?.organizationId) {
          targetOrgId = snapshotPub.organizationId;
        } else if (lessonDetail.moduleId && opts.moduleStore && opts.courseStore) {
          const mod = await opts.moduleStore.findById(parseModuleId(lessonDetail.moduleId));
          if (mod) {
            const course = await opts.courseStore.findById(mod.courseId);
            if (course) {
              targetOrgId = course.organizationId;
            }
          }
        }

        if (!targetOrgId) {
          return reply.status(403).send({
            code: "forbidden",
            message: "دسترسی به این محتوا برای سازمان شما مجاز نیست.",
          });
        }

        const userOrgs = await opts.organizationStore.listByUserId(asUserId(user.userId as any));
        const userOrgIds = new Set(userOrgs.map((o) => o.id));
        if (!userOrgIds.has(targetOrgId as any)) {
          return reply.status(403).send({
            code: "forbidden",
            message: "دسترسی به این محتوا برای سازمان شما مجاز نیست.",
          });
        }
      }

      // 4. Generate PDF
      const pdfBuffer = await pdfGenerationService.generateLessonPdf({
        title: lessonDetail.title || "درسنامه بدون عنوان",
        courseName: lessonDetail.courseName,
        moduleTitle: lessonDetail.moduleTitle,
        contentMarkdown: lessonDetail.contentMarkdown,
        reference: lessonDetail.reference ?? undefined,
        generationDate: new Date().toLocaleDateString("fa-IR"),
      });

      const safeAsciiFallback = `lesson-${lessonId.replace(/[^\w-]/g, "_")}.pdf`;
      const finalFilename = buildPdfFilename("lesson", lessonDetail.title, lessonId);
      const encodedFilename = encodeURIComponent(finalFilename);

      return reply
        .header("Content-Type", "application/pdf")
        .header(
          "Content-Disposition",
          `attachment; filename="${safeAsciiFallback}"; filename*=UTF-8''${encodedFilename}`
        )
        .header("Content-Length", pdfBuffer.length)
        .header("Cache-Control", "private, no-cache, no-store, must-revalidate")
        .header("Pragma", "no-cache")
        .send(pdfBuffer);
    } catch (error) {
      request.log.error({ err: error }, "Failed to generate lesson PDF");
      return reply.status(500).send({
        code: "pdf_generation_failed",
        message: "خطا در تولید فایل PDF درسنامه رخ داده است.",
      });
    }
  });

  app.get<{
    Params: { id: string };
    Querystring: { submissionId?: string; courseId?: string };
  }>("/content/modules/:id/pdf", async (request, reply) => {
    try {
      const moduleId = request.params.id;
      const { submissionId, courseId } = request.query;
      const user = (request as unknown as { user: { userId: string; role: Role; globalRole?: Role | null } }).user;

      const activeModuleStore: ModuleStore =
        opts.moduleStore ??
        ((opts.adminStore as any)?.db
          ? new DrizzleModuleStore((opts.adminStore as any).db)
          : (opts.adminStore as any)?.learningStores?.moduleStore);

      const activeLessonStore: import("../learning/learning-store.js").LessonStore | undefined =
        opts.lessonStore ??
        ((opts.adminStore as any)?.db
          ? new DrizzleLessonStore((opts.adminStore as any).db)
          : (opts.adminStore as any)?.learningStores?.lessonStore);

      let chapterData: {
        id: string;
        title: string;
        courseName: string;
        organizationId?: string;
        chapterReference?: string | null;
        courseReference?: string | null;
        sessions: Array<{
          id: string;
          title: string;
          sortOrder: number;
          contentMarkdown: string;
          reference?: string | null;
          estimatedMinutes?: number | null;
        }>;
      } | null = null;

      // 1. Live database lookup
      if (activeModuleStore) {
        try {
          const mod = await activeModuleStore.findById(parseModuleId(moduleId));
          if (mod) {
            let courseName = "دوره آموزشی";
            let organizationId: string | undefined;
            let courseReference: string | null = null;

            if (opts.courseStore) {
              const course = await opts.courseStore.findById(mod.courseId);
              if (course) {
                courseName = (course as any).title || course.name || courseName;
                organizationId = course.organizationId;
                courseReference = (course as any).reference ?? null;
              }
            } else if (typeof (opts.adminStore as any)?.getCourse === "function") {
              const course = await (opts.adminStore as any).getCourse(mod.courseId);
              if (course) {
                courseName = (course as any).title || (course as any).name || courseName;
                organizationId = (course as any).organizationId;
                courseReference = (course as any).reference ?? null;
              }
            }

            let sessions: Array<{
              id: string;
              title: string;
              sortOrder: number;
              contentMarkdown: string;
              reference?: string | null;
              estimatedMinutes?: number | null;
            }> = [];

            if (activeLessonStore) {
              const rawLessons = await activeLessonStore.listByModule(mod.id);
              sessions = rawLessons.map((l) => ({
                id: l.id,
                title: l.title,
                sortOrder: l.sortOrder ?? 0,
                contentMarkdown: l.contentMarkdown || "",
                reference: (l as any).reference ?? null,
                estimatedMinutes: (l as any).estimatedMinutes ?? null,
              }));
            }

            chapterData = {
              id: mod.id,
              title: mod.title,
              courseName,
              organizationId,
              chapterReference: (mod as any).reference ?? null,
              courseReference,
              sessions,
            };
          }
        } catch {
          // parseModuleId may throw if not valid UUID, continue to snapshot lookup
        }
      }

      // 2. Publication snapshot lookup (if not found in live DB)
      if (!chapterData && opts.coursePublicationStore) {
        let snapshotPub: import("@avana/domain").CoursePublicationRecord | undefined;
        if (submissionId) {
          snapshotPub = await opts.coursePublicationStore.findById(
            asCoursePublicationId(submissionId as any),
          );
        } else if (courseId) {
          snapshotPub = await opts.coursePublicationStore.findLatestByCourse(
            asCourseId(courseId as any),
          );
        }

        if (snapshotPub && snapshotPub.snapshot && Array.isArray(snapshotPub.snapshot.chapters)) {
          const foundChapter = snapshotPub.snapshot.chapters.find((ch) => ch.id === moduleId);
          if (foundChapter) {
            const rawLessons = foundChapter.lessons || [];
            chapterData = {
              id: foundChapter.id,
              title: foundChapter.title,
              courseName: snapshotPub.snapshot.title || snapshotPub.title,
              organizationId: snapshotPub.organizationId ?? undefined,
              chapterReference: (foundChapter as any).reference ?? null,
              courseReference: (snapshotPub.snapshot as any).reference ?? null,
              sessions: rawLessons.map((l, idx) => ({
                id: l.id,
                title: l.title,
                sortOrder: (l as any).sortOrder ?? idx,
                contentMarkdown: l.contentMarkdown || "",
                reference: (l as any).reference ?? null,
                estimatedMinutes: (l as any).estimatedMinutes ?? null,
              })),
            };
          }
        }
      }

      if (!chapterData) {
        return reply.status(404).send({
          code: "not_found",
          message: "فصل مورد نظر یافت نشد.",
        });
      }

      // 3. Organization / tenant boundary check
      const isPlatformAdmin =
        user.globalRole === Roles.platform_admin || user.role === Roles.platform_admin;
      if (!isPlatformAdmin && opts.organizationStore) {
        if (!chapterData.organizationId) {
          return reply.status(403).send({
            code: "forbidden",
            message: "دسترسی به این محتوا برای سازمان شما مجاز نیست.",
          });
        }

        const userOrgs = await opts.organizationStore.listByUserId(asUserId(user.userId as any));
        const userOrgIds = new Set(userOrgs.map((o) => o.id));
        if (!userOrgIds.has(chapterData.organizationId as any)) {
          return reply.status(403).send({
            code: "forbidden",
            message: "دسترسی به این محتوا برای سازمان شما مجاز نیست.",
          });
        }
      }

      // 4. Validate that chapter has sessions with content
      const sessionsWithContent = chapterData.sessions.filter(
        (s) => s.contentMarkdown && s.contentMarkdown.trim().length > 0,
      );

      if (sessionsWithContent.length === 0) {
        return reply.status(400).send({
          code: "empty_content",
          message: "این فصل فاقد درسنامه با محتوای قابل‌نمایش است.",
        });
      }

      // Sort sessions by sortOrder ascending
      sessionsWithContent.sort((a, b) => a.sortOrder - b.sortOrder);

      // 5. Generate Chapter PDF
      const pdfBuffer = await pdfGenerationService.generateChapterPdf({
        chapterId: chapterData.id,
        chapterTitle: chapterData.title || "فصل بدون عنوان",
        courseName: chapterData.courseName,
        chapterReference: chapterData.chapterReference ?? undefined,
        courseReference: chapterData.courseReference ?? undefined,
        sessions: sessionsWithContent,
        generationDate: new Date().toLocaleDateString("fa-IR"),
      });

      const safeAsciiFallback = `chapter-${moduleId.replace(/[^\w-]/g, "_")}.pdf`;
      const finalFilename = buildPdfFilename("chapter", chapterData.title, moduleId);
      const encodedFilename = encodeURIComponent(finalFilename);

      return reply
        .header("Content-Type", "application/pdf")
        .header(
          "Content-Disposition",
          `attachment; filename="${safeAsciiFallback}"; filename*=UTF-8''${encodedFilename}`
        )
        .header("Content-Length", pdfBuffer.length)
        .header("Cache-Control", "private, no-cache, no-store, must-revalidate")
        .header("Pragma", "no-cache")
        .send(pdfBuffer);
    } catch (error) {
      request.log.error({ err: error }, "Failed to generate chapter PDF");
      return reply.status(500).send({
        code: "pdf_generation_failed",
        message: "خطا در تولید فایل PDF فصل رخ داده است.",
      });
    }
  });

  app.get<{
    Params: { id: string };
    Querystring: { courseId?: string; documentId?: string };
  }>("/content/review-summaries/:id/pdf", async (request, reply) => {
    try {
      const summaryId = request.params.id;
      const user = (request as unknown as { user: { userId: string; role: Role; globalRole?: Role | null } }).user;
      const genStore =
        opts.generatedContentStore ?? (opts.adminStore as any)?.generationStores?.generatedContentStore;

      let summaryRecord: import("../generation/generation-store.js").GeneratedContentRecord | undefined;
      if (genStore) {
        if (typeof genStore.findById === "function") {
          summaryRecord = await genStore.findById(summaryId as any);
        }
        if (!summaryRecord && opts.systemOrganizationId && typeof genStore.findByIdForOrganization === "function") {
          summaryRecord = await genStore.findByIdForOrganization(
            summaryId as any,
            opts.systemOrganizationId as any,
          );
        }
        // Fallback: summaryId might be documentId
        if (!summaryRecord && typeof genStore.listByDocument === "function") {
          const docDrafts = await genStore.listByDocument(
            summaryId as any,
            (opts.systemOrganizationId ?? "") as any,
          );
          summaryRecord = docDrafts.find(
            (d: import("../generation/generation-store.js").GeneratedContentRecord) =>
              d.type === "review_summary" && !d.deletedAt && d.status !== "rejected",
          );
        }
        // Fallback: summaryId might be courseId
        if (!summaryRecord && typeof genStore.listByCourse === "function") {
          const courseDrafts = await genStore.listByCourse(
            summaryId as any,
            (opts.systemOrganizationId ?? "") as any,
          );
          summaryRecord = courseDrafts.find(
            (d: import("../generation/generation-store.js").GeneratedContentRecord) =>
              d.type === "review_summary" && !d.deletedAt && d.status !== "rejected",
          );
        }
      }

      if (
        !summaryRecord ||
        summaryRecord.type !== "review_summary" ||
        Boolean(summaryRecord.deletedAt) ||
        summaryRecord.status === "rejected"
      ) {
        return reply.status(404).send({
          code: "not_found",
          message: "خلاصه مرور مورد نظر یافت نشد.",
        });
      }

      // Organization / tenant boundary check
      const isPlatformAdmin =
        user.globalRole === Roles.platform_admin || user.role === Roles.platform_admin;
      if (!isPlatformAdmin && opts.organizationStore) {
        if (!summaryRecord.organizationId) {
          return reply.status(403).send({
            code: "forbidden",
            message: "دسترسی به این محتوا برای سازمان شما مجاز نیست.",
          });
        }
        const userOrgs = await opts.organizationStore.listByUserId(asUserId(user.userId as any));
        const userOrgIds = new Set(userOrgs.map((o) => o.id));
        if (!userOrgIds.has(summaryRecord.organizationId)) {
          return reply.status(403).send({
            code: "forbidden",
            message: "دسترسی به این محتوا برای سازمان شما مجاز نیست.",
          });
        }
      }

      const payload = summaryRecord.payload as any;
      if (!payload || typeof payload !== "object") {
        return reply.status(400).send({
          code: "empty_content",
          message: "محتوای خلاصه مرور خالی یا نامعتبر است.",
        });
      }

      const hasOverview = Boolean(payload.overview && typeof payload.overview === "string" && payload.overview.trim());
      const hasSections = Array.isArray(payload.sections) && payload.sections.length > 0;
      const hasTakeaways = Array.isArray(payload.finalTakeaways) && payload.finalTakeaways.length > 0;

      if (!hasOverview && !hasSections && !hasTakeaways) {
        return reply.status(400).send({
          code: "empty_content",
          message: "محتوای خلاصه مرور خالی یا ناقص است.",
        });
      }

      let courseName: string | undefined;
      let moduleTitle: string | undefined;
      if (summaryRecord.courseId && opts.courseStore) {
        const c = await opts.courseStore.findById(summaryRecord.courseId);
        if (c) courseName = c.name;
      }

      const pdfData: ReviewSummaryPdfData = {
        title: payload.title || "خلاصه مرور جامع",
        courseName,
        moduleTitle,
        estimatedReadingMinutes: payload.estimatedReadingMinutes,
        overview: payload.overview,
        sections: payload.sections,
        finalTakeaways: payload.finalTakeaways,
        generationDate: new Date().toLocaleDateString("fa-IR"),
      };

      const pdfBuffer = await pdfGenerationService.generateReviewSummaryPdf(pdfData);
      const safeAsciiFallback = `review-summary-${summaryRecord.id.replace(/[^\w-]/g, "_")}.pdf`;
      const finalFilename = buildPdfFilename("review_summary", pdfData.title, summaryRecord.id);
      const encodedFilename = encodeURIComponent(finalFilename);

      return reply
        .header("Content-Type", "application/pdf")
        .header(
          "Content-Disposition",
          `attachment; filename="${safeAsciiFallback}"; filename*=UTF-8''${encodedFilename}`
        )
        .header("Content-Length", pdfBuffer.length)
        .header("Cache-Control", "private, no-cache, no-store, must-revalidate")
        .header("Pragma", "no-cache")
        .send(pdfBuffer);
    } catch (error) {
      request.log.error({ err: error }, "Failed to generate review summary PDF");
      return reply.status(500).send({
        code: "pdf_generation_failed",
        message: "خطا در تولید فایل PDF خلاصه مرور رخ داده است.",
      });
    }
  });

  app.patch<{
    Params: { id: string };
    Body: { reference?: string | null; title?: string; contentMarkdown?: string };
  }>("/content/lessons/:id", async (request, reply) => {
    try {
      const lessonId = request.params.id;
      const { reference, title, contentMarkdown } = request.body || {};
      const normalizedReference =
        reference !== undefined
          ? (typeof reference === "string" && reference.trim().length > 0 ? reference.trim() : null)
          : undefined;

      let existing = null;
      if (typeof opts.adminStore.getLesson === "function") {
        existing = await opts.adminStore.getLesson(lessonId);
      }
      if (!existing && typeof (opts.adminStore as any).learningStores?.lessonStore?.findById === "function") {
        existing = await (opts.adminStore as any).learningStores.lessonStore.findById(lessonId);
      }
      if (!existing && (opts.adminStore as any).lessonStore) {
        existing = await (opts.adminStore as any).lessonStore.findById(asLessonId(lessonId as any));
      }

      if (!existing) {
        return reply.status(404).send({
          code: "not_found",
          message: "درسنامه مورد نظر یافت نشد.",
        });
      }

      const user = (request as unknown as { user?: { userId: string; role: Role; globalRole?: Role | null } })?.user;
      const actor = user
        ? {
            userId: asUserId(user.userId as unknown as import("@avana/domain").UUID),
            role: user.role,
            globalRole: (user.globalRole as Role) ?? null,
          }
        : {
            userId: asUserId("00000000-0000-0000-0000-000000000000" as any),
            role: "platform_admin" as Role,
            globalRole: "platform_admin" as Role,
          };

      // Check whether this lesson belongs to an already published course
      let course: import("../courses/course-store.js").CourseRecord | undefined;
      const moduleId = existing.moduleId;
      if (moduleId) {
        let moduleRecord: any;
        if (typeof (opts.adminStore as any).getModule === "function") {
          moduleRecord = await (opts.adminStore as any).getModule(moduleId);
        } else if ((opts.adminStore as any).moduleStore) {
          moduleRecord = await (opts.adminStore as any).moduleStore.findById(asModuleId(moduleId as any));
        }
        if (moduleRecord?.courseId && opts.courseStore) {
          course = await opts.courseStore.findById(asCourseId(moduleRecord.courseId as any));
        }
      }

      // If the course is published and courseDraftService is active, stage the modification into a draft session
      if (course && course.status === "published" && courseDraftService) {
        const session = await courseDraftService.getOrCreateActiveSession(actor, course.id, {
          source: "manual",
          title: `ویرایش جلسه ${title || existing.title}`,
        });

        const change = await courseDraftService.recordChange(actor, session.id, {
          entityType: "lesson",
          entityId: lessonId,
          action: "update",
          parentId: existing.moduleId,
          payload: {
            before: {
              title: existing.title,
              contentMarkdown: existing.contentMarkdown,
              reference: existing.reference ?? null,
            },
            after: {
              ...(title !== undefined ? { title: title.trim() } : {}),
              ...(contentMarkdown !== undefined ? { contentMarkdown } : {}),
              ...(normalizedReference !== undefined ? { reference: normalizedReference } : {}),
            },
          },
        });

        return reply.send({
          id: lessonId,
          title: title !== undefined ? title.trim() : existing.title,
          contentMarkdown: contentMarkdown !== undefined ? contentMarkdown : existing.contentMarkdown,
          reference: normalizedReference !== undefined ? normalizedReference : (existing.reference ?? null),
          moduleId: existing.moduleId,
          stagedInDraft: true,
          draftSessionId: session.id,
          draftChangeId: change?.id,
          success: true,
        });
      }

      // Otherwise, perform direct update for draft / unpublished courses
      if (typeof opts.adminStore.updateLesson === "function") {
        await opts.adminStore.updateLesson(lessonId, {
          reference: normalizedReference,
          title,
          contentMarkdown,
        });
      } else if (typeof (opts.adminStore as any).learningStores?.lessonStore?.findById === "function") {
        const store = (opts.adminStore as any).learningStores.lessonStore;
        const dbLesson = await store.findById(lessonId);
        if (!dbLesson) {
          return reply.status(404).send({
            code: "not_found",
            message: "درسنامه مورد نظر یافت نشد.",
          });
        }
        await store.update({
          ...dbLesson,
          ...(reference !== undefined ? { reference: reference && reference.trim() ? reference.trim() : null } : {}),
          ...(title !== undefined ? { title: title.trim() } : {}),
          ...(contentMarkdown !== undefined ? { contentMarkdown } : {}),
          updatedAt: new Date().toISOString(),
        });
      } else if (typeof opts.adminStore.updateLessonContent === "function" && contentMarkdown !== undefined) {
        await opts.adminStore.updateLessonContent(lessonId, contentMarkdown);
      }

      if (typeof opts.adminStore.getLesson === "function") {
        const fresh = await opts.adminStore.getLesson(lessonId);
        if (fresh) {
          return reply.send(fresh);
        }
      }

      return reply.send({ id: lessonId, reference: normalizedReference ?? null, title, contentMarkdown, success: true });
    } catch (error) {
      request.log.error({ err: error }, "Failed to update lesson");
      return reply.status(500).send({ code: "internal_error", message: "Failed to update lesson" });
    }
  });

  app.get("/content/flashcards", async (request, reply) => {
    try {
      const query = request.query as { page?: string; pageSize?: string; search?: string };
      const page = parseInt(query.page || "1", 10);
      const pageSize = parseInt(query.pageSize || "20", 10);
      const data = await opts.adminStore.listFlashcards({ page, pageSize, search: query.search });
      return reply.send(data);
    } catch (error) {
      request.log.error({ err: error }, "Failed to list flashcards");
      return reply.status(500).send({ code: "internal_error" });
    }
  });

  app.get("/content/exams", async (request, reply) => {
    try {
      const query = request.query as { page?: string; pageSize?: string; search?: string };
      const page = parseInt(query.page || "1", 10);
      const pageSize = parseInt(query.pageSize || "20", 10);
      const data = await opts.adminStore.listExams({ page, pageSize, search: query.search });
      return reply.send(data);
    } catch (error) {
      request.log.error({ err: error }, "Failed to list exams");
      return reply.status(500).send({ code: "internal_error" });
    }
  });

  // ---------------------------------------------------------------------------
  // Deterministic Content Repair Endpoints
  // ---------------------------------------------------------------------------

  app.post("/content-repair/preview", async (request, reply) => {
    try {
      const user = (request as any).user;
      const isSupport = user?.globalRole === Roles.support_agent || user?.role === Roles.support_agent;
      const body = (request.body || {}) as {
        content?: string;
        lessonId?: string;
        generatedContentId?: string;
        organizationId?: string;
        reportId?: string;
        appliedRuleIds?: any[];
        appliedBlockIndices?: number[];
      };

      if (isSupport) {
        if (!body.reportId) {
          throw new DomainError("bad_request", "ارسال شناسه گزارش (reportId) برای پشتیبان الزامی است.");
        }
        const report = await contentReportStore.findById(body.reportId);
        if (!report) {
          throw new DomainError("not_found", "گزارش مورد نظر یافت نشد.");
        }
        if (body.lessonId && body.lessonId !== report.lessonId) {
          throw new DomainError("forbidden", "شناسه درس ارسالی با درسنامه این گزارش تطابق ندارد.");
        }
        if (report.status === "resolved" || report.status === "dismissed") {
          throw new DomainError("bad_request", "این گزارش قبلاً تعیین تکلیف شده است.");
        }
        body.lessonId = report.lessonId;
        delete body.content;
        delete body.generatedContentId;
      }

      const result = await contentRepairService.preview({
        ...body,
        organizationId: (body.organizationId || user?.organizationId) as OrganizationId,
      });
      return reply.send(result);
    } catch (error: any) {
      if (error instanceof DomainError || error?.name === "DomainError") {
        const statusMap: Record<string, number> = {
          bad_request: 400,
          unauthorized: 401,
          forbidden: 403,
          not_found: 404,
          conflict: 409,
          unprocessable: 422,
        };
        const status = statusMap[error.code] || 500;
        return writeErrorEnvelope(reply, request, error.code, error.message, status, error.details);
      }
      request.log.error({ err: error }, "Failed to preview content repair");
      return writeErrorEnvelope(reply, request, "internal_error", "خطا در پیش‌نمایش اصلاح محتوا", 500);
    }
  });

  const activeRepairLocks = new Set<string>();

  app.post("/content-repair/apply", async (request, reply) => {
    let lockKey: string | null = null;
    try {
      const user = (request as any).user;
      const isSupport = user?.globalRole === Roles.support_agent || user?.role === Roles.support_agent;
      const body = (request.body || {}) as {
        content?: string;
        lessonId?: string;
        generatedContentId?: string;
        organizationId?: string;
        reportId?: string;
        originalHash: string;
        appliedRuleIds?: any[];
        appliedBlockIndices?: number[];
      };

      if (!body.originalHash) {
        return writeErrorEnvelope(
          reply,
          request,
          "bad_request",
          "شناسه اعتبارسنجی (originalHash) برای بررسی همروندی الزامی است.",
          400,
        );
      }

      lockKey = body.reportId
        ? `report:${body.reportId}`
        : body.lessonId
          ? `lesson:${body.lessonId}`
          : body.generatedContentId
            ? `gen:${body.generatedContentId}`
            : null;

      if (lockKey && activeRepairLocks.has(lockKey)) {
        return writeErrorEnvelope(
          reply,
          request,
          "conflict",
          "یک عملیات اصلاح محتوا برای این مورد هم‌اکنون در حال پردازش است. لطفاً چند لحظه بعد تلاش کنید.",
          409,
        );
      }
      if (lockKey) {
        activeRepairLocks.add(lockKey);
      }

      let boundReport: any = null;
      let acquiredClaimStatus: string | null = null;
      if (isSupport || body.reportId) {
        if (!body.reportId) {
          throw new DomainError("bad_request", "ارسال شناسه گزارش (reportId) برای پشتیبان الزامی است.");
        }
        boundReport = await contentReportStore.findById(body.reportId);
        if (!boundReport) {
          throw new DomainError("not_found", "گزارش مورد نظر یافت نشد.");
        }
        if (body.lessonId && body.lessonId !== boundReport.lessonId) {
          throw new DomainError("forbidden", "شناسه درس ارسالی با درسنامه این گزارش تطابق ندارد.");
        }
        if (boundReport.status === "resolved" || boundReport.status === "dismissed") {
          throw new DomainError("bad_request", "این گزارش قبلاً تعیین تکلیف شده است.");
        }

        // Multi-process concurrency lock via atomic DB Compare-And-Swap (CAS):
        // If two requests arrive concurrently across separate API processes, only one will successfully update the row.
        if (boundReport.status === "pending") {
          const claimResult = await contentReportStore.updateStatus(
            body.reportId,
            "in_review",
            "pending",
          );
          if (!claimResult) {
            return writeErrorEnvelope(
              reply,
              request,
              "conflict",
              "این گزارش هم‌اکنون توسط پردازه یا کاربر دیگری در حال تعیین تکلیف است.",
              409,
            );
          }
          acquiredClaimStatus = "pending";
        }

        body.lessonId = boundReport.lessonId;
        delete body.content;
        delete body.generatedContentId;
      }

      let result: any;
      try {
        result = await contentRepairService.apply({
          ...body,
          organizationId: (body.organizationId || user?.organizationId) as OrganizationId,
          actor: {
            userId: user?.userId || "00000000-0000-0000-0000-000000000001",
            role: user?.role || user?.globalRole || "platform_admin",
          },
        });
      } catch (applyErr) {
        // Rollback claimed status if repair failed (e.g. 409 conflict on lesson content)
        if (acquiredClaimStatus && body.reportId) {
          try {
            await contentReportStore.updateStatus(body.reportId, acquiredClaimStatus, "in_review");
          } catch {
            // Ignore rollback failure
          }
        }
        throw applyErr;
      }

      // If content was successfully repaired and stored, and this repair was tied to a report:
      // transition report to resolved, emit audit log, and notify user
      let finalReportStatus: string | undefined = undefined;
      let reportUpdateFailed = false;

      if (result.success && boundReport && body.reportId) {
        const oldStatus = boundReport.status;
        try {
          const expectedPrev = acquiredClaimStatus ? "in_review" : boundReport.status;
          const updatedRecord = await contentReportStore.updateStatus(body.reportId, "resolved", expectedPrev);
          if (updatedRecord) {
            finalReportStatus = "resolved";
          } else {
            reportUpdateFailed = true;
          }
        } catch (reportErr) {
          reportUpdateFailed = true;
          request.log.error(reportErr, "Failed to update report status to resolved after content repair");
        }

        if (finalReportStatus === "resolved") {
          if (opts.notificationService && boundReport.userId) {
            try {
              await opts.notificationService.notifyContentReportStatus(
                boundReport.userId as UserId,
                {
                  reportId: body.reportId,
                  lessonId: boundReport.lessonId,
                  courseId: boundReport.courseId,
                  lessonTitle: boundReport.lessonTitle,
                  oldStatus,
                  newStatus: "resolved",
                },
              );
            } catch (notifErr) {
              request.log.error(notifErr, "Failed to send notification for resolved report");
            }
          }

          if (opts.auditService) {
            const reqUser = (request as unknown as { user?: { userId: string } }).user;
            const actorId = reqUser?.userId ? asUserId(reqUser.userId as any) : (boundReport.userId as UserId);
            try {
              await opts.auditService.emit([
                auditContentReportStatusChanged(
                  actorId,
                  body.reportId,
                  oldStatus,
                  "resolved",
                  boundReport.lessonId,
                  boundReport.courseId,
                ),
              ]);
            } catch (auditErr) {
              request.log.error(auditErr, "Failed to emit audit event for content report status change");
            }
          }
        }
      }

      return reply.send({
        ...result,
        reportStatus: finalReportStatus,
        reportUpdateFailed: boundReport ? reportUpdateFailed : undefined,
      });
    } catch (error: any) {
      if (error instanceof DomainError || error?.name === "DomainError") {
        const statusMap: Record<string, number> = {
          bad_request: 400,
          unauthorized: 401,
          forbidden: 403,
          not_found: 404,
          conflict: 409,
          unprocessable: 422,
        };
        const status = statusMap[error.code] || 500;
        return writeErrorEnvelope(reply, request, error.code, error.message, status, error.details);
      }
      request.log.error({ err: error }, "Failed to apply content repair");
      return writeErrorEnvelope(reply, request, "internal_error", "خطا در اعمال اصلاح محتوا", 500);
    } finally {
      if (lockKey) {
        activeRepairLocks.delete(lockKey);
      }
    }
  });

  app.get("/content-repair/audit", async (request, reply) => {
    try {
      const query = (request.query || {}) as {
        batchSize?: string;
        maxLessons?: string;
        search?: string;
      };
      const result = await contentRepairAuditService.runAudit({
        batchSize: query.batchSize ? parseInt(query.batchSize, 10) : undefined,
        maxLessons: query.maxLessons ? parseInt(query.maxLessons, 10) : undefined,
        search: query.search,
      });
      return reply.send(result);
    } catch (error: any) {
      if (error instanceof DomainError || error?.name === "DomainError") {
        const statusMap: Record<string, number> = {
          bad_request: 400,
          unauthorized: 401,
          forbidden: 403,
          not_found: 404,
          conflict: 409,
          unprocessable: 422,
        };
        const status = statusMap[error.code] || 500;
        return reply.status(status).send({
          code: error.code,
          message: error.message,
        });
      }
      request.log.error({ err: error }, "Failed to run content repair audit");
      return reply.status(500).send({ code: "internal_error", message: "Failed to run content repair audit" });
    }
  });

  // ---------------------------------------------------------------------------
  // Content Export & Import Endpoints
  // ---------------------------------------------------------------------------

  app.post("/content/export", async (request, reply) => {
    try {
      if (!opts.contentExportService) {
        return reply.status(503).send({
          code: "export_service_unavailable",
          message: "Content export service is not configured",
        });
      }

      const body = (request.body || {}) as {
        courseId?: string;
        moduleIds?: string[];
        lessonIds?: string[];
        scope?: ExportScope;
        organizationId?: string;
      };
      const query = (request.query || {}) as { organizationId?: string; courseId?: string };
      let targetOrgId = body.organizationId || query.organizationId;
      const targetCourseId = body.courseId || query.courseId;

      let foundCourse: Awaited<ReturnType<NonNullable<typeof opts.courseStore>["findById"]>> | null = null;
      if (targetCourseId) {
        if (opts.courseStore) {
          foundCourse = await opts.courseStore.findById(targetCourseId as CourseId);
        }
        if (!foundCourse) {
          return reply.status(404).send({
            code: "not_found",
            message: "دوره مورد نظر جهت خروجی یافت نشد.",
          });
        }
        if (!targetOrgId && foundCourse.organizationId) {
          targetOrgId = foundCourse.organizationId;
        }
      }

      if (!targetOrgId) {
        targetOrgId =
          opts.systemOrganizationId || "00000000-0000-0000-0000-000000000001";
      }

      // Phase 3: Context-Aware authorization using Actor, ResourceContext & Policy
      const user = (request as unknown as { user?: { userId: string; email: string; role: string; globalRole?: string | null } }).user;
      const memberships =
        user?.userId && opts.organizationStore
          ? await opts.organizationStore.listMembershipsByUserId(user.userId as UserId)
          : [];

      const actor = buildActor({
        userId: (user?.userId || "00000000-0000-0000-0000-000000000000") as UserId,
        globalRole: (user?.globalRole as Role) ?? null,
        role: user?.role as Role,
        memberships,
      });

      const resourceContext: ResourceContext = {
        organizationId: targetOrgId as OrganizationId,
        resourceType: "content_export",
        isSystemResource: targetOrgId === opts.systemOrganizationId,
        courseId: targetCourseId as CourseId,
      };

      if (!defaultPolicy.can(actor, "content:export", resourceContext)) {
        return reply.status(403).send({
          code: "forbidden",
          message: "دسترسی به محتوای این سازمان برای حساب کاربری شما مجاز نیست.",
        });
      }

      const zipBuffer = await opts.contentExportService.exportContent(targetOrgId, {
        courseId: targetCourseId,
        moduleIds: body.moduleIds,
        lessonIds: body.lessonIds,
        scope: body.scope,
      });

      // Filename construction according to RFC 5987 / RFC 6266
      const safeAsciiFallback = `course-export-${Date.now()}.zip`;
      const rawCourseName = foundCourse?.name
        ? foundCourse.name.trim().replace(/[/\\:*?"<>|\x00-\x1f\x7f]/g, "_")
        : "avana-content-export";
      const utf8Filename = `${rawCourseName}-${Date.now()}.zip`;
      const encodedFilename = encodeURIComponent(utf8Filename);

      return reply
        .header("Content-Type", "application/zip")
        .header(
          "Content-Disposition",
          `attachment; filename="${safeAsciiFallback}"; filename*=UTF-8''${encodedFilename}`
        )
        .send(zipBuffer);
    } catch (err: unknown) {
      if (err instanceof DomainError) {
        const statusCode =
          err.code === "forbidden"
            ? 403
            : err.code === "not_found"
              ? 404
              : err.code === "unauthorized"
                ? 401
                : 400;
        return reply.status(statusCode).send({ code: err.code, message: err.message });
      }
      request.log.error({ err }, "Content export failed");
      const message = err instanceof Error ? err.message : "Export failed";
      return reply.status(400).send({ code: "export_failed", message });
    }
  });

  app.post("/content/import/validate", async (request, reply) => {
    try {
      if (!opts.contentImportService) {
        return reply.status(503).send({
          code: "import_service_unavailable",
          message: "Content import service is not configured",
        });
      }

      const file = await request.file();
      if (!file) {
        return reply.status(400).send({
          code: "bad_request",
          message: "No ZIP file uploaded",
        });
      }

      const zipBuffer = await file.toBuffer();
      const user = (request as unknown as { user?: { userId: string; email: string; role: string; globalRole?: string | null } }).user;
      const actorId = user?.userId || "00000000-0000-0000-0000-000000000001";

      const query = (request.query || {}) as { organizationId?: string };
      const targetOrgId =
        query.organizationId ||
        opts.systemOrganizationId ||
        "00000000-0000-0000-0000-000000000001";

      // Phase 3: Context-Aware authorization using Actor, ResourceContext & Policy
      const memberships =
        user?.userId && opts.organizationStore
          ? await opts.organizationStore.listMembershipsByUserId(user.userId as UserId)
          : [];

      const actor = buildActor({
        userId: (user?.userId || "00000000-0000-0000-0000-000000000000") as UserId,
        globalRole: (user?.globalRole as Role) ?? null,
        role: user?.role as Role,
        memberships,
      });

      const resourceContext: ResourceContext = {
        organizationId: targetOrgId as OrganizationId,
        resourceType: "content_import",
        isSystemResource: targetOrgId === opts.systemOrganizationId,
      };

      if (!defaultPolicy.can(actor, "content:write", resourceContext)) {
        return reply.status(403).send({
          code: "forbidden",
          message: "دسترسی به محتوای این سازمان برای حساب کاربری شما مجاز نیست.",
        });
      }

      const plan = await opts.contentImportService.validatePackage(
        zipBuffer,
        actorId,
        targetOrgId,
      );

      return reply.send({ success: true, plan });
    } catch (err: unknown) {
      if (err instanceof DomainError) {
        const statusCode =
          err.code === "forbidden"
            ? 403
            : err.code === "not_found"
              ? 404
              : err.code === "unauthorized"
                ? 401
                : 400;
        return reply.status(statusCode).send({ code: err.code, message: err.message });
      }
      request.log.error({ err }, "Content import validation failed");
      const message = err instanceof Error ? err.message : "Validation failed";
      return reply.status(400).send({ code: "validation_failed", message });
    }
  });

  app.post("/content/import", async (request, reply) => {
    try {
      if (!opts.contentImportService) {
        return reply.status(503).send({
          code: "import_service_unavailable",
          message: "Content import service is not configured",
        });
      }

      const user = (request as unknown as { user?: { userId: string; email: string; role: string; globalRole?: string | null } }).user;
      const actorId = user?.userId || "00000000-0000-0000-0000-000000000001";

      const query = (request.query || {}) as { organizationId?: string };
      const body = (request.body || {}) as {
        planId?: string;
        packageChecksum?: string;
        onConflict?: "skip" | "error";
        organizationId?: string;
      };

      const targetOrgId =
        body.organizationId ||
        query.organizationId ||
        opts.systemOrganizationId ||
        "00000000-0000-0000-0000-000000000001";

      // Phase 3: Context-Aware authorization using Actor, ResourceContext & Policy
      const memberships =
        user?.userId && opts.organizationStore
          ? await opts.organizationStore.listMembershipsByUserId(user.userId as UserId)
          : [];

      const actor = buildActor({
        userId: (user?.userId || "00000000-0000-0000-0000-000000000000") as UserId,
        globalRole: (user?.globalRole as Role) ?? null,
        role: user?.role as Role,
        memberships,
      });

      const resourceContext: ResourceContext = {
        organizationId: targetOrgId as OrganizationId,
        resourceType: "content_import",
        isSystemResource: targetOrgId === opts.systemOrganizationId,
      };

      if (!defaultPolicy.can(actor, "content:write", resourceContext)) {
        return reply.status(403).send({
          code: "forbidden",
          message: "دسترسی به محتوای این سازمان برای حساب کاربری شما مجاز نیست.",
        });
      }

      if (!body.planId) {
        return reply.status(400).send({
          code: "bad_request",
          message: "planId is required to execute an import",
        });
      }

      const result = await opts.contentImportService.executeImport(
        body.planId,
        actorId,
        targetOrgId,
        {
          onConflict: body.onConflict || "skip",
          packageChecksum: body.packageChecksum,
        },
      );

      return reply.send(result);
    } catch (err: unknown) {
      if (err instanceof DomainError) {
        const statusCode =
          err.code === "forbidden"
            ? 403
            : err.code === "not_found"
              ? 404
              : err.code === "unauthorized"
                ? 401
                : 400;
        return reply.status(statusCode).send({ code: err.code, message: err.message });
      }
      request.log.error({ err }, "Content import execution failed");
      const message = err instanceof Error ? err.message : "Import execution failed";
      return reply.status(400).send({ code: "import_failed", message });
    }
  });

  app.get("/generation/providers", async (_request, reply) => {
    // Determine active provider from process.env or fallback to 'gemini'
    const activeProvider = (
      process.env.AI_PRIMARY_PROVIDER ||
      process.env.AI_CONTENT_PROVIDER ||
      process.env.AI_PROVIDER ||
      "gemini"
    ).toLowerCase();
    const providers = [
      {
        name: "Gemini",
        id: "gemini",
        status: activeProvider === "gemini" ? "active" : "inactive",
        model: process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",
        priority: 1,
        health: "unknown",
      },
      {
        name: "GapGPT",
        id: "gapgpt",
        status: activeProvider === "gapgpt" ? "active" : "inactive",
        model: process.env.GAPGPT_MODEL || "gpt-5.6-luna",
        priority: 2,
        health: "unknown",
      },
      {
        name: "Groq",
        id: "groq",
        status: activeProvider === "groq" ? "active" : "inactive",
        model: process.env.GROQ_MODEL || "openai/gpt-oss-120b",
        priority: 3,
        health: "unknown",
      },
      {
        name: "ArvanCloud AI",
        id: "arvancloud",
        status: activeProvider === "arvancloud" ? "active" : "inactive",
        model: process.env.ARVANCLOUD_MODEL || "DeepSeek-R1-qwen-7b-awq",
        priority: 4,
        health: "unknown",
      },
      {
        name: "Cloudflare AI",
        id: "cloudflare",
        status: activeProvider === "cloudflare" ? "active" : "inactive",
        model: process.env.CLOUDFLARE_AI_MODEL || "@cf/zai-org/glm-4.7-flash",
        priority: 5,
        health: "unknown",
      },
      {
        name: "Mock (Testing)",
        id: "mock",
        status: activeProvider === "mock" ? "active" : "inactive",
        model: "mock-model",
        priority: 0,
        health: "unknown",
      }
    ];
    return reply.send({ providers });
  });

  const handlePrompts = async (_request: import("fastify").FastifyRequest, reply: import("fastify").FastifyReply) => {
    const activeProvider = (
      process.env.AI_PRIMARY_PROVIDER ||
      process.env.AI_CONTENT_PROVIDER ||
      process.env.AI_PROVIDER ||
      "gemini"
    ).toLowerCase();
    const prompts = getPromptRegistry({ provider: activeProvider });
    return reply.send({ prompts });
  };

  app.get("/prompts", handlePrompts);
  app.get("/prompts/", handlePrompts);
  app.get("/generation/prompts", handlePrompts);
  app.get("/generation/prompts/", handlePrompts);

  // -------------------------------------------------------------------------
  // Question Patterns Endpoints (Admin Reference Patterns)
  // -------------------------------------------------------------------------

  // 1. List question patterns (supports ?status=active and ?category=...)
  app.get<{
    Querystring: { status?: string; category?: string };
  }>("/question-patterns", async (request, reply) => {
    const activeOnly = request.query?.status === "active";
    const category = request.query?.category as import("@avana/domain").QuestionPatternCategory | undefined;
    const patterns = await questionPatternStore.listPatterns({ activeOnly, category });
    return reply.send({ patterns });
  });

  const validatePatternId = (rawId: string) => {
    if (!isQuestionPatternId(rawId)) {
      throw new DomainError("bad_request", "شناسه الگوی سؤال نامعتبر است.");
    }
    return parseQuestionPatternId(rawId);
  };

  const validateExampleId = (rawId: string) => {
    if (!isQuestionPatternExampleId(rawId)) {
      throw new DomainError("bad_request", "شناسه نمونه سؤال نامعتبر است.");
    }
    return parseQuestionPatternExampleId(rawId);
  };

  // 2. Get single pattern definition with examples
  app.get<{
    Params: { id: string };
  }>("/question-patterns/:id", async (request, reply) => {
    const patternId = validatePatternId(request.params.id);
    const pattern = await questionPatternStore.findById(patternId);
    if (!pattern) {
      throw new DomainError("not_found", "الگوی سؤال یافت نشد.");
    }
    return reply.send({ pattern });
  });

  // 3. Create question pattern
  app.post<{
    Body: {
      title: string;
      description?: string | null;
      category?: import("@avana/domain").QuestionPatternCategory;
      cognitiveLevel?: string;
      skills?: string[];
      systemInstructions: string;
      isActive?: boolean;
    };
  }>("/question-patterns", async (request, reply) => {
    const body = request.body || {};
    if (!body.title || !body.title.trim()) {
      return reply.status(400).send({ code: "bad_request", message: "عنوان الگو الزامی است." });
    }
    if (!body.systemInstructions || !body.systemInstructions.trim()) {
      return reply.status(400).send({ code: "bad_request", message: "دستورالعمل ساختاری الگو الزامی است." });
    }

    const pattern = await questionPatternStore.create({
      title: body.title.trim(),
      description: body.description?.trim() || null,
      category: body.category,
      cognitiveLevel: body.cognitiveLevel?.trim() || "recall",
      skills: Array.isArray(body.skills) ? body.skills : undefined,
      systemInstructions: body.systemInstructions.trim(),
      isActive: body.isActive ?? true,
    });
    return reply.status(201).send({ success: true, pattern });
  });

  // 4. Update question pattern (bumps version if instructions, cognitiveLevel, or skills change)
  const handleUpdatePattern = async (request: any, reply: any) => {
    const patternId = validatePatternId(request.params.id);
    const pattern = await questionPatternStore.update(patternId, request.body || {});
    return reply.send({ success: true, pattern });
  };

  app.patch<{
    Params: { id: string };
    Body: {
      title?: string;
      description?: string | null;
      category?: import("@avana/domain").QuestionPatternCategory;
      cognitiveLevel?: string;
      skills?: string[];
      systemInstructions?: string;
      isActive?: boolean;
    };
  }>("/question-patterns/:id", handleUpdatePattern);

  app.put<{
    Params: { id: string };
    Body: {
      title?: string;
      description?: string | null;
      category?: import("@avana/domain").QuestionPatternCategory;
      cognitiveLevel?: string;
      skills?: string[];
      systemInstructions?: string;
      isActive?: boolean;
    };
  }>("/question-patterns/:id", handleUpdatePattern);

  // 5. AI Extract pattern from sample questions
  app.post<{
    Body: {
      samples: Array<string | import("@avana/domain").SampleQuestionInput>;
    };
  }>("/question-patterns/extract", async (request, reply) => {
    const body = request.body || {};
    if (!Array.isArray(body.samples) || body.samples.length === 0) {
      return reply.status(400).send({
        code: "bad_request",
        message: "ارسال حداقل یک سؤال نمونه برای استخراج الگو الزامی است.",
      });
    }

    const extractionGateway = opts.adminGateway || opts.gateway;
    if (!extractionGateway) {
      throw new DomainError(
        "service_unavailable",
        "سرویس هوش مصنوعی جهت تحلیل الگوی سؤال پیکربندی نشده است.",
      );
    }

    const extractionService = new PatternExtractionService({
      gateway: extractionGateway,
      redis: opts.redis,
    });

    const result = await extractionService.extractPattern({
      samples: body.samples,
      organizationId: (request as unknown as { user?: { organizationId?: string } }).user?.organizationId,
    });

    return reply.send({ success: true, ...result });
  });

  // 5. Soft delete question pattern
  app.delete<{
    Params: { id: string };
  }>("/question-patterns/:id", async (request, reply) => {
    const patternId = validatePatternId(request.params.id);
    const deleted = await questionPatternStore.softDelete(patternId);
    if (!deleted) {
      throw new DomainError("not_found", "الگوی سؤال یافت نشد یا از قبل حذف شده است.");
    }
    return reply.send({ success: true });
  });

  // 6. Add example to pattern (bumps pattern version)
  app.post<{
    Params: { id: string };
    Body: {
      sourceQuizQuestionId?: string | null;
      question?: string;
      choices?: string[];
      correctAnswer?: unknown;
      explanation?: string | null;
      clinicalContext?: string | null;
      sortOrder?: number;
    };
  }>("/question-patterns/:id/examples", async (request, reply) => {
    const patternId = validatePatternId(request.params.id);
    const body = request.body || {};

    let question = body.question;
    let choices = body.choices;
    let correctAnswer = body.correctAnswer;
    let explanation = body.explanation;
    const clinicalContext = body.clinicalContext;

    // If sourceQuizQuestionId provided, snapshot fields from existing quiz question
    if (body.sourceQuizQuestionId && opts.quizQuestionStore) {
      const liveQuestions = await opts.quizQuestionStore.listByIds([body.sourceQuizQuestionId as any]);
      const liveQuestion = liveQuestions[0];
      if (liveQuestion) {
        question = question || liveQuestion.question;
        choices = choices || ((liveQuestion.choices as string[]) ?? []);
        correctAnswer = correctAnswer !== undefined ? correctAnswer : liveQuestion.correctAnswer;
        explanation = explanation || liveQuestion.explanation;
      }
    }

    if (!question || !question.trim()) {
      return reply.status(400).send({ code: "bad_request", message: "متن سؤال نمونه الزامی است." });
    }
    if (!Array.isArray(choices) || choices.length === 0) {
      return reply.status(400).send({ code: "bad_request", message: "گزینه‌های سؤال الزامی هستند." });
    }
    if (correctAnswer === undefined || correctAnswer === null) {
      return reply.status(400).send({ code: "bad_request", message: "پاسخ صحیح الزامی است." });
    }

    const example = await questionPatternStore.addExample(patternId, {
      sourceQuizQuestionId: body.sourceQuizQuestionId,
      question: question.trim(),
      choices: choices.map((c) => String(c).trim()),
      correctAnswer,
      explanation: explanation?.trim() || null,
      clinicalContext: clinicalContext?.trim() || null,
      sortOrder: body.sortOrder ?? 0,
    });

    return reply.status(201).send({ success: true, example });
  });

  // 7. Delete example from pattern (bumps pattern version)
  app.delete<{
    Params: { id: string; exampleId: string };
  }>("/question-patterns/:id/examples/:exampleId", async (request, reply) => {
    const patternId = validatePatternId(request.params.id);
    const exampleId = validateExampleId(request.params.exampleId);
    const deleted = await questionPatternStore.deleteExample(patternId, exampleId);
    if (!deleted) {
      throw new DomainError("not_found", "نمونه سؤال یافت نشد.");
    }
    return reply.send({ success: true });
  });

  app.get("/settings/features", async (_request, reply) => {
    const features = [
      { id: "f1", name: "AI Generation", status: "enabled", environment: "all" },
      { id: "f2", name: "Flashcards", status: "enabled", environment: "all" },
      { id: "f3", name: "Exam Mode", status: "enabled", environment: "all" },
      { id: "f4", name: "Study Assistant", status: "enabled", environment: "all" },
      { id: "f5", name: "Study Planner", status: "enabled", environment: "all" },
    ];
    return reply.send({ features });
  });

  app.get("/settings", async (_request, reply) => {
    const activeProvider = (
      process.env.AI_PRIMARY_PROVIDER ||
      process.env.AI_CONTENT_PROVIDER ||
      process.env.AI_PROVIDER ||
      "gemini"
    ).toLowerCase();
    const activeModel =
      activeProvider === "gemini"
        ? process.env.GEMINI_MODEL || "gemini-3.5-flash-lite"
        : activeProvider === "gapgpt"
          ? process.env.GAPGPT_MODEL || "gpt-5.6-luna"
          : activeProvider === "groq"
            ? process.env.GROQ_MODEL || "openai/gpt-oss-120b"
            : activeProvider === "arvancloud"
              ? process.env.ARVANCLOUD_MODEL || "DeepSeek-R1-qwen-7b-awq"
              : process.env.CLOUDFLARE_AI_MODEL || "@cf/zai-org/glm-4.7-flash";

    const settings = {
      general: {
        appName: "AVANA",
        environment: process.env.NODE_ENV || "development",
        version: "1.0.0",
      },
      ai: {
        activeProvider,
        activeModel,
      },
      system: {
        database: "PostgreSQL",
        redis: process.env.REDIS_URL ? "Configured" : "Not Configured",
        storage: "S3 Compatible",
      }
    };
    return reply.send(settings);
  });

  app.get("/analytics", async (_request, reply) => {
    try {
      const data = await opts.adminStore.getAnalytics();
      return reply.send(data);
    } catch (error) {
      _request.log.error({ err: error }, "Failed to get analytics");
      return reply.status(500).send({ code: "internal_error" });
    }
  });

  app.get("/analytics/ai", async (_request, reply) => {
    try {
      const data = await opts.adminStore.getAiAnalytics();
      return reply.send(data);
    } catch (error) {
      _request.log.error({ err: error }, "Failed to get ai analytics");
      return reply.status(500).send({ code: "internal_error" });
    }
  });

  // ---------------------------------------------------------------------------
  // Phase 4: Mutations
  // ---------------------------------------------------------------------------

  app.patch<{ Params: { id: string }; Body: { role: string } }>(
    "/users/:id/role",
    async (request, reply) => {
      const user = (request as unknown as { user: { userId: string; email: string; role: string } }).user;
      const adminId = user.userId;
      const { id } = request.params;
      const { role } = request.body || {};
      
      const validRoles = ["student", "teacher", "course_editor", "content_worker", "organization_admin", "support_agent", "platform_admin"];
      if (!role || !validRoles.includes(role)) {
        return reply.status(400).send({ code: "invalid_input", message: "Invalid role" });
      }

      try {
        await opts.adminStore.updateUserRole(adminId, id, role);
        return reply.status(200).send({ success: true });
      } catch (error: unknown) {
        const err = error as { message?: string };
        request.log.error({ err: error }, "Failed to update user role");
        if (err.message === "user_has_no_org") {
           return reply.status(409).send({ code: "conflict", message: "User does not belong to any organization." });
        }
        if (err.message === "multi_org_requires_explicit_handling") {
           return reply.status(409).send({ code: "conflict", message: "User belongs to multiple organizations; explicit organization handling is required." });
        }
        return reply.status(500).send({ code: "internal_error" });
      }
    }
  );

  app.delete<{ Params: { id: string } }>(
    "/users/:id",
    async (request, reply) => {
      const user = (request as unknown as { user?: { userId: string; email: string; role: string; globalRole?: string | null } }).user;
      if (!user) {
        return reply.status(401).send({ code: "unauthorized", message: "احراز هویت الزامی است." });
      }

      const isPlatformAdmin = user.globalRole === Roles.platform_admin || user.role === Roles.platform_admin;
      if (!isPlatformAdmin) {
        return reply.status(403).send({ code: "forbidden", message: "تنها مدیر پلتفرم مجاز به حذف حساب کاربران است." });
      }

      const adminId = user.userId;
      const { id } = request.params;

      const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!id || typeof id !== "string" || !UUID_REGEX.test(id)) {
        return reply.status(400).send({ code: "invalid_input", message: "شناسه کاربر نامعتبر است." });
      }

      if (adminId === id) {
        return reply.status(409).send({ code: "conflict", message: "امکان حذف حساب کاربری جاری خودتان وجود ندارد." });
      }

      try {
        await adminService.deleteUser(adminId, id);

        // Revoke active sessions for target user
        if (sessionService) {
          try {
            await sessionService.revokeAllUserSessions(id as UserId, "account_deleted");
          } catch (e: unknown) {
            request.log.warn({ err: e }, "Failed to revoke user sessions on delete");
          }
        }

        if (opts.auditService) {
          try {
            await opts.auditService.emit([
              {
                actorId: asUserId(adminId as unknown as UserId),
                organizationId: null,
                action: "admin.delete_user",
                entityType: "user",
                entityId: id,
                createdAt: new Date().toISOString(),
                details: {
                  admin_user_id: adminId,
                  target_user_id: id,
                  reason: "account_deleted_by_platform_admin",
                  timestamp: new Date().toISOString(),
                },
              },
            ]);
          } catch (e: unknown) {
            request.log.warn({ err: e }, "Failed to emit audit event for delete user");
          }
        }

        return reply.status(200).send({ success: true, message: "حساب کاربر با موفقیت حذف شد." });
      } catch (error: unknown) {
        const err = error as { code?: string; message?: string };
        request.log.error({ err: error }, "Failed to delete user");

        if (err.code === "not_found" || err.message === "user_not_found" || err.message?.includes("یافت نشد")) {
          return reply.status(404).send({ code: "not_found", message: err.message || "کاربر یافت نشد." });
        }
        if (err.code === "conflict" || err instanceof DomainError) {
          return reply.status(409).send({ code: "conflict", message: err.message || "امکان حذف این کاربر وجود ندارد." });
        }
        return reply.status(500).send({ code: "internal_error", message: "خطای سرور در حذف حساب کاربر." });
      }
    }
  );

  app.patch<{
    Params: { id: string };
    Body: {
      name?: string;
      slug?: string;
      subject?: string;
      target_academic_fields?: string[];
      targetAcademicFields?: string[];
    };
  }>(
    "/courses/:id",
    async (request, reply) => {
      const user = (request as unknown as { user: { userId: string; email: string; role: string } }).user;
      const adminId = user.userId;
      const { id } = request.params;
      const body = request.body || {};

      const payload: {
        name?: string;
        slug?: string;
        subject?: string;
        targetAcademicFields?: string[];
      } = {};
      if (typeof body.name === "string" && body.name.trim().length > 0) {
        payload.name = body.name.trim();
      }
      if (typeof body.slug === "string" && body.slug.trim().length > 0) {
        payload.slug = body.slug.trim();
      }
      if (body.subject !== undefined) {
        if (typeof body.subject === "string") {
          payload.subject = body.subject.trim();
        }
      }
      if (body.target_academic_fields !== undefined || body.targetAcademicFields !== undefined) {
        const fields = body.target_academic_fields ?? body.targetAcademicFields;
        if (Array.isArray(fields)) {
          payload.targetAcademicFields = fields;
        }
      }

      if (Object.keys(payload).length === 0) {
        return reply.status(400).send({ code: "invalid_input", message: "No valid fields provided to update" });
      }

      try {
        await opts.adminStore.updateCourseMetadata(adminId, id, payload);
        return reply.status(200).send({ success: true });
      } catch (error: unknown) {
        const err = error as { code?: string; message?: string };
        request.log.error({ err: error }, "Failed to update course");
        if (err.message === "not_found") {
          return reply.status(404).send({ code: "not_found" });
        }
        if (err.code === "conflict" || err.message?.includes("قبلاً استفاده شده است")) {
          return reply.status(409).send({ code: "conflict", message: err.message });
        }
        if (err.code === "bad_request") {
          return reply.status(400).send({ code: "bad_request", message: err.message });
        }
        return reply.status(500).send({ code: "internal_error" });
      }
    }
  );

  app.post<{ Params: { id: string } }>(
    "/documents/:id/retry",
    async (request, reply) => {
      const user = (request as unknown as { user: { userId: string; email: string; role: string } }).user;
      const { id } = request.params;
      
      try {
        const doc = await opts.adminStore.getDocument(id);
        if (!doc) {
          return reply.status(404).send({ code: "not_found" });
        }
        
        if (doc.status !== "failed" && doc.status !== "error") {
          return reply.status(400).send({ code: "invalid_status", message: "Only failed documents can be retried" });
        }
        
        const orgId = (doc as { organizationId?: string }).organizationId;
        if (!orgId) throw new Error("Missing organizationId on document");

        // The audit log for the explicit retry intent
        await opts.adminStore.retryDocumentProcessing(user.userId, id);
        
        if (opts.documentProcessingService) {
          await opts.documentProcessingService.reprocessDocument(
            { userId: asUserId(user.userId as unknown as import("@avana/domain").UUID), role: user.role as Role }, 
            asOrganizationId(orgId as unknown as import("@avana/domain").UUID), 
            asDocumentId(id as unknown as import("@avana/domain").UUID)
          );
        }
        
        return reply.status(200).send({ success: true });
      } catch (error: unknown) {
        const err = error as { message?: string };
        request.log.error({ err: error }, "Failed to retry document");
        return reply.status(500).send({ code: "internal_error", message: err.message || "Unknown error" });
      }
    }
  );

  app.post<{ Params: { id: string } }>(
    "/generation/:id/retry",
    async (request, reply) => {
      const user = (request as unknown as { user: { userId: string; email: string; role: string } }).user;
      const { id } = request.params;
      
      try {
        const job = await opts.adminStore.getGenerationJob(id);
        if (!job) {
          return reply.status(404).send({ code: "not_found" });
        }
        
        if (job.status !== "failed" && job.status !== "stopped") {
          return reply.status(400).send({
            code: "invalid_status",
            message: "Only failed or stopped generation jobs can be retried",
          });
        }

        const organizationId = (job.organizationId ?? job.organization?.id) as
          | OrganizationId
          | undefined;
        const documentId = (job.documentId ?? job.document?.id) as
          | DocumentId
          | undefined;
        const courseId = (job.courseId ?? job.course?.id) as
          | CourseId
          | undefined;

        if (!organizationId || !documentId || !courseId) {
          return reply.status(400).send({
            code: "incomplete_job_metadata",
            message: "اطلاعات پایه جاب (سازمان، سند یا دوره) برای تلاش مجدد ناقص است.",
          });
        }

        const requestedTypes = normalizeRequestedContentTypes(job.type);
        if (!requestedTypes || requestedTypes.length === 0) {
          return reply.status(400).send({
            code: "invalid_job_configuration",
            message: "تنظیمات خروجی‌های جاب اولیه نامعتبر یا ناقص است و امکان تلاش مجدد خودکار وجود ندارد.",
          });
        }

        // Keep the manual audit log intent since queue might not emit one for 'retry' specifically
        await opts.adminStore.retryGenerationJob(user.userId, id);

        if (opts.generationQueue) {
          const retryPayload: GenerationJobPayload = {
            requestId: request.id,
            actorUserId: asUserId(job.user?.id ?? user.userId),
            actorRole: "platform_admin",
            organizationId,
            documentId,
            courseId,
            types: requestedTypes,
            generationKey: `doc:${documentId}:admin:retry:${randomUUID()}`,
            generationContext: "admin",
            ...(job.sources && job.sources.length > 0
              ? {
                  sources: job.sources.map((s) => ({
                    documentId: asDocumentId(s.documentId),
                    order: s.orderIndex,
                    role: (s.role as SourcePackRole) || undefined,
                  })),
                }
              : {}),
            ...(job.questionPatternId
              ? { questionPatternId: job.questionPatternId as QuestionPatternId }
              : {}),
            ...(typeof job.questionPatternVersion === "number"
              ? { questionPatternVersion: job.questionPatternVersion }
              : {}),
          };
          await opts.generationQueue.enqueueGenerationJob(retryPayload);
        }
        
        return reply.status(200).send({ success: true });
      } catch (error: unknown) {
        const err = error as { message?: string };
        request.log.error({ err: error }, "Failed to retry generation job");
        return reply.status(500).send({ code: "internal_error", message: err.message || "Unknown error" });
      }
    }
  );

  // ---------------------------------------------------------------------------
  // Monetization & Commerce Routes
  // ---------------------------------------------------------------------------

  app.get("/commerce/stats", async (_request, reply) => {
    try {
      const stats = await adminService.getCommerceStats();
      return reply.send(stats);
    } catch (error) {
      _request.log.error({ err: error }, "Failed to get commerce stats");
      return reply.status(500).send({ code: "internal_error" });
    }
  });

  app.get("/commerce/orders", async (request, reply) => {
    try {
      const query = request.query as {
        page?: string;
        pageSize?: string;
        search?: string;
        status?: string;
        from?: string;
        to?: string;
      };
      const page = parseInt(query.page || "1", 10);
      const pageSize = parseInt(query.pageSize || "20", 10);

      const result = await adminService.listCommerceOrders({
        page,
        pageSize,
        search: query.search,
        status: query.status,
        from: query.from,
        to: query.to,
      });
      return reply.send(result);
    } catch (error) {
      request.log.error({ err: error }, "Failed to list commerce orders");
      return reply.status(500).send({ code: "internal_error" });
    }
  });

  app.get("/commerce/payments", async (request, reply) => {
    try {
      const query = request.query as {
        page?: string;
        pageSize?: string;
        search?: string;
        gateway?: string;
        status?: string;
        from?: string;
        to?: string;
        category?: string;
        productType?: string;
      };
      const page = parseInt(query.page || "1", 10);
      const pageSize = parseInt(query.pageSize || "20", 10);

      const result = await adminService.listCommercePayments({
        page,
        pageSize,
        search: query.search,
        gateway: query.gateway,
        status: query.status,
        from: query.from,
        to: query.to,
        category: query.category,
        productType: query.productType,
      });
      return reply.send(result);
    } catch (error) {
      request.log.error({ err: error }, "Failed to list commerce payments");
      return reply.status(500).send({ code: "internal_error" });
    }
  });

  app.get("/commerce/subscriptions", async (request, reply) => {
    try {
      const query = request.query as {
        page?: string;
        pageSize?: string;
        search?: string;
        status?: string;
      };
      const page = parseInt(query.page || "1", 10);
      const pageSize = parseInt(query.pageSize || "20", 10);

      const result = await adminService.listCommerceSubscriptions({
        page,
        pageSize,
        search: query.search,
        status: query.status,
      });
      return reply.send(result);
    } catch (error) {
      request.log.error({ err: error }, "Failed to list commerce subscriptions");
      return reply.status(500).send({ code: "internal_error" });
    }
  });

  app.get("/commerce/entitlements", async (request, reply) => {
    try {
      const query = request.query as {
        page?: string;
        pageSize?: string;
        search?: string;
        resourceType?: string;
        sourceType?: string;
        status?: string;
      };
      const page = parseInt(query.page || "1", 10);
      const pageSize = parseInt(query.pageSize || "20", 10);

      const result = await adminService.listCommerceEntitlements({
        page,
        pageSize,
        search: query.search,
        resourceType: query.resourceType,
        sourceType: query.sourceType,
        status: query.status,
      });
      return reply.send(result);
    } catch (error) {
      request.log.error({ err: error }, "Failed to list commerce entitlements");
      return reply.status(500).send({ code: "internal_error" });
    }
  });

  app.get("/commerce/products", async (_request, reply) => {
    try {
      const productsList = await adminService.listCommerceProducts();
      return reply.send({ products: productsList });
    } catch (error) {
      _request.log.error({ err: error }, "Failed to list commerce products");
      return reply.status(500).send({ code: "internal_error" });
    }
  });

  app.patch<{
    Params: { productId: string };
    Body: { active?: boolean; price?: number };
  }>("/commerce/products/:productId", async (request, reply) => {
    const user = (request as unknown as { user: { userId: string; email: string; role: string } }).user;
    const { productId } = request.params;
    const body = request.body || {};

    if (body.active === undefined && body.price === undefined) {
      return reply.status(400).send({
        code: "invalid_input",
        message: "حداقل یکی از فیلدهای active یا price باید مشخص باشد.",
      });
    }

    if (
      body.price !== undefined &&
      (typeof body.price !== "number" || isNaN(body.price) || !Number.isInteger(body.price) || body.price < 0)
    ) {
      return reply.status(400).send({
        code: "invalid_input",
        message: "قیمت باید یک عدد صحیح نامنفی (به تومان) باشد.",
      });
    }

    try {
      const updated = await adminService.updateCommerceProduct(user.userId, productId, body);
      return reply.status(200).send({ success: true, product: updated });
    } catch (error: unknown) {
      const err = error as { message?: string; code?: string };
      request.log.error({ err: error }, "Failed to update commerce product");

      if (err.message === "not_found") {
        return reply.status(404).send({ code: "not_found", message: "محصول یافت نشد." });
      }
      if (err.code === "bad_request" || (error instanceof DomainError && error.code === "bad_request")) {
        return reply.status(400).send({ code: "invalid_input", message: err.message || "ورودی نامعتبر است." });
      }
      return reply.status(500).send({ code: "internal_error", message: err.message || "خطای سرور" });
    }
  });

  // ---------------------------------------------------------------------------
  // Content Generation Reference Pricing Configuration
  // ---------------------------------------------------------------------------

  app.get("/commerce/content-pricing", async (_request, reply) => {
    try {
      const pricing = await adminService.getContentGenerationPricing();
      return reply.send(pricing);
    } catch (error) {
      _request.log.error({ err: error }, "Failed to get content generation pricing");
      return reply.status(500).send({ code: "internal_error" });
    }
  });

  app.put<{
    Body: {
      lessonBaselinePriceToman?: number;
      flashcardBaselinePriceToman?: number;
      examBaselinePriceToman?: number;
      summaryFixedPriceToman?: number;
    };
  }>("/commerce/content-pricing", async (request, reply) => {
    const user = (request as unknown as { user: { userId: string; email: string; role: string } }).user;
    const body = request.body || {};

    try {
      const updated = await adminService.updateContentGenerationPricing(user.userId, body);
      return reply.status(200).send({ success: true, pricing: updated });
    } catch (error: unknown) {
      const err = error as { message?: string; code?: string };
      request.log.error({ err: error }, "Failed to update content generation pricing");

      if (err.code === "bad_request" || (error instanceof DomainError && error.code === "bad_request")) {
        return reply.status(400).send({ code: "invalid_input", message: err.message || "ورودی نامعتبر است." });
      }
      return reply.status(500).send({ code: "internal_error", message: err.message || "خطای سرور" });
    }
  });

  app.get("/commerce/subscription-bonuses", async (_request, reply) => {
    try {
      const bonuses = await adminService.getSubscriptionCreditBonuses();
      return reply.send(bonuses);
    } catch (error) {
      _request.log.error({ err: error }, "Failed to get subscription credit bonuses");
      return reply.status(500).send({ code: "internal_error" });
    }
  });

  app.put<{
    Body: {
      monthly?: number;
      quarterly?: number;
      annual?: number;
    };
  }>("/commerce/subscription-bonuses", async (request, reply) => {
    const user = (request as unknown as { user: { userId: string; email: string; role: string } }).user;
    const body = request.body || {};

    try {
      const updated = await adminService.updateSubscriptionCreditBonuses(user.userId, body);
      return reply.status(200).send({ success: true, bonuses: updated });
    } catch (error: unknown) {
      const err = error as { message?: string; code?: string };
      request.log.error({ err: error }, "Failed to update subscription credit bonuses");

      if (err.code === "bad_request" || (error instanceof DomainError && error.code === "bad_request")) {
        return reply.status(400).send({ code: "invalid_input", message: err.message || "ورودی نامعتبر است." });
      }
      return reply.status(500).send({ code: "internal_error", message: err.message || "خطای سرور" });
    }
  });

  app.post<{
    Body: {
      code?: string;
      title: string;
      description?: string;
      questionCount: number;
      difficulty?: string;
      scope?: SpecialExamScope;
      blueprint?: ExamBlueprintItem[];
      active?: boolean;
      publicationStatus?: "draft" | "published" | "archived";
    };
  }>("/commerce/special-exams", async (request, reply) => {
    const body = request.body || {};
    if (!body.title || typeof body.title !== "string" || !body.title.trim()) {
      return reply.status(400).send({
        code: "invalid_input",
        message: "عنوان آزمون ویژه الزامی است.",
      });
    }
    const questionCount = Number(body.questionCount);
    if (!Number.isInteger(questionCount) || questionCount <= 0) {
      return reply.status(400).send({
        code: "invalid_input",
        message: "تعداد سؤالات باید یک عدد صحیح بزرگتر از صفر باشد.",
      });
    }

    if (!opts.commerceStore) {
      return reply.status(500).send({ code: "internal_error", message: "فروشگاه فعال نیست." });
    }

    const orgId = asOrganizationId(opts.systemOrganizationId || "00000000-0000-0000-0000-000000000001");
    const publicationStatus = body.publicationStatus || (body.active === false ? "draft" : "published");

    // If publishing, validate Question Bank pool sufficiency
    if (opts.studyService && publicationStatus === "published") {
      const poolCheck = await opts.studyService.validateExamBlueprintPool(orgId, {
        questionCount,
        difficulty: body.difficulty,
        scope: body.scope,
        blueprint: body.blueprint,
      });

      if (!poolCheck.isValid) {
        return reply.status(400).send({
          code: "insufficient_pool",
          message: "موجودی بانک سؤال برای انتشار این آزمون با این مشخصات و سهمیه‌ها کافی نیست.",
          errors: poolCheck.errors,
          pool: poolCheck,
        });
      }
    }

    const price = calculateSpecialExamPrice(questionCount);
    const productId = asProductId(randomUUID());
    const code = body.code?.trim() || `special-exam-${randomUUID().slice(0, 8)}`;

    const newProduct = await opts.commerceStore.createProduct({
      id: productId,
      code,
      type: "special_exam",
      title: body.title.trim(),
      description: body.description?.trim() || null,
      price,
      currency: "toman",
      targetType: "special_exam",
      targetId: null,
      durationDays: null,
      active: body.active ?? (publicationStatus === "published"),
      metadata: {
        questionCount,
        difficulty: body.difficulty || "medium",
        scope: body.scope || {},
        blueprint: body.blueprint || [],
        publicationStatus,
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      deletedAt: null,
    });

    return reply.status(201).send({
      success: true,
      product: newProduct,
    });
  });

  app.post<{
    Body: {
      questionCount: number;
      difficulty?: string;
      scope?: SpecialExamScope;
      blueprint?: ExamBlueprintItem[];
    };
  }>("/commerce/special-exams/validate-pool", async (request, reply) => {
    const body = request.body || {};
    const questionCount = Number(body.questionCount);
    if (!Number.isInteger(questionCount) || questionCount <= 0) {
      return reply.status(400).send({
        code: "invalid_input",
        message: "تعداد سؤالات باید یک عدد صحیح بزرگتر از صفر باشد.",
      });
    }

    if (!opts.studyService) {
      return reply.status(500).send({ code: "internal_error", message: "سرویس آموزشی فعال نیست." });
    }

    const orgId = asOrganizationId(opts.systemOrganizationId || "00000000-0000-0000-0000-000000000001");
    const result = await opts.studyService.validateExamBlueprintPool(orgId, {
      questionCount,
      difficulty: body.difficulty,
      scope: body.scope,
      blueprint: body.blueprint,
    });

    return reply.send({
      success: true,
      ...result,
    });
  });

  app.post<{
    Body: {
      courseId?: string;
      moduleId?: string;
      all?: boolean;
    };
  }>("/commerce/special-exams/reconcile", async (request, reply) => {
    if (!opts.specialExamAutomationService) {
      return reply.status(500).send({
        code: "internal_error",
        message: "سرویس خودکارسازی آزمون‌های ویژه فعال نیست.",
      });
    }

    const orgId = asOrganizationId(opts.systemOrganizationId || "00000000-0000-0000-0000-000000000001");
    const body = request.body || {};

    if (body.moduleId) {
      const product = await opts.specialExamAutomationService.reconcileChapterExam({
        organizationId: orgId,
        courseId: body.courseId ? parseCourseId(body.courseId) : undefined,
        moduleId: parseModuleId(body.moduleId),
      });
      return reply.send({
        success: true,
        type: "chapter",
        product,
      });
    }

    if (body.courseId) {
      const result = await opts.specialExamAutomationService.reconcileCourseAndModules({
        organizationId: orgId,
        courseId: parseCourseId(body.courseId),
      });
      return reply.send({
        success: true,
        type: "course",
        ...result,
      });
    }

    const result = await opts.specialExamAutomationService.reconcileAll(orgId);
    return reply.send({
      success: true,
      type: "all",
      ...result,
    });
  });

  app.get("/commerce/special-exams", async (_request, reply) => {
    if (!opts.commerceStore) {
      return reply.send({ products: [] });
    }

    const allProducts = await opts.commerceStore.listActiveProducts();
    const examProducts = allProducts.filter((p) => p.type === "special_exam");

    const orgId = asOrganizationId(opts.systemOrganizationId || "00000000-0000-0000-0000-000000000001");

    const enriched = await Promise.all(
      examProducts.map(async (prod) => {
        const meta = (prod.metadata || {}) as any;
        let poolHealth = null;
        if (opts.studyService && meta.questionCount) {
          try {
            poolHealth = await opts.studyService.validateExamBlueprintPool(orgId, {
              questionCount: meta.questionCount,
              difficulty: meta.difficulty,
              scope: meta.scope,
              blueprint: meta.blueprint,
            });
          } catch {
            poolHealth = null;
          }
        }
        return {
          ...prod,
          poolHealth,
        };
      }),
    );

    return reply.send({ products: enriched });
  });

  app.post<{
    Body: {
      userId: string;
      resourceType: "subscription" | "course" | "content_pack" | "content" | "wallet";
      resourceId?: string | null;
      durationDays?: number;
      amount?: number;
      reason?: string;
      idempotencyKey?: string;
    };
  }>("/commerce/grants", async (request, reply) => {
    const user = (request as unknown as { user: { userId: string; email: string; role: string } }).user;
    const body = request.body || {};

    if (!body.userId) {
      return reply.status(400).send({ code: "invalid_input", message: "شناسه کاربر الزامی است." });
    }
    if (!["subscription", "course", "content_pack", "wallet"].includes(body.resourceType)) {
      return reply.status(400).send({ code: "invalid_input", message: "نوع منبع معتبر نیست." });
    }
    if (body.resourceType === "wallet") {
      if (
        body.amount === undefined ||
        typeof body.amount !== "number" ||
        isNaN(body.amount) ||
        !Number.isInteger(body.amount) ||
        body.amount < 1000 ||
        body.amount > 100000000
      ) {
        return reply.status(400).send({
          code: "invalid_input",
          message: "مبلغ شارژ باید یک عدد صحیح مثبت بین ۱,۰۰۰ تا ۱۰۰,۰۰۰,۰۰۰ تومان باشد.",
        });
      }
    }
    if ((body.resourceType === "course" || body.resourceType === "content_pack") && !body.resourceId) {
      return reply.status(400).send({
        code: "invalid_input",
        message: "برای دوره یا بسته آموزشی، شناسه منبع الزامی است.",
      });
    }

    try {
      const entitlement = await adminService.grantCommerceEntitlement(user.userId, body);
      return reply.status(201).send({ success: true, entitlement });
    } catch (error: unknown) {
      const err = error as { message?: string; code?: string };
      request.log.error({ err: error }, "Failed to grant commerce entitlement");

      if (err.message === "user_not_found") {
        return reply.status(404).send({ code: "not_found", message: "کاربر مورد نظر یافت نشد." });
      }
      if (err instanceof DomainError) {
        if (err.code === "not_found") {
          return reply.status(404).send({ code: "not_found", message: err.message });
        }
        if (err.code === "bad_request") {
          return reply.status(400).send({ code: "invalid_input", message: err.message });
        }
        if (err.code === "conflict") {
          return reply.status(409).send({ code: "conflict", message: err.message });
        }
      }
      if (err.message === "course_not_found") {
        return reply.status(404).send({ code: "not_found", message: "دوره آموزشی مورد نظر یافت نشد." });
      }
      if (err.message === "content_pack_not_found") {
        return reply.status(404).send({ code: "not_found", message: "بسته آموزشی مورد نظر یافت نشد." });
      }
      return reply.status(500).send({ code: "internal_error", message: err.message || "خطای سرور" });
    }
  });

  app.get<{ Params: { id: string } }>("/users/:id/commerce", async (request, reply) => {
    const { id } = request.params;
    try {
      const profile = await adminService.getUserCommerceProfile(id);
      return reply.send(profile);
    } catch (error: unknown) {
      const err = error as { message?: string };
      request.log.error({ err: error }, "Failed to get user commerce profile");

      if (err.message === "user_not_found") {
        return reply.status(404).send({ code: "not_found", message: "کاربر یافت نشد." });
      }
      return reply.status(500).send({ code: "internal_error" });
    }
  });

  app.get<{ Params: { id: string } }>("/users/:id/wallet", async (request, reply) => {
    const user = (request as unknown as { user: { userId: string } }).user;
    const { id } = request.params;
    try {
      const wallet = await adminService.getUserWallet(user.userId, id);
      return reply.send(wallet);
    } catch (error: unknown) {
      const err = error as { message?: string };
      request.log.error({ err: error }, "Failed to get user wallet");

      if (err.message === "user_not_found" || (err instanceof DomainError && err.code === "not_found")) {
        return reply.status(404).send({ code: "not_found", message: "کاربر یافت نشد." });
      }
      return reply.status(500).send({ code: "internal_error", message: err.message || "خطای سرور" });
    }
  });

  app.post<{
    Params: { subscriptionId: string };
    Body: { reason?: string };
  }>("/commerce/subscriptions/:subscriptionId/cancel", async (request, reply) => {
    const user = (request as unknown as { user: { userId: string; email: string; role: string } }).user;
    const { subscriptionId } = request.params;
    const body = request.body || {};

    try {
      const result = await adminService.cancelUserSubscription(
        user.userId,
        subscriptionId,
        body.reason,
      );
      return reply.status(200).send(result);
    } catch (error: unknown) {
      const err = error as { message?: string };
      request.log.error({ err: error }, "Failed to cancel commerce subscription");

      if (err.message === "not_found") {
        return reply.status(404).send({ code: "not_found", message: "اشتراک یافت نشد." });
      }
      if (err.message === "subscription_already_expired") {
        return reply.status(400).send({
          code: "subscription_already_expired",
          message: "این اشتراک قبلاً منقضی شده است و امکان لغو آن وجود ندارد.",
        });
      }
      return reply.status(500).send({ code: "internal_error", message: err.message || "خطای سرور" });
    }
  });

  app.post<{
    Params: { entitlementId: string };
    Body: { reason?: string };
  }>("/commerce/entitlements/:entitlementId/revoke", async (request, reply) => {
    const user = (request as unknown as { user: { userId: string; email: string; role: string } }).user;
    const { entitlementId } = request.params;
    const body = request.body || {};

    try {
      const result = await adminService.revokeCommerceEntitlement(
        user.userId,
        entitlementId,
        body.reason,
      );
      return reply.status(200).send(result);
    } catch (error: unknown) {
      const err = error as { message?: string };
      request.log.error({ err: error }, "Failed to revoke commerce entitlement");

      if (err.message === "not_found") {
        return reply.status(404).send({ code: "not_found", message: "حق دسترسی یافت نشد." });
      }
      return reply.status(500).send({ code: "internal_error", message: err.message || "خطای سرور" });
    }
  });

  app.post<{
    Params: { paymentId: string };
  }>("/commerce/payments/:paymentId/approve", async (request, reply) => {
    const user = (request as unknown as { user: { userId: string; email: string; role: string } }).user;
    const { paymentId } = request.params;

    const result = await adminService.approvePayment(user.userId, paymentId);
    return reply.status(200).send(result);
  });

  app.post<{
    Params: { paymentId: string };
    Body: { reason: string };
  }>("/commerce/payments/:paymentId/reject", async (request, reply) => {
    const user = (request as unknown as { user: { userId: string; email: string; role: string } }).user;
    const { paymentId } = request.params;
    const body = request.body || ({} as { reason: string });

    if (!body.reason || !body.reason.trim()) {
      return reply.status(400).send({
        code: "invalid_input",
        message: "علت رد پرداخت الزامی است.",
      });
    }

    const result = await adminService.rejectPayment(
      user.userId,
      paymentId,
      body.reason,
    );
    return reply.status(200).send(result);
  });

  // ---------------------------------------------------------------------------
  // Commerce Promotions / Discount Codes Routes
  // ---------------------------------------------------------------------------

  app.get<{
    Querystring: {
      page?: string;
      pageSize?: string;
      search?: string;
      active?: string;
      benefitType?: string;
    };
  }>("/commerce/promotions", async (request, reply) => {
    const page = parseInt(request.query.page || "1", 10);
    const pageSize = parseInt(request.query.pageSize || "20", 10);
    const search = request.query.search;
    const active = request.query.active !== undefined ? request.query.active === "true" : undefined;
    const benefitType = request.query.benefitType;

    const result = await adminService.listCommercePromotions({
      page,
      pageSize,
      search,
      active,
      benefitType,
    });
    return reply.status(200).send(result);
  });

  app.post<{
    Body: any;
  }>("/commerce/promotions", async (request, reply) => {
    const user = (request as unknown as { user: { userId: string; email: string; role: string } }).user;
    const body = (request.body ?? {}) as import("./admin-store.js").CreateAdminPromotionInput;

    const result = await adminService.createCommercePromotion(user.userId, body);
    return reply.status(201).send(result);
  });

  app.get<{
    Querystring: {
      page?: string;
      pageSize?: string;
      promotionId?: string;
    };
  }>("/commerce/promotions/redemptions", async (request, reply) => {
    const page = parseInt(request.query.page || "1", 10);
    const pageSize = parseInt(request.query.pageSize || "20", 10);
    const promotionId = request.query.promotionId;

    const result = await adminService.listCommercePromotionRedemptions(promotionId, {
      page,
      pageSize,
    });
    return reply.status(200).send(result);
  });

  app.get<{
    Params: { promotionId: string };
  }>("/commerce/promotions/:promotionId", async (request, reply) => {
    const { promotionId } = request.params;
    const result = await adminService.getCommercePromotion(promotionId);
    return reply.status(200).send(result);
  });

  app.patch<{
    Params: { promotionId: string };
    Body: any;
  }>("/commerce/promotions/:promotionId", async (request, reply) => {
    const user = (request as unknown as { user: { userId: string; email: string; role: string } }).user;
    const { promotionId } = request.params;
    const body = request.body || {};

    const result = await adminService.updateCommercePromotion(user.userId, promotionId, body);
    return reply.status(200).send(result);
  });

  app.patch<{
    Params: { promotionId: string };
    Body: { active: boolean };
  }>("/commerce/promotions/:promotionId/toggle-active", async (request, reply) => {
    const user = (request as unknown as { user: { userId: string; email: string; role: string } }).user;
    const { promotionId } = request.params;
    const { active } = request.body || {};

    const result = await adminService.toggleCommercePromotionActive(
      user.userId,
      promotionId,
      Boolean(active),
    );
    return reply.status(200).send(result);
  });

  app.delete<{
    Params: { promotionId: string };
  }>("/commerce/promotions/:promotionId", async (request, reply) => {
    const user = (request as unknown as { user: { userId: string; email: string; role: string } }).user;
    const { promotionId } = request.params;

    const result = await adminService.deleteCommercePromotion(user.userId, promotionId);
    return reply.status(200).send(result);
  });

  app.post<{
    Params: { promotionId: string };
    Body: { count: number; prefix?: string; length?: number; maxUses?: number };
  }>("/commerce/promotions/:promotionId/generate-codes", async (request, reply) => {
    const user = (request as unknown as { user: { userId: string; email: string; role: string } }).user;
    const { promotionId } = request.params;
    const body = request.body || ({} as { count: number; prefix?: string; length?: number; maxUses?: number });

    const result = await adminService.bulkGenerateCommercePromotionCodes(
      user.userId,
      promotionId,
      body,
    );
    return reply.status(201).send(result);
  });

  app.get<{
    Params: { promotionId: string };
    Querystring: { page?: string; pageSize?: string };
  }>("/commerce/promotions/:promotionId/redemptions", async (request, reply) => {
    const { promotionId } = request.params;
    const page = parseInt(request.query.page || "1", 10);
    const pageSize = parseInt(request.query.pageSize || "20", 10);

    const result = await adminService.listCommercePromotionRedemptions(promotionId, {
      page,
      pageSize,
    });
    return reply.status(200).send(result);
  });

  // ---------------------------------------------------------------------------
  // Official Content Studio Routes
  // ---------------------------------------------------------------------------

  if (opts.officialContentService) {
    const officialContentService = opts.officialContentService;

    // 1. Create Official Course
    app.post<{
      Body: {
        name: string;
        subject?: string | null;
        description?: string | null;
        examDate?: string | null;
        target_academic_fields?: string[] | null;
        targetAcademicFields?: string[] | null;
      };
    }>("/content-studio/courses", async (request, reply) => {
      const user = (request as unknown as { user: { userId: string; role: Role } }).user;
      const body = request.body || {};
      const course = await officialContentService.createOfficialCourse(
        { userId: asUserId(user.userId as unknown as import("@avana/domain").UUID), role: user.role },
        {
          ...body,
          targetAcademicFields: body.target_academic_fields ?? body.targetAcademicFields ?? null,
        },
      );
      return reply.status(201).send({ success: true, course });
    });

    // 2. List Official Courses
    app.get("/content-studio/courses", async (request, reply) => {
      const user = (request as unknown as { user: { userId: string; role: Role } }).user;
      const coursesList = await officialContentService.listOfficialCourses(
        { userId: asUserId(user.userId as unknown as import("@avana/domain").UUID), role: user.role },
      );
      return reply.send({ courses: coursesList });
    });

    // 3. Trigger Official Content Generation (reuses canonical GenerationService)
    app.post<{
      Params: { id: string };
      Body: {
        documentId: string;
        lesson?: boolean;
        flashcards?: boolean;
        exam?: boolean;
        review_summary?: boolean;
        force?: boolean;
        questionPatternId?: string | null;
        questionPatternVersion?: number | null;
        questionPatternIds?: string[] | null;
        question_pattern_ids?: string[] | null;
      };
    }>("/content-studio/courses/:id/generate", async (request, reply) => {
      const user = (request as unknown as { user: { userId: string; role: Role } }).user;
      const { id } = request.params;
      const body = request.body || {};
      if (!body.documentId) {
        return reply.status(400).send({ code: "bad_request", message: "documentId is required" });
      }

      // Normalize pattern IDs from either camelCase or snake_case
      const incomingPatternIds = body.questionPatternIds ?? body.question_pattern_ids;
      const normalizedPatternIds: string[] = [];
      if (Array.isArray(incomingPatternIds)) {
        for (const pid of incomingPatternIds) {
          if (typeof pid === "string" && pid.trim()) {
            normalizedPatternIds.push(pid.trim());
          }
        }
      }
      if (typeof body.questionPatternId === "string" && body.questionPatternId.trim()) {
        const singleId = body.questionPatternId.trim();
        if (!normalizedPatternIds.includes(singleId)) {
          normalizedPatternIds.push(singleId);
        }
      }

      const result = await officialContentService.triggerOfficialGeneration(
        { userId: asUserId(user.userId as unknown as import("@avana/domain").UUID), role: user.role },
        id as CourseId,
        body.documentId,
        {
          ...body,
          questionPatternIds: normalizedPatternIds.length > 0 ? normalizedPatternIds : undefined,
          questionPatternId: normalizedPatternIds.length > 0 ? normalizedPatternIds[0] : (body.questionPatternId ?? undefined),
        },
      );
      return reply.send(result);
    });

    // 4. Review Workspace (inspects generated drafts & deterministic lesson mappings)
    app.get<{ Params: { id: string } }>("/content-studio/courses/:id/review", async (request, reply) => {
      const user = (request as unknown as { user: { userId: string; role: Role } }).user;
      const { id } = request.params;
      const workspace = await officialContentService.getReviewWorkspace(
        { userId: asUserId(user.userId as unknown as import("@avana/domain").UUID), role: user.role },
        id as CourseId,
      );
      return reply.send(workspace);
    });

    // 5. Approve Official Course (reuses ReviewService.acceptContent & enforces invariants)
    app.post<{ Params: { id: string } }>("/content-studio/courses/:id/approve", async (request, reply) => {
      const user = (request as unknown as { user: { userId: string; role: Role } }).user;
      const { id } = request.params;
      const result = await officialContentService.approveOfficialCourse(
        { userId: asUserId(user.userId as unknown as import("@avana/domain").UUID), role: user.role },
        id as CourseId,
      );
      return reply.send(result);
    });

    // 6. Set Product Pricing (separate from approval)
    app.post<{
      Params: { id: string };
      Body: { price: number; title?: string; description?: string };
    }>("/content-studio/courses/:id/pricing", async (request, reply) => {
      const user = (request as unknown as { user: { userId: string; role: Role } }).user;
      const { id } = request.params;
      const body = request.body || {};
      const product = await officialContentService.setProductPricing(
        { userId: asUserId(user.userId as unknown as import("@avana/domain").UUID), role: user.role },
        id as CourseId,
        body,
      );
      return reply.send({ success: true, product });
    });

    // 6.5 Set Lesson Pricing (Independent Content Pricing)
    app.post<{
      Params: { id: string };
      Body: { price: number; title?: string; description?: string; active?: boolean };
    }>("/content-studio/lessons/:id/pricing", async (request, reply) => {
      const user = (request as unknown as { user: { userId: string; role: Role } }).user;
      const { id } = request.params;
      const body = request.body || {};
      const product = await officialContentService.createOrUpdateLessonProduct(
        { userId: asUserId(user.userId as unknown as import("@avana/domain").UUID), role: user.role },
        id as LessonId,
        body,
      );
      return reply.send({ success: true, product });
    });

    // 6.6 Get Lesson Pricing Suggestion (Volume-Based Breakdown & Current Product Preview)
    app.get<{
      Params: { id: string };
    }>("/content-studio/lessons/:id/pricing-suggestion", async (request, reply) => {
      const user = (request as unknown as { user: { userId: string; role: Role } }).user;
      const { id } = request.params;
      const suggestion = await officialContentService.getSuggestedPriceForLesson(
        { userId: asUserId(user.userId as unknown as import("@avana/domain").UUID), role: user.role },
        id as LessonId,
      );
      return reply.send({ success: true, ...suggestion });
    });

    // 6.7 Get Course Pricing Suggestion (Volume-Based Breakdown with 15% discount & Current Product Preview)
    app.get<{
      Params: { id: string };
    }>("/content-studio/courses/:id/pricing-suggestion", async (request, reply) => {
      const user = (request as unknown as { user: { userId: string; role: Role } }).user;
      const { id } = request.params;
      const suggestion = await officialContentService.getSuggestedPriceForCourse(
        { userId: asUserId(user.userId as unknown as import("@avana/domain").UUID), role: user.role },
        id as CourseId,
      );
      return reply.send({ success: true, ...suggestion });
    });

    // 7. Validate Consistency
    app.get<{ Params: { id: string } }>("/content-studio/courses/:id/validate", async (request, reply) => {
      const { id } = request.params;
      const report = await officialContentService.validateConsistency(id as CourseId);
      return reply.send(report);
    });

    // 8. Publish Official Course (Course: published, Product: active)
    app.post<{ Params: { id: string } }>("/content-studio/courses/:id/publish", async (request, reply) => {
      const user = (request as unknown as { user: { userId: string; role: Role; globalRole?: Role | null } }).user;
      const { id } = request.params;
      const result = await officialContentService.publishOfficialCourse(
        {
          userId: asUserId(user.userId as unknown as import("@avana/domain").UUID),
          role: user.role,
          globalRole: (user.globalRole as Role) ?? null,
        },
        id as CourseId,
      );
      return reply.send(result);
    });

    // 8b. Unpublish Official Course (Course: draft, Product: inactive)
    app.post<{ Params: { id: string } }>("/content-studio/courses/:id/unpublish", async (request, reply) => {
      const user = (request as unknown as { user: { userId: string; role: Role; globalRole?: Role | null } }).user;
      const { id } = request.params;
      const result = await officialContentService.unpublishOfficialCourse(
        {
          userId: asUserId(user.userId as unknown as import("@avana/domain").UUID),
          role: user.role,
          globalRole: (user.globalRole as Role) ?? null,
        },
        id as CourseId,
      );
      return reply.send(result);
    });

    // 9. Archive Official Course
    app.post<{ Params: { id: string } }>("/content-studio/courses/:id/archive", async (request, reply) => {
      const user = (request as unknown as { user: { userId: string; role: Role; globalRole?: Role | null } }).user;
      const { id } = request.params;
      const result = await officialContentService.archiveOfficialCourse(
        {
          userId: asUserId(user.userId as unknown as import("@avana/domain").UUID),
          role: user.role,
          globalRole: (user.globalRole as Role) ?? null,
        },
        id as CourseId,
      );
      return reply.send(result);
    });

    // 9b. Unarchive / Restore Official Course (Course: draft)
    app.post<{ Params: { id: string } }>("/content-studio/courses/:id/unarchive", async (request, reply) => {
      const user = (request as unknown as { user: { userId: string; role: Role; globalRole?: Role | null } }).user;
      const { id } = request.params;
      const result = await officialContentService.unarchiveOfficialCourse(
        {
          userId: asUserId(user.userId as unknown as import("@avana/domain").UUID),
          role: user.role,
          globalRole: (user.globalRole as Role) ?? null,
        },
        id as CourseId,
      );
      return reply.send(result);
    });

    // 10. Delete Official Course (Draft / Generating / Review safe permanent deletion)
    app.delete<{
      Params: { id: string };
      Body: { confirmationName: string; deleteSourceDocuments?: boolean };
    }>("/content-studio/courses/:id", async (request, reply) => {
      const user = (request as unknown as { user: { userId: string; role: Role; globalRole?: Role | null } }).user;
      const { id } = request.params;
      const body = request.body || ({} as any);

      if (!body.confirmationName) {
        return reply.status(400).send({
          code: "bad_request",
          message: "تأیید نام دوره برای حذف الزامی است.",
        });
      }

      const result = await officialContentService.deleteOfficialCourse(
        {
          userId: asUserId(user.userId as unknown as import("@avana/domain").UUID),
          role: user.role,
          globalRole: (user.globalRole as Role) ?? null,
        },
        id as CourseId,
        {
          confirmationName: body.confirmationName,
          deleteSourceDocuments: Boolean(body.deleteSourceDocuments),
        },
      );
      return reply.send(result);
    });

    // 11. Explicit Course Stale Generation Reconciliation
    app.post<{ Params: { id: string } }>("/content-studio/courses/:id/reconcile", async (request, reply) => {
      const user = (request as unknown as { user: { userId: string; role: Role } }).user;
      const { id } = request.params;
      const result = await officialContentService.reconcileCourse(
        { userId: asUserId(user.userId as unknown as import("@avana/domain").UUID), role: user.role },
        id as CourseId,
      );
      return reply.send(result);
    });

    // 12. Explicit Global Generation Stale Reconciliation
    app.post("/generation/reconcile", async (request, reply) => {
      const user = (request as unknown as { user: { userId: string; role: Role } }).user;
      const result = await officialContentService.reconcileAllStale({
        userId: asUserId(user.userId as unknown as import("@avana/domain").UUID),
        role: user.role,
      });
      return reply.send(result);
    });

    // 13. Purge all generated content from a source document
    app.delete<{
      Params: { courseId: string; documentId: string };
    }>(
      "/courses/:courseId/documents/:documentId/generated-content",
      async (request, reply) => {
        const user = (request as unknown as { user: { userId: string; email: string; role: string; globalRole?: Role | null } }).user;
        const { courseId, documentId } = request.params;

        try {
          const result = await officialContentService.purgeGeneratedContentForDocument(
            {
              userId: asUserId(user.userId as unknown as import("@avana/domain").UUID),
              role: user.role as Role,
              globalRole: user.globalRole ?? null,
            },
            courseId as CourseId,
            documentId,
          );

          // Clean up BullMQ queue outside of DB transaction
          if (opts.generationQueue) {
            try {
              if (typeof (opts.generationQueue as any).removeJobsByDocument === "function") {
                await (opts.generationQueue as any).removeJobsByDocument(documentId);
              }
            } catch (err) {
              request.log.warn({ err, documentId }, "BullMQ queue job purge failed non-fatally");
            }
          }

          return reply.status(200).send(result);
        } catch (error: unknown) {
          if (error instanceof DomainError && error.code === "conflict") {
            return reply.status(409).send({
              code: "generation_active",
              message: error.message,
            });
          }
          throw error;
        }
      },
    );
  }

  if (courseDraftService) {
    // =========================================================================
    // Official Courses Draft, Preview, Validate, Publish & Release History
    // =========================================================================

    // 1. Get Active Draft Session and Changes
    app.get<{ Params: { id: string } }>("/content-studio/courses/:id/drafts", async (request, reply) => {
      const user = (request as unknown as { user: { userId: string; role: Role } }).user;
      const actor = { userId: asUserId(user.userId as unknown as import("@avana/domain").UUID), role: user.role };
      const courseId = parseCourseId(request.params.id);
      const session = await courseDraftService.getOrCreateActiveSession(actor, courseId);
      const changes = await courseDraftService.listChanges(actor, session.id);
      return reply.send({ session, changes });
    });

    // 2. Create or Get Active Draft Session
    app.post<{
      Params: { id: string };
      Body?: { source?: DraftSessionSource; title?: string };
    }>("/content-studio/courses/:id/drafts", async (request, reply) => {
      const user = (request as unknown as { user: { userId: string; role: Role } }).user;
      const actor = { userId: asUserId(user.userId as unknown as import("@avana/domain").UUID), role: user.role };
      const courseId = parseCourseId(request.params.id);
      const session = await courseDraftService.getOrCreateActiveSession(actor, courseId, request.body);
      return reply.status(201).send(session);
    });

    // 3. Record or Update Intended Change in Draft Session
    app.post<{
      Params: { id: string };
      Body: {
        entityType: DraftEntityType;
        entityId: string;
        parentEntityId?: string | null;
        action: DraftAction;
        sortOrder?: number | null;
        payload: DraftChangePayload;
      };
    }>("/content-studio/courses/:id/drafts/changes", async (request, reply) => {
      const user = (request as unknown as { user: { userId: string; role: Role } }).user;
      const actor = { userId: asUserId(user.userId as unknown as import("@avana/domain").UUID), role: user.role };
      const courseId = parseCourseId(request.params.id);
      const session = await courseDraftService.getOrCreateActiveSession(actor, courseId);
      const change = await courseDraftService.recordChange(actor, session.id, {
        entityType: request.body.entityType,
        entityId: request.body.entityId,
        parentId: request.body.parentEntityId ?? null,
        action: request.body.action,
        sortOrder: request.body.sortOrder ?? null,
        payload: request.body.payload,
      });
      return reply.send({ success: true, change });
    });

    // 4. Remove a Change from Draft Session
    app.delete<{
      Params: { id: string; changeId: string };
    }>("/content-studio/courses/:id/drafts/changes/:changeId", async (request, reply) => {
      const user = (request as unknown as { user: { userId: string; role: Role } }).user;
      const actor = { userId: asUserId(user.userId as unknown as import("@avana/domain").UUID), role: user.role };
      await courseDraftService.removeChange(actor, asCourseDraftChangeId(request.params.changeId as any));
      return reply.send({ success: true });
    });

    // 5. Discard Entire Draft Session
    app.post<{
      Params: { id: string };
      Body?: { sessionId?: string };
    }>("/content-studio/courses/:id/drafts/discard", async (request, reply) => {
      const user = (request as unknown as { user: { userId: string; role: Role } }).user;
      const actor = { userId: asUserId(user.userId as unknown as import("@avana/domain").UUID), role: user.role };
      const courseId = parseCourseId(request.params.id);
      const session = request.body?.sessionId
        ? await courseDraftService.getSession(actor, asCourseDraftSessionId(request.body.sessionId as any))
        : await courseDraftService.getOrCreateActiveSession(actor, courseId);
      await courseDraftService.discardSession(actor, session.id);
      return reply.send({ success: true, sessionId: session.id });
    });

    // 6. Validate Draft Session Readiness
    app.get<{
      Params: { id: string };
      Querystring?: { sessionId?: string };
    }>("/content-studio/courses/:id/drafts/validate", async (request, reply) => {
      const user = (request as unknown as { user: { userId: string; role: Role } }).user;
      const actor = { userId: asUserId(user.userId as unknown as import("@avana/domain").UUID), role: user.role };
      const courseId = parseCourseId(request.params.id);
      const session = request.query?.sessionId
        ? await courseDraftService.getSession(actor, asCourseDraftSessionId(request.query.sessionId as any))
        : await courseDraftService.getOrCreateActiveSession(actor, courseId);
      const report = await courseDraftService.validateSession(actor, session.id);
      return reply.send(report);
    });

    // 7. Get Preview Hierarchy with Draft Overlay
    app.get<{
      Params: { id: string };
      Querystring?: { sessionId?: string };
    }>("/content-studio/courses/:id/preview", async (request, reply) => {
      const user = (request as unknown as { user: { userId: string; role: Role } }).user;
      const actor = { userId: asUserId(user.userId as unknown as import("@avana/domain").UUID), role: user.role };
      const courseId = parseCourseId(request.params.id);
      const sessionId = request.query?.sessionId
        ? asCourseDraftSessionId(request.query.sessionId as any)
        : undefined;
      const preview = await courseDraftService.getPreviewHierarchy(actor, courseId, sessionId);
      return reply.send(preview);
    });

    // 8. Atomically Publish Draft Session
    app.post<{
      Params: { id: string };
      Body?: { sessionId?: string };
    }>("/content-studio/courses/:id/publish-draft", async (request, reply) => {
      const user = (request as unknown as { user: { userId: string; role: Role; globalRole?: Role | null } }).user;
      const actor = {
        userId: asUserId(user.userId as unknown as import("@avana/domain").UUID),
        role: user.role,
        globalRole: (user.globalRole as Role) ?? null,
      };
      const courseId = parseCourseId(request.params.id);
      const course = await opts.courseStore?.findById(courseId);
      if (!course || course.deletedAt) {
        throw new DomainError("not_found", "دوره یافت نشد.");
      }

      if (!courseDraftService.isAuthorizedToPublish(actor, course)) {
        throw new DomainError("forbidden", "دسترسی مدیریت یا مالکیت دوره جهت انتشار الزامی است.");
      }

      const session = request.body?.sessionId
        ? await courseDraftService.getSession(actor, asCourseDraftSessionId(request.body.sessionId as any))
        : await courseDraftService.getOrCreateActiveSession(actor, courseId);
      const result = await courseDraftService.publishDraftSession(actor, session.id);
      if (studyService) {
        const targetOrg = course.organizationId ?? (session as { organizationId?: OrganizationId }).organizationId;
        if (targetOrg) {
          studyService.invalidateTopicSummaryCache(targetOrg);
          studyService.invalidateFlashcardSummaryCache(targetOrg);
        }
      }
      return reply.send(result);
    });

    // 9. List Release History
    app.get<{
      Params: { id: string };
    }>("/content-studio/courses/:id/releases", async (request, reply) => {
      const user = (request as unknown as { user: { userId: string; role: Role; globalRole?: Role | null } }).user;
      const actor = {
        userId: asUserId(user.userId as unknown as import("@avana/domain").UUID),
        role: user.role,
        globalRole: (user.globalRole as Role) ?? null,
      };
      const courseId = parseCourseId(request.params.id);
      const releases = await courseDraftService.listReleases(actor, courseId);
      return reply.send({ releases });
    });

    // 10. Rollback to Prior Release Snapshot
    app.post<{
      Params: { id: string };
      Body: { targetVersion: number; reason?: string };
    }>("/content-studio/courses/:id/rollback", async (request, reply) => {
      const user = (request as unknown as { user: { userId: string; role: Role; globalRole?: Role | null } }).user;
      const actor = {
        userId: asUserId(user.userId as unknown as import("@avana/domain").UUID),
        role: user.role,
        globalRole: (user.globalRole as Role) ?? null,
      };
      const courseId = parseCourseId(request.params.id);
      const course = await opts.courseStore?.findById(courseId);
      if (!course || course.deletedAt) {
        throw new DomainError("not_found", "دوره یافت نشد.");
      }

      if (!courseDraftService.isAuthorizedToPublish(actor, course)) {
        throw new DomainError("forbidden", "دسترسی مدیریت یا مالکیت دوره جهت بازگردانی الزامی است.");
      }

      const result = await courseDraftService.rollbackRelease(
        actor,
        courseId,
        request.body.targetVersion,
        request.body.reason,
      );
      if (studyService) {
        const course = await opts.courseStore?.findById(courseId);
        if (course?.organizationId) {
          studyService.invalidateTopicSummaryCache(course.organizationId);
          studyService.invalidateFlashcardSummaryCache(course.organizationId);
        }
      }
      return reply.send(result);
    });
  }

  // =========================================================================
  // Community Content Packs Review & Moderation Endpoints
  // =========================================================================

  // 1. List Community Content Packs
  app.get("/content-packs", async (request, reply) => {
    if (!opts.contentPackStore) {
      return reply.status(500).send({
        code: "internal_error",
        message: "ContentPackStore not configured",
      });
    }
    const query = request.query as {
      page?: string;
      pageSize?: string;
      status?: string;
      search?: string;
    };
    const page = Math.max(1, query.page ? parseInt(query.page, 10) : 1);
    const pageSize = Math.max(
      1,
      Math.min(100, query.pageSize ? parseInt(query.pageSize, 10) : 20),
    );

    const { items, totalCount } = await opts.contentPackStore.listAll({
      status: query.status,
      search: query.search,
      page,
      limit: pageSize,
    });

    const enrichedItems = await Promise.all(
      items.map(async (pack) => {
        const creatorInfo = await opts.contentPackStore!.getCreatorPublicInfo(
          pack.creatorUserId,
        );
        let product = null;
        if (opts.commerceStore) {
          product = await opts.commerceStore.findProductByTarget(
            "content_pack",
            pack.id,
          );
        }
        return {
          id: pack.id,
          title: pack.title,
          description: pack.description,
          subject: pack.subject,
          status: pack.status,
          usageCount: pack.usageCount,
          creator: {
            id: creatorInfo?.id ?? (pack.creatorUserId as string) ?? "",
            name: creatorInfo?.name ?? "کاربر آوانا",
          },
          stats: {
            sessionCount: pack.metadata.sessionCount ?? 0,
            flashcardCount: pack.metadata.flashcardCount ?? 0,
            quizQuestionCount: pack.metadata.quizQuestionCount ?? 0,
            estimatedReadingMinutes:
              pack.metadata.estimatedReadingMinutes ?? 12,
          },
          accessType: pack.metadata.accessType ?? "paid",
          rejectionReason: pack.metadata.rejectionReason ?? null,
          reviewedAt: pack.metadata.reviewedAt ?? null,
          pricing: {
            is_free: pack.metadata.accessType === "free",
            price: product?.price ?? 0,
            currency: product?.currency ?? "toman",
            product_id: product?.id ?? null,
          },
          product: product
            ? {
                id: product.id,
                code: product.code,
                price: product.price,
                currency: product.currency,
                active: product.active,
              }
            : null,
          publishedAt: pack.publishedAt,
          createdAt: pack.createdAt,
          updatedAt: pack.updatedAt,
        };
      }),
    );

    const totalPages = Math.ceil(totalCount / pageSize) || 1;
    return reply.send({
      items: enrichedItems,
      totalCount,
      page,
      pageSize,
      totalPages,
      pagination: {
        page,
        limit: pageSize,
        total_count: totalCount,
        total_pages: totalPages,
      },
    });
  });

  // 2. Get Single Community Content Pack Detail for Review
  app.get<{ Params: { id: string } }>("/content-packs/:id", async (request, reply) => {
    if (!opts.contentPackStore) {
      return reply.status(500).send({
        code: "internal_error",
        message: "ContentPackStore not configured",
      });
    }
    const packId = asContentPackId(request.params.id as any);
    const pack = await opts.contentPackStore.findById(packId);
    if (!pack) {
      return reply.status(404).send({
        code: "not_found",
        message: "بسته آموزشی یافت نشد.",
      });
    }

    const [items, creatorInfo] = await Promise.all([
      opts.contentPackStore.findItemsByPackId(packId),
      opts.contentPackStore.getCreatorPublicInfo(pack.creatorUserId),
    ]);
    const preview = buildAdminContentPackPreview(items);

    let sourceDocument = null;
    if (
      pack.sourceDocumentId &&
      opts.adminStore &&
      typeof opts.adminStore.getDocument === "function"
    ) {
      try {
        const docRecord = await opts.adminStore.getDocument(pack.sourceDocumentId);
        if (docRecord) {
          sourceDocument = {
            id: docRecord.id,
            originalName: docRecord.originalName,
            mimeType: docRecord.mimeType,
            sizeBytes: docRecord.sizeBytes,
            status: docRecord.status,
            createdAt: docRecord.createdAt,
            downloadUrl: `/v1/admin/documents/${docRecord.id}/download`,
          };
        }
      } catch {
        // non-blocking fallback
      }
    }

    let product = null;
    if (opts.commerceStore) {
      product = await opts.commerceStore.findProductByTarget(
        "content_pack",
        pack.id,
      );
    }

    return reply.send({
      pack: {
        id: pack.id,
        title: pack.title,
        description: pack.description,
        subject: pack.subject,
        status: pack.status,
        usageCount: pack.usageCount,
        sourceDocumentId: pack.sourceDocumentId,
        creator: {
          id: creatorInfo?.id ?? (pack.creatorUserId as string) ?? "",
          name: creatorInfo?.name ?? "کاربر آوانا",
        },
        stats: {
          sessionCount: pack.metadata.sessionCount ?? 0,
          flashcardCount: pack.metadata.flashcardCount ?? 0,
          quizQuestionCount: pack.metadata.quizQuestionCount ?? 0,
          estimatedReadingMinutes:
            pack.metadata.estimatedReadingMinutes ?? 12,
        },
        accessType: pack.metadata.accessType ?? "paid",
        rejectionReason: pack.metadata.rejectionReason ?? null,
        reviewedAt: pack.metadata.reviewedAt ?? null,
        pricing: {
          is_free: pack.metadata.accessType === "free",
          price: product?.price ?? 0,
          currency: product?.currency ?? "toman",
          product_id: product?.id ?? null,
        },
        publishedAt: pack.publishedAt,
        createdAt: pack.createdAt,
        updatedAt: pack.updatedAt,
      },
      preview,
      sourceDocument,
      itemsCount: items.length,
      product: product
        ? {
            id: product.id,
            code: product.code,
            price: product.price,
            currency: product.currency,
            active: product.active,
          }
        : null,
    });
  });

  // 3. Approve Community Content Pack (Set accessType and price)
  app.post<{
    Params: { id: string };
    Body: { accessType: "free" | "paid"; price?: number };
  }>("/content-packs/:id/approve", async (request, reply) => {
    if (!opts.contentPackStore) {
      return reply.status(500).send({
        code: "internal_error",
        message: "ContentPackStore not configured",
      });
    }
    const user = (request as unknown as { user: { userId: string; role: Role } }).user;
    const packId = asContentPackId(request.params.id as any);
    const pack = await opts.contentPackStore.findById(packId);
    if (!pack) {
      return reply.status(404).send({
        code: "not_found",
        message: "بسته آموزشی یافت نشد.",
      });
    }

    const body = request.body || ({} as any);
    const accessType = body.accessType;
    if (accessType !== "free" && accessType !== "paid") {
      return reply.status(400).send({
        code: "bad_request",
        message: "نوع دسترسی (accessType) باید 'free' یا 'paid' باشد.",
      });
    }

    let activeProductRecord: any = null;

    if (accessType === "paid") {
      if (
        typeof body.price !== "number" ||
        !Number.isInteger(body.price) ||
        body.price <= 0
      ) {
        return reply.status(400).send({
          code: "bad_request",
          message:
            "برای بسته آموزشی پولی، قیمت معتبر به تومان الزامی است (بزرگتر از صفر).",
        });
      }

      if (opts.commerceStore) {
        const existingProduct = await opts.commerceStore.findProductByTarget(
          "content_pack",
          pack.id,
        );
        if (existingProduct) {
          activeProductRecord = await opts.commerceStore.updateProduct(
            existingProduct.id,
            {
              price: body.price,
              currency: "toman",
              active: true,
              title: pack.title,
              description: pack.description,
            },
          );
        } else {
          activeProductRecord = await opts.commerceStore.createProduct({
            id: asProductId(randomUUID()),
            code: `content_pack_${pack.id}`,
            type: "content_pack",
            title: pack.title,
            description: pack.description,
            price: body.price,
            currency: "toman",
            targetType: "content_pack",
            targetId: pack.id,
            durationDays: null,
            active: true,
            metadata: { contentPackId: pack.id },
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            deletedAt: null,
          });
        }
      }
    } else {
      // accessType === "free"
      if (opts.commerceStore) {
        const existingProduct = await opts.commerceStore.findProductByTarget(
          "content_pack",
          pack.id,
        );
        if (existingProduct) {
          await opts.commerceStore.updateProduct(existingProduct.id, {
            active: false,
          });
        }
      }
    }

    const now = new Date().toISOString();
    const updatedMetadata = {
      ...pack.metadata,
      accessType,
      rejectionReason: null,
      reviewedAt: now,
      reviewedByUserId: user.userId,
    };

    const updatedPack = await opts.contentPackStore.updateStatus(
      pack.id,
      "published",
      updatedMetadata,
      now,
    );

    if (opts.auditService) {
      await opts.auditService.emit([
        {
          actorId: asUserId(user.userId as any),
          organizationId: pack.organizationId,
          action: "content_pack.approved",
          entityType: "content_pack",
          entityId: pack.id,
          createdAt: now,
          details: {
            accessType,
            price: accessType === "paid" ? body.price : 0,
            productId: activeProductRecord?.id ?? null,
          },
        },
      ]);
    }

    return reply.send({
      success: true,
      pack: updatedPack,
      product: activeProductRecord,
    });
  });

  // 4. Reject Community Content Pack
  app.post<{
    Params: { id: string };
    Body: { reason?: string };
  }>("/content-packs/:id/reject", async (request, reply) => {
    if (!opts.contentPackStore) {
      return reply.status(500).send({
        code: "internal_error",
        message: "ContentPackStore not configured",
      });
    }
    const user = (request as unknown as { user: { userId: string; role: Role } }).user;
    const packId = asContentPackId(request.params.id as any);
    const pack = await opts.contentPackStore.findById(packId);
    if (!pack) {
      return reply.status(404).send({
        code: "not_found",
        message: "بسته آموزشی یافت نشد.",
      });
    }

    const body = request.body || {};

    if (opts.commerceStore) {
      const existingProduct = await opts.commerceStore.findProductByTarget(
        "content_pack",
        pack.id,
      );
      if (existingProduct) {
        await opts.commerceStore.updateProduct(existingProduct.id, {
          active: false,
        });
      }
    }

    const now = new Date().toISOString();
    const updatedMetadata = {
      ...pack.metadata,
      rejectionReason: body.reason?.trim() || null,
      reviewedAt: now,
      reviewedByUserId: user.userId,
    };

    const updatedPack = await opts.contentPackStore.updateStatus(
      pack.id,
      "rejected",
      updatedMetadata,
    );

    if (opts.auditService) {
      await opts.auditService.emit([
        {
          actorId: asUserId(user.userId as any),
          organizationId: pack.organizationId,
          action: "content_pack.rejected",
          entityType: "content_pack",
          entityId: pack.id,
          createdAt: now,
          details: {
            reason: body.reason?.trim() || null,
          },
        },
      ]);
    }

    return reply.send({
      success: true,
      pack: updatedPack,
    });
  });

  // =========================================================================
  // Community Course Submissions Review & Moderation Endpoints
  // =========================================================================

  // 1. List Community Course Submissions
  app.get("/course-submissions", async (request, reply) => {
    if (!opts.coursePublicationStore) {
      return reply.status(500).send({
        code: "internal_error",
        message: "CoursePublicationStore not configured",
      });
    }
    const query = request.query as {
      page?: string;
      pageSize?: string;
      status?: string;
      search?: string;
      courseId?: string;
    };
    const page = Math.max(1, query.page ? parseInt(query.page, 10) : 1);
    const pageSize = Math.max(
      1,
      Math.min(100, query.pageSize ? parseInt(query.pageSize, 10) : 20),
    );

    const { items, totalCount } = await opts.coursePublicationStore.listAll({
      status: query.status,
      search: query.search,
      courseId: query.courseId,
      page,
      limit: pageSize,
    });

    const enrichedItems = await Promise.all(
      items.map(async (pub) => {
        let creatorInfo = null;
        if (opts.contentPackStore && typeof opts.contentPackStore.getCreatorPublicInfo === "function") {
          creatorInfo = await opts.contentPackStore.getCreatorPublicInfo(
            pub.creatorUserId,
          );
        }
        let product = null;
        if (opts.commerceStore) {
          product = await opts.commerceStore.findProductByTarget(
            "course_publication",
            pub.id,
          );
          if (!product) {
            product = await opts.commerceStore.findProductByTarget(
              "course",
              pub.courseId,
            );
          }
        }
        return {
          id: pub.id,
          courseId: pub.courseId,
          version: pub.version,
          title: pub.title,
          description: pub.description,
          subject: pub.subject,
          status: pub.status,
          creator: {
            id: creatorInfo?.id ?? (pub.creatorUserId as string) ?? "",
            name: creatorInfo?.name ?? "کاربر آوانا",
          },
          stats: pub.snapshot.stats || {
            chaptersCount: pub.snapshot.chapters.length,
            modulesCount: 0,
            lessonsCount: 0,
            flashcardsCount: 0,
            quizQuestionsCount: 0,
            estimatedMinutes: 0,
          },
          accessType: pub.metadata?.accessType ?? "paid",
          rejectionReason: pub.metadata?.rejectionReason ?? null,
          reviewNotes: (pub.metadata?.reviewNotes as string) ?? null,
          isUpdate: Boolean(pub.metadata?.isUpdate || pub.version > 1),
          baseVersion:
            pub.metadata?.baseVersion ??
            (pub.version > 1 ? pub.version - 1 : null),
          diffSummary: pub.metadata?.diffSummary ?? null,
          reviewedAt: pub.metadata?.reviewedAt ?? null,
          pricing: {
            is_free: pub.metadata?.accessType === "free",
            price: product?.price ?? 0,
            currency: product?.currency ?? "toman",
            product_id: product?.id ?? null,
          },
          product: product
            ? {
                id: product.id,
                code: product.code,
                price: product.price,
                currency: product.currency,
                active: product.active,
              }
            : null,
          publishedAt: pub.publishedAt,
          submittedAt: pub.createdAt,
          createdAt: pub.createdAt,
          updatedAt: pub.updatedAt,
        };
      }),
    );

    const totalPages = Math.ceil(totalCount / pageSize) || 1;
    return reply.send({
      items: enrichedItems,
      totalCount,
      page,
      pageSize,
      totalPages,
      pagination: {
        page,
        limit: pageSize,
        total_count: totalCount,
        total_pages: totalPages,
      },
    });
  });

  // 2. Get Single Community Course Submission Detail for Review
  app.get<{ Params: { id: string } }>("/course-submissions/:id", async (request, reply) => {
    if (!opts.coursePublicationStore) {
      return reply.status(500).send({
        code: "internal_error",
        message: "CoursePublicationStore not configured",
      });
    }
    const pubId = asCoursePublicationId(request.params.id as any);
    const pub = await opts.coursePublicationStore.findById(pubId);
    if (!pub) {
      return reply.status(404).send({
        code: "not_found",
        message: "درخواست انتشار دوره یافت نشد.",
      });
    }

    let creatorInfo = null;
    if (opts.contentPackStore && typeof opts.contentPackStore.getCreatorPublicInfo === "function") {
      creatorInfo = await opts.contentPackStore.getCreatorPublicInfo(pub.creatorUserId);
    }

    let product = null;
    if (opts.commerceStore) {
      product = await opts.commerceStore.findProductByTarget(
        "course_publication",
        pub.id,
      );
      if (!product) {
        product = await opts.commerceStore.findProductByTarget(
          "course",
          pub.courseId,
        );
      }
    }

    let basePublication = null;
    const isUpdate = Boolean(pub.metadata?.isUpdate || pub.version > 1);
    if (pub.metadata?.basePublicationId) {
      basePublication =
        (await opts.coursePublicationStore.findById(
          asCoursePublicationId(pub.metadata.basePublicationId as any),
        )) ?? null;
    } else if (isUpdate) {
      basePublication =
        (await opts.coursePublicationStore.findPublishedByCourse(
          pub.courseId,
        )) ?? null;
    }

    return reply.send({
      publication: {
        id: pub.id,
        courseId: pub.courseId,
        version: pub.version,
        title: pub.title,
        description: pub.description,
        subject: pub.subject,
        status: pub.status,
        creator: {
          id: creatorInfo?.id ?? (pub.creatorUserId as string) ?? "",
          name: creatorInfo?.name ?? "کاربر آوانا",
        },
        stats: pub.snapshot.stats,
        accessType: pub.metadata.accessType ?? "paid",
        rejectionReason: pub.metadata.rejectionReason ?? null,
        reviewNotes: (pub.metadata.reviewNotes as string) ?? null,
        isUpdate,
        baseVersion:
          pub.metadata.baseVersion ?? (pub.version > 1 ? pub.version - 1 : null),
        diffSummary: pub.metadata.diffSummary ?? null,
        reviewedAt: pub.metadata.reviewedAt ?? null,
        pricing: {
          is_free: pub.metadata.accessType === "free",
          price: product?.price ?? 0,
          currency: product?.currency ?? "toman",
          product_id: product?.id ?? null,
        },
        publishedAt: pub.publishedAt,
        submittedAt: pub.createdAt,
        createdAt: pub.createdAt,
        updatedAt: pub.updatedAt,
      },
      snapshot: pub.snapshot,
      basePublication,
      product: product
        ? {
            id: product.id,
            code: product.code,
            price: product.price,
            currency: product.currency,
            active: product.active,
          }
        : null,
    });
  });

  // 3. Approve Course Submission (Set accessType and price in Tomans)
  app.post<{
    Params: { id: string };
    Body: {
      accessType: "free" | "paid";
      price?: number;
      priceTomans?: number;
      reviewNotes?: string;
    };
  }>("/course-submissions/:id/approve", async (request, reply) => {
    if (!opts.coursePublicationStore) {
      return reply.status(500).send({
        code: "internal_error",
        message: "CoursePublicationStore not configured",
      });
    }
    const user = (
      request as unknown as {
        user: { userId: string; role: Role; globalRole?: Role };
      }
    ).user;
    const effectiveRole = user.globalRole || user.role;
    if (effectiveRole === "content_worker") {
      return reply.status(403).send({
        code: "forbidden",
        message:
          "کاربر با نقش محتواکار (content_worker) مجاز به تأیید دوره نیست.",
      });
    }

    const pubId = asCoursePublicationId(request.params.id as any);
    const pub = await opts.coursePublicationStore.findById(pubId);
    if (!pub) {
      return reply.status(404).send({
        code: "not_found",
        message: "درخواست انتشار دوره یافت نشد.",
      });
    }

    if (pub.status !== "pending_review" && pub.status !== "published") {
      return reply.status(400).send({
        code: "bad_request",
        message: `امکان بررسی و تأیید این درخواست وجود ندارد؛ وضعیت فعلی درخواست "${pub.status}" است.`,
      });
    }

    if (opts.courseStore) {
      const liveCourse = await opts.courseStore.findById(pub.courseId);
      if (liveCourse && liveCourse.status === "unpublished") {
        return reply.status(409).send({
          code: "conflict",
          message: "این دوره از حالت انتشار خارج شده است و درخواست‌های قبلی آن بی‌اعتبار هستند.",
        });
      }
    }

    const isUpdate = Boolean(
      pub.metadata?.isUpdate ||
      (pub.metadata?.baseVersion && pub.metadata.baseVersion >= 1),
    );

    // Version conflict validation for updates
    if (isUpdate && opts.courseStore) {
      const liveCourse = await opts.courseStore.findById(pub.courseId);
      const expectedBase = pub.metadata?.baseVersion ?? (pub.version - 1);
      if (liveCourse && liveCourse.version && liveCourse.version > expectedBase) {
        return reply.status(409).send({
          code: "conflict",
          message: `تضاد نسخه: نسخه زنده دوره (${liveCourse.version}) با نسخه پایه این درخواست (${expectedBase}) تطابق ندارد.`,
        });
      }
    }

    const body = request.body || ({} as any);
    const accessType = body.accessType;
    if (accessType !== "free" && accessType !== "paid") {
      return reply.status(400).send({
        code: "bad_request",
        message: "نوع دسترسی (accessType) باید 'free' یا 'paid' باشد.",
      });
    }

    let activeProductRecord: any = null;
    const priceTomans = (body as any).priceTomans ?? (body as any).price;

    if (accessType === "paid") {
      if (
        typeof priceTomans !== "number" ||
        !Number.isInteger(priceTomans) ||
        priceTomans <= 0
      ) {
        return reply.status(400).send({
          code: "bad_request",
          message:
            "برای دوره آموزشی پولی، قیمت معتبر به تومان الزامی است (بزرگتر از صفر).",
        });
      }

      if (opts.commerceStore) {
        const existingProduct = await opts.commerceStore.findProductByTarget(
          "course_publication",
          pub.id,
        );
        if (existingProduct) {
          activeProductRecord = await opts.commerceStore.updateProduct(
            existingProduct.id,
            {
              price: priceTomans,
              currency: "toman",
              active: true,
              title: pub.title,
              description: pub.description,
            },
          );
        } else {
          activeProductRecord = await opts.commerceStore.createProduct({
            id: asProductId(randomUUID()),
            code: `course_pub_${pub.id}`,
            type: "course",
            title: pub.title,
            description: pub.description,
            price: priceTomans,
            currency: "toman",
            targetType: "course_publication",
            targetId: pub.id,
            durationDays: null,
            active: true,
            metadata: { coursePublicationId: pub.id, courseId: pub.courseId },
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            deletedAt: null,
          });
        }
      }
    } else {
      // accessType === "free"
      if (opts.commerceStore) {
        const existingProduct = await opts.commerceStore.findProductByTarget(
          "course_publication",
          pub.id,
        );
        if (existingProduct) {
          await opts.commerceStore.updateProduct(existingProduct.id, {
            active: false,
          });
        }
      }
    }

    const now = new Date().toISOString();
    const updatedMetadata = {
      ...pub.metadata,
      ...(body.reviewNotes ? { reviewNotes: body.reviewNotes } : {}),
      accessType,
      rejectionReason: null,
      reviewedAt: now,
      reviewedByUserId: user.userId,
    };

    const updatedPub = await opts.coursePublicationStore.updateStatus(
      pub.id,
      "published",
      updatedMetadata,
      now,
    );

    if (opts.courseStore) {
      try {
        const c = await opts.courseStore.findById(pub.courseId);
        if (c) {
          await opts.courseStore.update({
            ...c,
            name: pub.title || c.name,
            description:
              pub.description !== undefined ? pub.description : c.description,
            subject: pub.subject !== undefined ? pub.subject : c.subject,
            version: pub.version,
            status: "published",
            updatedAt: now,
          });
        }
      } catch {
        // Non-blocking
      }
    }

    // Materialize/activate approved draft lessons belonging to this course
    const effectiveLessonStore =
      opts.lessonStore ?? (opts.adminStore as any)?.learningStores?.lessonStore;
    const effectiveModuleStore =
      opts.moduleStore ?? (opts.adminStore as any)?.learningStores?.moduleStore;

    if (effectiveLessonStore && effectiveModuleStore) {
      try {
        const approvedLessonIds = new Set(
          pub.snapshot?.chapters?.flatMap((ch: any) =>
            ch.lessons.map((l: any) => l.id),
          ) ?? [],
        );
        const courseModules = await effectiveModuleStore.listByCourse(
          pub.courseId,
        );
        const moduleIds = courseModules.map((m: any) => m.id);
        if (moduleIds.length > 0) {
          const courseLessons =
            await effectiveLessonStore.listByModules(moduleIds);
          for (const l of courseLessons) {
            if (
              approvedLessonIds.has(l.id) &&
              l.publicationStatus === "draft" &&
              !l.deletedAt
            ) {
              await effectiveLessonStore.update({
                ...l,
                publicationStatus: "published",
                updatedAt: now,
              });
            }
          }
        }
      } catch {
        // Non-blocking
      }
    }

    if (opts.auditService) {
      await opts.auditService.emit([
        {
          actorId: asUserId(user.userId as any),
          organizationId: pub.organizationId,
          action: "course_publication.approved",
          entityType: "course_publication",
          entityId: pub.id,
          createdAt: now,
          details: {
            isUpdate,
            accessType,
            price: accessType === "paid" ? priceTomans : 0,
            productId: activeProductRecord?.id ?? null,
            courseId: pub.courseId,
            version: pub.version,
          },
        },
      ]);
    }

    if (opts.notificationService && pub.creatorUserId) {
      try {
        await opts.notificationService.createForUser(pub.creatorUserId, {
          type: "course_published",
          title: isUpdate ? "انتشار نسخه جدید دوره" : "انتشار دوره در کتابخانه",
          message: isUpdate
            ? `نسخه جدید دوره «${pub.title}» (نسخه ${pub.version}) با موفقیت بررسی و در کتابخانه عمومی آوانا منتشر شد.`
            : `دوره «${pub.title}» با موفقیت بررسی و در کتابخانه عمومی آوانا منتشر شد.`,
          actionUrl: `/courses/${pub.courseId}`,
        });
      } catch {
        // Non-blocking notification
      }
    }

    return reply.send({
      success: true,
      status: updatedPub.status,
      id: updatedPub.id,
      publication: updatedPub,
      accessType,
      priceTomans: accessType === "paid" ? priceTomans : 0,
      productId: activeProductRecord?.id ?? null,
      product: activeProductRecord,
    });
  });

  // 4. Reject Community Course Submission
  app.post<{
    Params: { id: string };
    Body: { reason?: string; rejectionReason?: string };
  }>("/course-submissions/:id/reject", async (request, reply) => {
    if (!opts.coursePublicationStore) {
      return reply.status(500).send({
        code: "internal_error",
        message: "CoursePublicationStore not configured",
      });
    }
    const user = (
      request as unknown as {
        user: { userId: string; role: Role; globalRole?: Role };
      }
    ).user;
    const effectiveRole = user.globalRole || user.role;
    if (effectiveRole === "content_worker") {
      return reply.status(403).send({
        code: "forbidden",
        message:
          "کاربر با نقش محتواکار (content_worker) مجاز به رد درخواست نیست.",
      });
    }

    const pubId = asCoursePublicationId(request.params.id as any);
    const pub = await opts.coursePublicationStore.findById(pubId);
    if (!pub) {
      return reply.status(404).send({
        code: "not_found",
        message: "درخواست انتشار دوره یافت نشد.",
      });
    }

    if (pub.status !== "pending_review") {
      return reply.status(400).send({
        code: "bad_request",
        message: `امکان رد این درخواست وجود ندارد؛ وضعیت فعلی درخواست "${pub.status}" است.`,
      });
    }

    const isUpdate = Boolean(
      pub.metadata?.isUpdate ||
      (pub.metadata?.baseVersion && pub.metadata.baseVersion >= 1),
    );
    const body = request.body || {};

    // Only deactivate product if it's the initial publication
    if (!isUpdate && opts.commerceStore) {
      const existingProduct = await opts.commerceStore.findProductByTarget(
        "course_publication",
        pub.id,
      );
      if (existingProduct) {
        await opts.commerceStore.updateProduct(existingProduct.id, {
          active: false,
        });
      }
    }

    const reason =
      ((body as any).rejectionReason ?? (body as any).reason)?.trim() || null;
    const now = new Date().toISOString();
    const updatedMetadata = {
      ...pub.metadata,
      rejectionReason: reason,
      reviewedAt: now,
      reviewedByUserId: user.userId,
    };

    const updatedPub = await opts.coursePublicationStore.updateStatus(
      pub.id,
      "rejected",
      updatedMetadata,
    );

    // CRITICAL INVARIANT: If the course was already published (isUpdate = true),
    // DO NOT revert course status to draft! The live course remains published for learners.
    if (!isUpdate && opts.courseStore) {
      try {
        const c = await opts.courseStore.findById(pub.courseId);
        if (c) {
          await opts.courseStore.update({
            ...c,
            status: "draft",
            updatedAt: now,
          });
        }
      } catch {
        // Non-blocking
      }
    }

    if (opts.auditService) {
      await opts.auditService.emit([
        {
          actorId: asUserId(user.userId as any),
          organizationId: pub.organizationId,
          action: "course_publication.rejected",
          entityType: "course_publication",
          entityId: pub.id,
          createdAt: now,
          details: {
            reason: body.reason?.trim() || null,
            courseId: pub.courseId,
            version: pub.version,
            isUpdate,
          },
        },
      ]);
    }

    if (opts.notificationService && pub.creatorUserId) {
      try {
        await opts.notificationService.createForUser(pub.creatorUserId, {
          type: "course_rejected",
          title: isUpdate ? "رد درخواست به‌روزرسانی دوره" : "رد درخواست انتشار دوره",
          message: isUpdate
            ? `درخواست به‌روزرسانی دوره «${pub.title}» (نسخه ${pub.version}) مورد تأیید قرار نگرفت.${reason ? ` علت: ${reason}` : ""}`
            : `درخواست انتشار دوره «${pub.title}» مورد تأیید قرار نگرفت.${reason ? ` علت: ${reason}` : ""}`,
          actionUrl: `/courses/${pub.courseId}`,
        });
      } catch {
        // Non-blocking notification
      }
    }

    return reply.send({
      success: true,
      status: updatedPub.status,
      id: updatedPub.id,
      publication: updatedPub,
      rejectionReason: reason,
    });
  });

  // 5. Request Changes on Community Course Submission
  app.post<{
    Params: { id: string };
    Body: { notes?: string; reviewNotes?: string; reason?: string };
  }>("/course-submissions/:id/request-changes", async (request, reply) => {
    if (!opts.coursePublicationStore) {
      return reply.status(500).send({
        code: "internal_error",
        message: "CoursePublicationStore not configured",
      });
    }
    const user = (
      request as unknown as {
        user: { userId: string; role: Role; globalRole?: Role };
      }
    ).user;
    const effectiveRole = user.globalRole || user.role;
    if (effectiveRole === "content_worker") {
      return reply.status(403).send({
        code: "forbidden",
        message:
          "کاربر با نقش محتواکار (content_worker) مجاز به درخواست اصلاح دوره نیست.",
      });
    }

    const pubId = asCoursePublicationId(request.params.id as any);
    const pub = await opts.coursePublicationStore.findById(pubId);
    if (!pub) {
      return reply.status(404).send({
        code: "not_found",
        message: "درخواست انتشار دوره یافت نشد.",
      });
    }

    if (pub.status !== "pending_review") {
      return reply.status(400).send({
        code: "bad_request",
        message: `امکان درخواست تغییرات برای این درخواست وجود ندارد؛ وضعیت فعلی درخواست "${pub.status}" است.`,
      });
    }

    const body = request.body || {};
    const notes =
      ((body as any).reviewNotes ?? (body as any).notes ?? (body as any).reason)?.trim() || "";

    if (!notes) {
      return reply.status(400).send({
        code: "bad_request",
        message: "توضیحات و نکات اصلاحی ادمین الزامی است.",
      });
    }

    const now = new Date().toISOString();
    const updatedMetadata = {
      ...pub.metadata,
      reviewNotes: notes,
      reviewedAt: now,
      reviewedByUserId: user.userId,
    };

    const updatedPub = await opts.coursePublicationStore.updateStatus(
      pub.id,
      "changes_requested",
      updatedMetadata,
    );

    if (opts.auditService) {
      await opts.auditService.emit([
        {
          actorId: asUserId(user.userId as any),
          organizationId: pub.organizationId,
          action: "course_publication.changes_requested",
          entityType: "course_publication",
          entityId: pub.id,
          createdAt: now,
          details: {
            notes,
            courseId: pub.courseId,
            version: pub.version,
          },
        },
      ]);
    }

    if (opts.notificationService && pub.creatorUserId) {
      try {
        await opts.notificationService.createForUser(pub.creatorUserId, {
          type: "course_changes_requested",
          title: "درخواست اصلاح محتوای دوره",
          message: `درخواست انتشار دوره «${pub.title}» نیازمند اصلاحاتی است: ${notes}`,
          actionUrl: `/courses/${pub.courseId}`,
        });
      } catch {
        // Non-blocking notification
      }
    }

    return reply.send({
      success: true,
      status: updatedPub.status,
      id: updatedPub.id,
      publication: updatedPub,
      reviewNotes: notes,
    });
  });

  // -------------------------------------------------------------------------
  // Device & Single-Session Admin Management
  // -------------------------------------------------------------------------

  app.get("/users/:userId/devices", async (request, reply) => {
    const { userId } = request.params as { userId: string };
    const targetUser = await userStore.findById(userId as any);
    if (!targetUser) {
      throw new DomainError("not_found", "کاربر مورد نظر یافت نشد.");
    }

    const devices = opts.deviceService
      ? await opts.deviceService.listUserDevices(userId as any)
      : [];

    let subscriptionStatus = "inactive";
    if (opts.commerceStore) {
      const activeSub = await opts.commerceStore.findActiveSubscription(
        userId as any,
        new Date(),
      );
      if (activeSub) {
        subscriptionStatus = activeSub.status || "active";
      }
    }

    return reply.send({
      userId: targetUser.id,
      email: targetUser.email,
      name: targetUser.name,
      subscriptionStatus,
      devices: devices.map((d) => ({
        id: d.id,
        deviceId: d.deviceId,
        deviceType: d.deviceType,
        deviceName: d.deviceName,
        userAgent: d.userAgent,
        lastIp: d.lastIp,
        firstSeenAt: d.firstSeenAt,
        lastSeenAt: d.lastSeenAt,
        registrationStatus: d.revokedAt ? "revoked" : "active",
        revokedAt: d.revokedAt,
      })),
    });
  });

  app.get("/users/:userId/auth-attempts", async (request, reply) => {
    const { userId } = request.params as { userId: string };
    const targetUser = await userStore.findById(userId as any);
    if (!targetUser) {
      throw new DomainError("not_found", "کاربر مورد نظر یافت نشد.");
    }

    const attempts = opts.deviceService
      ? await opts.deviceService.listUserAttempts(userId as any, 50)
      : [];

    return reply.send({
      userId: targetUser.id,
      attempts,
    });
  });

  app.post("/users/:userId/reset-devices", async (request, reply) => {
    const { userId } = request.params as { userId: string };
    const reqUser = (request as any).user as { userId: string };
    const targetUser = await userStore.findById(userId as any);
    if (!targetUser) {
      throw new DomainError("not_found", "کاربر مورد نظر یافت نشد.");
    }

    let revokedDevicesCount = 0;
    if (opts.deviceService) {
      revokedDevicesCount = await opts.deviceService.resetUserDevices(
        userId as any,
      );
    }

    // Revoke all active sessions for target user
    await sessionService.revokeAllUserSessions(userId as any, "admin_reset");

    if (opts.auditService) {
      await opts.auditService.emit([
        {
          actorId: asUserId(reqUser.userId as any),
          organizationId: asOrganizationId(
            "00000000-0000-0000-0000-000000000000" as any,
          ),
          action: "admin.reset_user_devices",
          entityType: "user",
          entityId: targetUser.id,
          createdAt: new Date().toISOString(),
          details: {
            admin_user_id: reqUser.userId,
            target_user_id: targetUser.id,
            revokedDevicesCount,
            timestamp: new Date().toISOString(),
          },
        },
      ]);
    }

    return reply.send({
      success: true,
      message: "دستگاه‌ها و نشست‌های کاربر با موفقیت بازنشانی شدند.",
      revokedDevicesCount,
    });
  });

  // ---------------------------------------------------------------------------
  // Content Problem Reports Management (Lesson Issues)
  // ---------------------------------------------------------------------------

  const VALID_REPORT_STATUSES: readonly string[] = [
    "pending",
    "in_review",
    "resolved",
    "dismissed",
  ];

  app.get("/content-reports", async (request, reply) => {
    const query = (request.query || {}) as {
      page?: string;
      pageSize?: string;
      status?: string;
      category?: string;
      courseId?: string;
      lessonId?: string;
    };

    const page = Math.max(1, parseInt(query.page || "1", 10) || 1);
    const pageSize = Math.max(
      1,
      Math.min(100, parseInt(query.pageSize || "20", 10) || 20),
    );

    const result = await contentReportStore.list({
      page,
      pageSize,
      status: query.status?.trim() || undefined,
      category: query.category?.trim() || undefined,
      courseId: query.courseId?.trim() ? (query.courseId.trim() as CourseId) : undefined,
      lessonId: query.lessonId?.trim() ? (query.lessonId.trim() as LessonId) : undefined,
    });

    return reply.send(result);
  });

  app.get("/content-reports/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const report = await contentReportStore.findById(id);
    if (!report) {
      throw new DomainError("not_found", "گزارش مورد نظر یافت نشد.");
    }
    return reply.send(report);
  });

  app.patch("/content-reports/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body || {}) as { status?: string };

    if (!body.status || !VALID_REPORT_STATUSES.includes(body.status)) {
      throw new DomainError(
        "bad_request",
        `وضعیت نامعتبر است. وضعیت‌های مجاز: ${VALID_REPORT_STATUSES.join(", ")}`,
      );
    }

    const currentReport = await contentReportStore.findById(id);
    if (!currentReport) {
      throw new DomainError("not_found", "گزارش مورد نظر یافت نشد.");
    }

    const oldStatus = currentReport.status;
    const newStatus = body.status;

    let updated = currentReport;
    if (oldStatus !== newStatus) {
      const updateResult = await contentReportStore.updateStatus(id, newStatus);
      if (!updateResult) {
        throw new DomainError("not_found", "گزارش مورد نظر یافت نشد.");
      }

      const refetched = await contentReportStore.findById(id);
      if (refetched) {
        updated = refetched;
      }

      // Send notification to the report author (currentReport.userId)
      if (opts.notificationService && currentReport.userId) {
        try {
          await opts.notificationService.notifyContentReportStatus(
            currentReport.userId as UserId,
            {
              reportId: id,
              lessonId: currentReport.lessonId,
              courseId: currentReport.courseId,
              lessonTitle: currentReport.lessonTitle,
              oldStatus,
              newStatus,
            },
          );
        } catch (notifErr) {
          request.log.error(
            notifErr,
            "Failed to send content report status notification",
          );
        }
      }

      // Emit audit event for content report status transition
      if (opts.auditService) {
        const reqUser = (request as unknown as { user?: { userId: string } }).user;
        const actorId = reqUser?.userId ? asUserId(reqUser.userId as any) : (currentReport.userId as UserId);
        try {
          await opts.auditService.emit([
            auditContentReportStatusChanged(
              actorId,
              id,
              oldStatus,
              newStatus,
              currentReport.lessonId,
              currentReport.courseId,
            ),
          ]);
        } catch (auditErr) {
          request.log.error(
            auditErr,
            "Failed to emit audit event for content report status change",
          );
        }
      }
    }

    return reply.send(updated);
  });
};

