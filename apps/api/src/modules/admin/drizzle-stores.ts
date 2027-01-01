import { count, eq, ne, sql, gte, lte, gt, ilike, or, desc, asc, isNull, isNotNull, and, inArray, notInArray, type SQL } from "drizzle-orm";
import type { DbClient } from "@avana/database/client";
import { randomUUID } from "node:crypto";
import {
  users,
  courses,
  subCourseGroups,
  modules,
  lessons,
  flashcards,
  quizzes,
  documents,
  generationJobs,
  generationJobSources,
  documentGenerationProgress,
  quizQuestions,
  auditLogs,
  generatedContents,
  organizations,
  organizationMemberships,
  products,
  orders,
  payments,
  userSubscriptions,
  userEntitlements,
  contentPacks,
  systemConfigurations,
  classrooms,
  classroomMembers,
  teacherExams,
  teacherExamQuestions,
  teacherExamAttempts,
  coursePublications,
  wallets,
  walletTransactions,
  courseReleases,
  feedbacks,
  courseSlugRedirects,
  protectedPackLicenses,
} from "@avana/database/schema";
import { DrizzleErrorStore } from "../../observability/drizzle-error-store.js";
import type { ErrorMonitoringStore } from "../../observability/error-monitoring-store.js";
import {
  resolveEffectiveRole,
  Roles,
  ORGANIZATION_ROLE_PRECEDENCE,
  calculateSubscriptionExpiry,
  resolveCanonicalContentTitle,
  type Role,
  type GeneratedContentType,
  STAGE_LABELS_FA,
  type GenerationPipelineStage,
  type GenerationProgressStatus,
  type DocumentGenerationProgressResource,
  type ContentGenerationPricingConfig,
  type UpdateContentGenerationPricingInput,
  DEFAULT_CONTENT_GENERATION_PRICING_CONFIG,
  REFERENCE_DOCUMENT_ID,
  type SubscriptionCreditBonusesConfig,
  DEFAULT_SUBSCRIPTION_CREDIT_BONUSES,
  SUBSCRIPTION_CREDIT_BONUSES_CONFIG_KEY,
  asPromotionId,
  normalizeAcademicFields,
  normalizeCourseSlug,
  isValidCourseSlug,
  isPgUniqueViolationFor,
  toPersianDigits,
  DomainError,
} from "@avana/domain";
import {
  acquireCourseSlugLocks,
  isCourseSlugOccupiedInTx,
  COURSE_SLUG_UNIQUE_CONSTRAINTS,
} from "../courses/drizzle-stores.js";
import { PromotionService } from "../commerce/promotion-service.js";
import { checkRedisHealth } from "./redis-health.js";
import { isContentOwnedByModule } from "../generation/module-content-ownership.js";
import type {
  AdminStore,
  AdminPromotionDetail,
  DashboardStats,
  AdminUsersList,
  AdminGenerationJobRecord,
  AdminRejectedContentRecord,
  DataIntegrityReport,
  AdminCourseScope,
  AdminCourseRecord,
  AdminCoursesList,
  AdminCourseActorInfo,
  AdminCourseClassroomInfo,
  AdminDocumentRecord,
  AdminSystemHealth,
  AdminStoreOptions,
  AdminTeacherRecord,
  AdminTeacherStats,
  AdminTeachersList,
  AdminTeacherClassroom,
  AdminTeacherExam,
  AdminTeacherActivity,
  AdminTeacherOverview,
  AdminLogRecord,
  AdminAuditRecord,
  AdminLessonRecord,
  AdminLessonDetailRecord,
  AdminFlashcardRecord,
  AdminExamRecord,
  AdminGenerationDetail,
  GenerationUserCost,
  GenerationUserCostStatus,
  FileFinancialSummary,
  FileOperationFinancialRecord,
  AdminCourseHierarchy,
  AdminAnalytics,
  AdminAiAnalytics,
  AdminCommerceStats,
  AdminOrderRecord,
  AdminOrdersList,
  AdminPaymentRecord,
  AdminPaymentsList,
  AdminSubscriptionRecord,
  AdminSubscriptionsList,
  AdminEntitlementRecord,
  AdminEntitlementsList,
  AdminProductRecord,
  AdminUserCommerceProfile,
  AdminGrantInput,
} from "./admin-store.js";

function safeToIsoString(val: unknown, fallback = new Date().toISOString()): string {
  if (val === null || val === undefined) return fallback;
  if (val instanceof Date) {
    return isNaN(val.getTime()) ? fallback : val.toISOString();
  }
  if (typeof val === "string") {
    const d = new Date(val);
    return isNaN(d.getTime()) ? val : d.toISOString();
  }
  if (typeof val === "number") {
    const d = new Date(val);
    return isNaN(d.getTime()) ? fallback : d.toISOString();
  }
  return fallback;
}

function safeToIsoOrNull(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  if (val instanceof Date) {
    return isNaN(val.getTime()) ? null : val.toISOString();
  }
  if (typeof val === "string") {
    const d = new Date(val);
    return isNaN(d.getTime()) ? val : d.toISOString();
  }
  if (typeof val === "number") {
    const d = new Date(val);
    return isNaN(d.getTime()) ? null : d.toISOString();
  }
  return null;
}

export function resolveUserCostFromTransactions(
  jobId: string,
  txList: Array<{
    id: string;
    type: string;
    amount: number;
    source: string;
    referenceType: string;
    referenceId: string;
    idempotencyKey?: string | null;
  }>,
  isOwnerAdmin: boolean,
): GenerationUserCost {
  // 1. Filter transactions matching this jobId
  const matching = txList.filter(
    (tx) =>
      (tx.referenceType === "generation_job" && tx.referenceId === jobId) ||
      tx.idempotencyKey === `generation-debit:${jobId}` ||
      tx.idempotencyKey === `generation-refund:${jobId}`,
  );

  // 2. Strict deduplication by transaction id
  const seenIds = new Set<string>();
  const uniqueTx: typeof matching = [];
  for (const t of matching) {
    if (!seenIds.has(t.id)) {
      seenIds.add(t.id);
      uniqueTx.push(t);
    }
  }

  const debits = uniqueTx.filter(
    (tx) => tx.type === "debit" || tx.source === "content_generation",
  );
  const refunds = uniqueTx.filter(
    (tx) => tx.type === "refund" || tx.source === "generation_refund",
  );

  const chargedAmountToman = debits.reduce((acc, tx) => acc + (tx.amount || 0), 0);
  const refundedAmountToman = refunds.reduce((acc, tx) => acc + (tx.amount || 0), 0);

  if (chargedAmountToman > 0) {
    const netPaidAmountToman = Math.max(0, chargedAmountToman - refundedAmountToman);
    const formattedNetPaid = `${toPersianDigits(netPaidAmountToman.toLocaleString("en-US"))} تومان`;

    let status: GenerationUserCostStatus;
    let statusLabel: string;

    if (netPaidAmountToman === 0 && refundedAmountToman >= chargedAmountToman) {
      status = "refunded";
      statusLabel = "بازپرداخت‌شده به کیف پول";
    } else if (refundedAmountToman > 0) {
      status = "debited";
      statusLabel = "کسر شده از کیف پول (با بازپرداخت جزئی)";
    } else {
      status = "debited";
      statusLabel = "کسر شده از کیف پول";
    }

    return {
      isAvailable: true,
      status,
      statusLabel,
      chargedAmountToman,
      refundedAmountToman,
      netPaidAmountToman,
      formattedNetPaid,
      isFree: false,
    };
  }

  // 3. Proven free via existing admin generation context
  if (isOwnerAdmin) {
    return {
      isAvailable: true,
      status: "free",
      statusLabel: "رایگان (تولید سیستمی / مدیر)",
      chargedAmountToman: 0,
      refundedAmountToman: 0,
      netPaidAmountToman: 0,
      formattedNetPaid: "رایگان",
      isFree: true,
    };
  }

  // 4. Incomplete / legacy / missing financial records
  return {
    isAvailable: false,
    status: "unavailable",
    statusLabel: "اطلاعات هزینه در دسترس نیست",
  };
}

export class DrizzleAdminStore implements AdminStore {
  private readonly systemOrganizationId: string;
  private readonly errorStore: ErrorMonitoringStore;

  constructor(
    private readonly db: DbClient,
    private readonly options?: AdminStoreOptions,
  ) {
    this.systemOrganizationId = options?.systemOrganizationId || "b4a0b464-16db-4087-92b7-163a1e6f6776";
    this.errorStore = options?.errorStore || new DrizzleErrorStore(db);
  }

  async getDashboardStats(): Promise<DashboardStats> {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const [
      usersCount,
      newUsersCount,
      coursesCount,
      lessonsCount,
      flashcardsCount,
      quizzesCount,
      documentsCount,
      generationsTodayTotal,
      generationsTodaySuccess,
      generationsTodayFailed,
    ] = await Promise.all([
      this.db.select({ count: count() }).from(users).where(isNull(users.deletedAt)).then((res) => res[0].count),
      this.db.select({ count: count() }).from(users).where(and(gte(users.createdAt, today), isNull(users.deletedAt))).then((res) => res[0].count),
      this.db.select({ count: count() }).from(courses).where(isNull(courses.deletedAt)).then((res) => res[0].count),
      this.db.select({ count: count() }).from(lessons).where(isNull(lessons.deletedAt)).then((res) => res[0].count),
      this.db.select({ count: count() }).from(flashcards).where(isNull(flashcards.deletedAt)).then((res) => res[0].count),
      this.db.select({ count: count() }).from(quizzes).where(isNull(quizzes.deletedAt)).then((res) => res[0].count),
      this.db.select({ count: count() }).from(documents).where(isNull(documents.deletedAt)).then((res) => res[0].count),
      this.db.select({ count: count() }).from(generationJobs).where(and(gte(generationJobs.createdAt, today), isNull(generationJobs.deletedAt))).then((res) => res[0].count),
      this.db.select({ count: count() }).from(generationJobs).where(and(gte(generationJobs.createdAt, today), or(eq(generationJobs.status, "succeeded"), eq(generationJobs.status, "completed")), isNull(generationJobs.deletedAt))).then((res) => res[0].count),
      this.db.select({ count: count() }).from(generationJobs).where(and(gte(generationJobs.createdAt, today), eq(generationJobs.status, "failed"), isNull(generationJobs.deletedAt))).then((res) => res[0].count),
    ]);

    const finishedToday = generationsTodaySuccess + generationsTodayFailed;
    const generationSuccessRate = finishedToday > 0
      ? Math.round((generationsTodaySuccess / finishedToday) * 100)
      : 0;

    return {
      totalUsers: usersCount,
      newUsersToday: newUsersCount,
      totalCourses: coursesCount,
      totalLessons: lessonsCount,
      totalFlashcards: flashcardsCount,
      totalQuizzes: quizzesCount,
      totalDocuments: documentsCount,
      generationsToday: generationsTodayTotal,
      generationSuccessRate,
    };
  }

  async listUsers(params: { page: number; pageSize: number; search?: string; role?: string; status?: string }): Promise<AdminUsersList> {
    const { page, pageSize, search, role, status } = params;
    const offset = (page - 1) * pageSize;

    const conditions: Array<SQL | undefined> = [isNull(users.deletedAt)];

    if (search && search.trim()) {
      const trimmed = search.trim();
      conditions.push(
        or(
          ilike(users.email, `%${trimmed}%`),
          ilike(users.name, `%${trimmed}%`),
          ilike(users.phoneNumber, `%${trimmed}%`),
          sql`cast(${users.id} as text) ilike ${`%${trimmed}%`}`
        )
      );
    }

    if (status) {
      if (status === "active") {
        conditions.push(or(isNotNull(users.emailVerifiedAt), isNotNull(users.phoneVerifiedAt)));
      } else if (status === "inactive") {
        conditions.push(and(isNull(users.emailVerifiedAt), isNull(users.phoneVerifiedAt)));
      }
    }

    if (role) {
      if (role === Roles.platform_admin) {
        conditions.push(eq(users.globalRole, Roles.platform_admin));
      } else if (role === Roles.content_worker) {
        const higherRoles: Role[] = [Roles.support_agent, Roles.organization_admin, Roles.course_editor];
        conditions.push(
          or(
            eq(users.globalRole, Roles.content_worker),
            and(
              or(isNull(users.globalRole), ne(users.globalRole, Roles.platform_admin)),
              notInArray(
                users.id,
                this.db
                  .select({ userId: organizationMemberships.userId })
                  .from(organizationMemberships)
                  .where(inArray(organizationMemberships.role, higherRoles))
              ),
              inArray(
                users.id,
                this.db
                  .select({ userId: organizationMemberships.userId })
                  .from(organizationMemberships)
                  .where(eq(organizationMemberships.role, Roles.content_worker))
              )
            )
          )
        );
      } else if (role === Roles.student) {
        const higherRoles = ORGANIZATION_ROLE_PRECEDENCE.filter((r) => r !== Roles.student);
        conditions.push(
          and(
            or(isNull(users.globalRole), and(ne(users.globalRole, Roles.platform_admin), ne(users.globalRole, Roles.content_worker))),
            notInArray(
              users.id,
              this.db
                .select({ userId: organizationMemberships.userId })
                .from(organizationMemberships)
                .where(inArray(organizationMemberships.role, higherRoles))
            )
          )
        );
      } else {
        const roleIndex = ORGANIZATION_ROLE_PRECEDENCE.indexOf(role as Role);
        const higherRoles = roleIndex > 0 ? ORGANIZATION_ROLE_PRECEDENCE.slice(0, roleIndex) : [];
        const roleConditions: Array<SQL | undefined> = [
          or(isNull(users.globalRole), and(ne(users.globalRole, Roles.platform_admin), ne(users.globalRole, Roles.content_worker))),
          inArray(
            users.id,
            this.db
              .select({ userId: organizationMemberships.userId })
              .from(organizationMemberships)
              .where(eq(organizationMemberships.role, role))
          ),
        ];
        if (higherRoles.length > 0) {
          roleConditions.push(
            notInArray(
              users.id,
              this.db
                .select({ userId: organizationMemberships.userId })
                .from(organizationMemberships)
                .where(inArray(organizationMemberships.role, higherRoles))
            )
          );
        }
        conditions.push(and(...roleConditions));
      }
    }

    const whereClause = and(...conditions);
    const baseQuery = this.db.select().from(users).where(whereClause);
    const countQuery = this.db.select({ count: count() }).from(users).where(whereClause);

    const [totalRes, userRows] = await Promise.all([
      countQuery,
      baseQuery.limit(pageSize).offset(offset).orderBy(desc(users.createdAt)),
    ]);

    const userIds = userRows.map((u) => u.id);
    let membershipRows: Array<{ userId: string; role: string }> = [];
    if (userIds.length > 0) {
      membershipRows = await this.db
        .select({
          userId: organizationMemberships.userId,
          role: organizationMemberships.role,
        })
        .from(organizationMemberships)
        .where(inArray(organizationMemberships.userId, userIds));
    }

    const rolesMap = new Map<string, Role[]>();
    for (const m of membershipRows) {
      const list = rolesMap.get(m.userId) || [];
      list.push(m.role as Role);
      rolesMap.set(m.userId, list);
    }

    return {
      totalCount: totalRes[0].count,
      users: userRows.map((u) => {
        const userRoles = rolesMap.get(u.id) || [];
        const effectiveRole = resolveEffectiveRole(u.globalRole, userRoles);
        const emailVerified = u.emailVerifiedAt != null;
        const phoneVerified = u.phoneVerifiedAt != null;
        const isVerified = emailVerified || phoneVerified;
        return {
          id: u.id,
          email: u.email,
          name: u.name ?? undefined,
          role: effectiveRole,
          emailVerified,
          phoneVerified,
          isVerified,
          phoneNumber: u.phoneNumber ?? null,
          createdAt: u.createdAt.toISOString(),
          lastActiveAt: u.updatedAt.toISOString(), // proxy for last active
        };
      }),
    };
  }

  async listGenerationJobs(params: { page: number; pageSize: number; status?: string }): Promise<{ jobs: AdminGenerationJobRecord[]; totalCount: number }> {
    const { page, pageSize, status } = params;
    const offset = (page - 1) * pageSize;

    const conditions: Array<SQL | undefined> = [isNull(generationJobs.deletedAt)];
    if (status) {
      if (status === "completed" || status === "succeeded") {
        conditions.push(or(eq(generationJobs.status, "succeeded"), eq(generationJobs.status, "completed")));
      } else if (status === "processing" || status === "running") {
        conditions.push(or(eq(generationJobs.status, "running"), eq(generationJobs.status, "processing")));
      } else {
        conditions.push(eq(generationJobs.status, status));
      }
    }
    const whereClause = and(...conditions);

    const baseQuery = this.db.select({
      job: generationJobs,
      documentName: documents.originalName,
      userEmail: users.email,
      userGlobalRole: users.globalRole,
    })
    .from(generationJobs)
    .leftJoin(documents, eq(generationJobs.documentId, documents.id))
    .leftJoin(users, eq(documents.ownerUserId, users.id))
    .where(whereClause);

    const countQuery = this.db.select({ count: count() })
      .from(generationJobs)
      .where(whereClause);

    const [totalRes, rows] = await Promise.all([
      countQuery,
      baseQuery.limit(pageSize).offset(offset).orderBy(desc(generationJobs.createdAt)),
    ]);

    const jobIds = rows.map((r) => r.job.id);
    let txRows: Array<{
      id: string;
      type: string;
      amount: number;
      source: string;
      referenceType: string;
      referenceId: string;
      idempotencyKey: string | null;
    }> = [];

    if (jobIds.length > 0) {
      const debitKeys = jobIds.map((id) => `generation-debit:${id}`);
      const refundKeys = jobIds.map((id) => `generation-refund:${id}`);
      txRows = await this.db
        .select({
          id: walletTransactions.id,
          type: walletTransactions.type,
          amount: walletTransactions.amount,
          source: walletTransactions.source,
          referenceType: walletTransactions.referenceType,
          referenceId: walletTransactions.referenceId,
          idempotencyKey: walletTransactions.idempotencyKey,
        })
        .from(walletTransactions)
        .where(
          or(
            and(
              eq(walletTransactions.referenceType, "generation_job"),
              inArray(walletTransactions.referenceId, jobIds),
            ),
            inArray(walletTransactions.idempotencyKey, [...debitKeys, ...refundKeys]),
          ),
        );
    }

    return {
      totalCount: totalRes[0].count,
      jobs: rows.map((r) => {
        const isOwnerAdmin =
          r.userGlobalRole === Roles.platform_admin ||
          r.userGlobalRole === Roles.course_editor ||
          Boolean(r.job.generationKey && r.job.generationKey.includes(":admin:"));

        const userCost = resolveUserCostFromTransactions(r.job.id, txRows, isOwnerAdmin);

        return {
          id: r.job.id,
          type: r.job.type,
          status: r.job.status,
          errorMessage: r.job.errorMessage,
          createdAt: r.job.createdAt.toISOString(),
          completedAt: r.job.completedAt?.toISOString() ?? null,
          documentName: r.documentName ?? undefined,
          userEmail: r.userEmail ?? undefined,
          userCost,
        };
      }),
    };
  }

  async listRejectedGeneratedContents(params: {
    page: number;
    pageSize: number;
    type?: string;
    courseId?: string;
    search?: string;
  }): Promise<{ items: AdminRejectedContentRecord[]; totalCount: number }> {
    const { page, pageSize, type, courseId, search } = params;
    const offset = (page - 1) * pageSize;

    const conditions: Array<SQL | undefined> = [
      eq(generatedContents.status, "rejected"),
      isNull(generatedContents.deletedAt),
    ];

    if (type && type !== "all") {
      conditions.push(eq(generatedContents.type, type));
    }
    if (courseId) {
      conditions.push(eq(generatedContents.courseId, courseId));
    }

    const whereClause = and(...conditions);

    const baseQuery = this.db
      .select({
        item: generatedContents,
        courseName: courses.name,
        documentName: documents.originalName,
        reviewerName: users.name,
        reviewerEmail: users.email,
      })
      .from(generatedContents)
      .leftJoin(courses, eq(generatedContents.courseId, courses.id))
      .leftJoin(documents, eq(generatedContents.documentId, documents.id))
      .leftJoin(users, eq(generatedContents.reviewedBy, users.id))
      .where(whereClause);

    const countQuery = this.db
      .select({ count: count() })
      .from(generatedContents)
      .where(whereClause);

    const [totalRes, rows] = await Promise.all([
      countQuery,
      baseQuery
        .limit(pageSize)
        .offset(offset)
        .orderBy(desc(generatedContents.reviewedAt), desc(generatedContents.createdAt)),
    ]);

    const items: AdminRejectedContentRecord[] = rows.map((r) => {
      const title = resolveCanonicalContentTitle({
        type: r.item.type as GeneratedContentType,
        payload: (r.item.payload ?? {}) as Record<string, unknown>,
      });
      const reviewerDisplayName =
        r.reviewerName ||
        r.reviewerEmail ||
        (r.item.reviewedBy ? "کارشناس بازبینی" : undefined);

      return {
        id: r.item.id,
        organizationId: r.item.organizationId,
        type: r.item.type,
        title,
        courseId: r.item.courseId,
        courseTitle: r.courseName ?? undefined,
        documentId: r.item.documentId ?? undefined,
        documentName: r.documentName ?? undefined,
        reviewedBy: reviewerDisplayName,
        reviewedAt: r.item.reviewedAt ? r.item.reviewedAt.toISOString() : undefined,
        reviewReason: r.item.reviewReason ?? undefined,
        model: r.item.model ?? undefined,
        createdAt: r.item.createdAt.toISOString(),
      };
    });

    let filteredItems = items;
    if (search && search.trim()) {
      const s = search.trim().toLowerCase();
      filteredItems = items.filter(
        (it) =>
          it.title.toLowerCase().includes(s) ||
          (it.courseTitle && it.courseTitle.toLowerCase().includes(s)) ||
          (it.documentName && it.documentName.toLowerCase().includes(s)) ||
          (it.reviewReason && it.reviewReason.toLowerCase().includes(s)),
      );
    }

    return {
      totalCount: totalRes[0]?.count ?? 0,
      items: filteredItems,
    };
  }

  async getDataIntegrityReport(): Promise<DataIntegrityReport> {
    const [
      lessonsNoModule,
      flashcardsNoLesson,
      quizzesNoLesson,
      docsNoCourse,
      failedGens,
    ] = await Promise.all([
      this.db.select({ count: count() }).from(lessons).where(and(isNull(lessons.moduleId), isNull(lessons.deletedAt))).then((res) => res[0].count),
      this.db.select({ count: count() }).from(flashcards).where(and(isNull(flashcards.lessonId), isNull(flashcards.deletedAt))).then((res) => res[0].count),
      this.db.select({ count: count() }).from(quizzes).where(
        and(
          sql`NOT EXISTS (SELECT 1 FROM ${quizQuestions} qq WHERE qq.quiz_id = ${quizzes.id} AND qq.lesson_id IS NOT NULL)`,
          isNull(quizzes.deletedAt)
        )
      ).then((res) => res[0].count),
      this.db.select({ count: count() }).from(documents).where(and(isNull(documents.courseId), isNull(documents.deletedAt))).then((res) => res[0].count),
      this.db.select({ count: count() }).from(generationJobs).where(and(eq(generationJobs.status, "failed"), isNull(generationJobs.deletedAt))).then((res) => res[0].count),
    ]);

    return {
      lessonsWithoutModule: lessonsNoModule,
      flashcardsWithoutLesson: flashcardsNoLesson,
      quizzesWithoutLesson: quizzesNoLesson,
      documentsWithoutCourse: docsNoCourse,
      failedGenerations: failedGens,
    };
  }

  // --- Phase 2: Course Management & Separation ---

  private async enrichCourseRecords(courseRows: Array<typeof courses.$inferSelect>): Promise<AdminCourseRecord[]> {
    if (courseRows.length === 0) return [];

    const courseIds = courseRows.map((c) => c.id);
    const orgIds = Array.from(new Set(courseRows.map((c) => c.organizationId).filter(Boolean)));

    const courseStats = new Map<string, { modules: number; lessons: number; flashcards: number; quizzes: number; quizQuestions: number }>();
    for (const id of courseIds) {
      courseStats.set(id, { modules: 0, lessons: 0, flashcards: 0, quizzes: 0, quizQuestions: 0 });
    }

    const [modulesCounts, lessonsCounts, flashcardsCounts, quizzesCounts, quizQuestionsCounts, classroomRows, orgMemberRows, auditRows, productRows, publicationRows] =
      await Promise.all([
        this.db.select({ courseId: modules.courseId, count: count() }).from(modules).where(and(inArray(modules.courseId, courseIds), isNull(modules.deletedAt))).groupBy(modules.courseId),
        this.db.select({ courseId: modules.courseId, count: count() }).from(lessons).innerJoin(modules, eq(lessons.moduleId, modules.id)).where(and(inArray(modules.courseId, courseIds), isNull(lessons.deletedAt), isNull(modules.deletedAt))).groupBy(modules.courseId),
        this.db.select({ courseId: flashcards.courseId, count: count() }).from(flashcards).where(and(inArray(flashcards.courseId, courseIds), isNull(flashcards.deletedAt))).groupBy(flashcards.courseId),
        this.db.select({ courseId: quizzes.courseId, count: count() }).from(quizzes).where(and(inArray(quizzes.courseId, courseIds), isNull(quizzes.deletedAt))).groupBy(quizzes.courseId),
        this.db.select({
          courseId: quizzes.courseId,
          count: sql<number>`count(${quizQuestions.id})::int`,
        })
          .from(quizzes)
          .innerJoin(
            quizQuestions,
            and(
              eq(quizQuestions.quizId, quizzes.id),
              isNull(quizQuestions.deletedAt),
            ),
          )
          .where(
            and(
              inArray(quizzes.courseId, courseIds),
              isNull(quizzes.deletedAt),
            ),
          )
          .groupBy(quizzes.courseId),
        this.db.select({
          id: classrooms.id,
          title: classrooms.title,
          inviteCode: classrooms.inviteCode,
          courseId: classrooms.courseId,
          teacherId: classrooms.teacherId,
        }).from(classrooms).where(and(isNotNull(classrooms.courseId), inArray(classrooms.courseId, courseIds))),
        orgIds.length > 0 ? this.db.select({
          organizationId: organizationMemberships.organizationId,
          userId: users.id,
          name: users.name,
          email: users.email,
          role: organizationMemberships.role,
          globalRole: users.globalRole,
          teacherStatus: users.teacherStatus,
        }).from(organizationMemberships)
          .innerJoin(users, eq(users.id, organizationMemberships.userId))
          .where(and(inArray(organizationMemberships.organizationId, orgIds), isNull(users.deletedAt))) : Promise.resolve([]),
        this.db.select({
          courseId: auditLogs.entityId,
          actorId: auditLogs.actorId,
          name: users.name,
          email: users.email,
          globalRole: users.globalRole,
          teacherStatus: users.teacherStatus,
        }).from(auditLogs)
          .leftJoin(users, eq(users.id, auditLogs.actorId))
          .where(and(
            eq(auditLogs.entityType, "course"),
            eq(auditLogs.action, "course.created"),
            inArray(auditLogs.entityId, courseIds),
          )),
        this.db.select().from(products).where(and(
          or(
            inArray(products.code, courseIds.map((id) => `course_${id}`)),
            inArray(products.targetId, courseIds),
          ),
          isNull(products.deletedAt),
        )),
        this.db.select().from(coursePublications).where(and(
          inArray(coursePublications.courseId, courseIds),
          isNull(coursePublications.deletedAt),
        )).orderBy(desc(coursePublications.version)),
      ]);

    for (const row of modulesCounts) {
      if (row.courseId) {
        const s = courseStats.get(row.courseId);
        if (s) s.modules = row.count;
      }
    }
    for (const row of lessonsCounts) {
      if (row.courseId) {
        const s = courseStats.get(row.courseId);
        if (s) s.lessons = row.count;
      }
    }
    for (const row of flashcardsCounts) {
      if (row.courseId) {
        const s = courseStats.get(row.courseId);
        if (s) s.flashcards = row.count;
      }
    }
    for (const row of quizzesCounts) {
      if (row.courseId) {
        const s = courseStats.get(row.courseId);
        if (s) s.quizzes = row.count;
      }
    }
    for (const row of quizQuestionsCounts) {
      if (row.courseId) {
        const s = courseStats.get(row.courseId);
        if (s) s.quizQuestions = Number(row.count) || 0;
      }
    }

    const classroomByCourseId = new Map<string, typeof classroomRows[0]>();
    const teacherIdsFromClassrooms: string[] = [];
    for (const cr of classroomRows) {
      if (cr.courseId && !classroomByCourseId.has(cr.courseId)) {
        classroomByCourseId.set(cr.courseId, cr);
        if (cr.teacherId) teacherIdsFromClassrooms.push(cr.teacherId);
      }
    }

    const teacherUserMap = new Map<string, { id: string; name: string | null; email: string }>();
    for (const om of orgMemberRows) {
      teacherUserMap.set(om.userId, { id: om.userId, name: om.name, email: om.email });
    }
    const missingTeacherIds = teacherIdsFromClassrooms.filter((tId) => !teacherUserMap.has(tId));
    if (missingTeacherIds.length > 0) {
      const extraTeachers = await this.db.select({
        id: users.id,
        name: users.name,
        email: users.email,
      }).from(users).where(inArray(users.id, missingTeacherIds));
      for (const t of extraTeachers) {
        teacherUserMap.set(t.id, t);
      }
    }

    const orgMembersByOrgId = new Map<string, typeof orgMemberRows>();
    for (const om of orgMemberRows) {
      const list = orgMembersByOrgId.get(om.organizationId) || [];
      list.push(om);
      orgMembersByOrgId.set(om.organizationId, list);
    }

    const creatorByCourseId = new Map<string, typeof auditRows[0]>();
    for (const ar of auditRows) {
      if (ar.courseId && !creatorByCourseId.has(ar.courseId)) {
        creatorByCourseId.set(ar.courseId, ar);
      }
    }

    const productByCourseId = new Map<string, typeof productRows[0]>();
    for (const pr of productRows) {
      if (pr.targetId && !productByCourseId.has(pr.targetId)) {
        productByCourseId.set(pr.targetId, pr);
      } else if (pr.code?.startsWith("course_")) {
        const cId = pr.code.replace("course_", "");
        if (!productByCourseId.has(cId)) {
          productByCourseId.set(cId, pr);
        }
      }
    }

    const pubByCourseId = new Map<string, typeof publicationRows[0]>();
    for (const pub of publicationRows) {
      if (pub.courseId && !pubByCourseId.has(pub.courseId)) {
        pubByCourseId.set(pub.courseId, pub);
      }
    }

    return courseRows.map((c) => {
      const isOfficial = c.organizationId === this.systemOrganizationId && c.isOfficial === true;
      const linkedClassroom = classroomByCourseId.get(c.id);
      const orgMembers = orgMembersByOrgId.get(c.organizationId) || [];
      const creatorAudit = creatorByCourseId.get(c.id);

      const teacherMember = orgMembers.find(
        (m) => m.role === "teacher" || (m.globalRole === "teacher" && m.teacherStatus === "approved"),
      );
      const creatorIsTeacher = creatorAudit?.globalRole === "teacher" && creatorAudit?.teacherStatus === "approved";
      const isTeacher = !isOfficial && (Boolean(linkedClassroom) || Boolean(teacherMember) || creatorIsTeacher);

      let scope: AdminCourseScope = "user";
      if (isOfficial) {
        scope = "official";
      } else if (isTeacher) {
        scope = "teacher";
      } else {
        scope = "user";
      }

      let needsReview = false;
      if (c.isOfficial && c.organizationId !== this.systemOrganizationId) {
        needsReview = true;
      }
      if (!c.isOfficial && c.organizationId === this.systemOrganizationId) {
        needsReview = true;
      }
      if (scope === "user" && orgMembers.length === 0 && !creatorAudit) {
        needsReview = true;
      }

      let teacherInfo: AdminCourseActorInfo | null = null;
      let classroomInfo: AdminCourseClassroomInfo | null = null;
      if (linkedClassroom) {
        const tUser = teacherUserMap.get(linkedClassroom.teacherId);
        teacherInfo = {
          id: linkedClassroom.teacherId,
          name: tUser?.name || "استاد",
          email: tUser?.email || "",
          role: "teacher",
        };
        classroomInfo = {
          id: linkedClassroom.id,
          title: linkedClassroom.title,
          inviteCode: linkedClassroom.inviteCode,
          teacherId: linkedClassroom.teacherId,
          teacherName: tUser?.name || "استاد",
        };
      } else if (teacherMember) {
        teacherInfo = {
          id: teacherMember.userId,
          name: teacherMember.name || "استاد",
          email: teacherMember.email || "",
          role: teacherMember.role || "teacher",
        };
      } else if (creatorIsTeacher && creatorAudit?.actorId) {
        teacherInfo = {
          id: creatorAudit.actorId,
          name: creatorAudit.name || "استاد",
          email: creatorAudit.email || "",
          role: "teacher",
        };
      }

      const primaryMember = orgMembers[0];
      const ownerInfo: AdminCourseActorInfo | null = primaryMember
        ? {
            id: primaryMember.userId,
            name: primaryMember.name || "کاربر",
            email: primaryMember.email || "",
            role: primaryMember.role,
          }
        : null;

      const creatorInfo: AdminCourseActorInfo | null = creatorAudit?.actorId
        ? {
            id: creatorAudit.actorId,
            name: creatorAudit.name || "ایجادکننده",
            email: creatorAudit.email || "",
          }
        : ownerInfo;

      const counts = courseStats.get(c.id) || { modules: 0, lessons: 0, flashcards: 0, quizzes: 0, quizQuestions: 0 };
      const hasContent = (counts.modules + counts.lessons) > 0;

      const linkedProduct = productByCourseId.get(c.id);
      const linkedPub = pubByCourseId.get(c.id);

      return {
        id: c.id,
        slug: c.slug ?? null,
        name: c.name,
        subject: c.subject,
        description: c.description,
        status: c.status || "published",
        isOfficial,
        scope,
        organizationId: c.organizationId,
        createdAt: c.createdAt.toISOString(),
        updatedAt: c.updatedAt?.toISOString(),
        creator: creatorInfo,
        owner: ownerInfo,
        teacher: teacherInfo,
        classroom: classroomInfo,
        hasContent,
        needsReview,
        counts,
        product: linkedProduct
          ? {
              id: linkedProduct.id,
              code: linkedProduct.code,
              price: linkedProduct.price,
              currency: linkedProduct.currency,
              active: linkedProduct.active,
            }
          : null,
        publication: linkedPub
          ? {
              id: linkedPub.id,
              version: linkedPub.version,
              status: linkedPub.status,
              publishedAt: safeToIsoOrNull(linkedPub.publishedAt),
            }
          : null,
      };
    });
  }

  async listCourses(params: {
    page: number;
    pageSize: number;
    search?: string;
    scope?: "official" | "teacher" | "user" | "all";
  }): Promise<AdminCoursesList> {
    const { page, pageSize, search, scope = "all" } = params;
    const offset = (page - 1) * pageSize;

    const conditions: Array<SQL | undefined> = [isNull(courses.deletedAt)];
    if (search && search.trim()) {
      conditions.push(ilike(courses.name, `%${search.trim()}%`));
    }

    const isOfficialSql = sql`(${courses.organizationId} = ${this.systemOrganizationId} AND ${courses.isOfficial} = true)`;
    const isTeacherSql = sql`(
      NOT ${isOfficialSql} AND (
        ${courses.id} IN (SELECT c_room.course_id FROM classrooms c_room WHERE c_room.course_id IS NOT NULL)
        OR ${courses.organizationId} IN (
          SELECT om.organization_id FROM organization_memberships om
          JOIN users u ON u.id = om.user_id
          WHERE om.role = 'teacher' OR (u.global_role = 'teacher' AND u.teacher_status = 'approved')
        )
      )
    )`;
    const isUserSql = sql`(NOT ${isOfficialSql} AND NOT ${isTeacherSql})`;

    if (scope === "official") {
      conditions.push(isOfficialSql);
    } else if (scope === "teacher") {
      conditions.push(isTeacherSql);
    } else if (scope === "user") {
      conditions.push(isUserSql);
    }

    const whereClause = and(...conditions);

    const baseQuery = this.db.select().from(courses).where(whereClause);
    const countQuery = this.db.select({ count: count() }).from(courses).where(whereClause);

    const countsPromise = this.db.execute(sql`
      SELECT
        COUNT(*) FILTER (WHERE deleted_at IS NULL AND organization_id = ${this.systemOrganizationId} AND is_official = true)::int AS official_count,
        COUNT(*) FILTER (WHERE deleted_at IS NULL AND NOT (organization_id = ${this.systemOrganizationId} AND is_official = true) AND (
          id IN (SELECT c_room.course_id FROM classrooms c_room WHERE c_room.course_id IS NOT NULL)
          OR organization_id IN (
            SELECT om.organization_id FROM organization_memberships om
            JOIN users u ON u.id = om.user_id
            WHERE om.role = 'teacher' OR (u.global_role = 'teacher' AND u.teacher_status = 'approved')
          )
        ))::int AS teacher_count,
        COUNT(*) FILTER (WHERE deleted_at IS NULL AND NOT (organization_id = ${this.systemOrganizationId} AND is_official = true) AND NOT (
          id IN (SELECT c_room.course_id FROM classrooms c_room WHERE c_room.course_id IS NOT NULL)
          OR organization_id IN (
            SELECT om.organization_id FROM organization_memberships om
            JOIN users u ON u.id = om.user_id
            WHERE om.role = 'teacher' OR (u.global_role = 'teacher' AND u.teacher_status = 'approved')
          )
        ))::int AS user_count
      FROM courses
    `).catch(() => []);

    const [totalRes, courseRows, countsRaw] = await Promise.all([
      countQuery,
      baseQuery.limit(pageSize).offset(offset).orderBy(desc(courses.createdAt)),
      countsPromise,
    ]);

    const countsRow =
      (Array.isArray(countsRaw)
        ? countsRaw[0]
        : (countsRaw as { rows?: Record<string, unknown>[] })?.rows?.[0]) ?? {};
    const categoryCounts = {
      official: Number(countsRow.official_count ?? 0),
      teacher: Number(countsRow.teacher_count ?? 0),
      user: Number(countsRow.user_count ?? 0),
    };

    const enriched = await this.enrichCourseRecords(courseRows);

    return {
      totalCount: totalRes[0].count,
      courses: enriched,
      counts: categoryCounts,
    };
  }

  async getCourseById(courseId: string): Promise<AdminCourseRecord | null> {
    const clean = courseId?.trim();
    if (!clean) return null;
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clean);

    const condition = isUuid
      ? and(eq(courses.id, clean), isNull(courses.deletedAt))
      : and(eq(courses.slug, clean), isNull(courses.deletedAt));

    const courseRows = await this.db
      .select()
      .from(courses)
      .where(condition)
      .limit(1);

    if (courseRows.length === 0) return null;

    const enriched = await this.enrichCourseRecords(courseRows);
    return enriched[0] || null;
  }

  private formatDocumentGenerationProgress(
    p: typeof documentGenerationProgress.$inferSelect | null | undefined,
    docStatus: string,
    docErrorCode?: string | null,
  ): DocumentGenerationProgressResource {
    if (p) {
      let status = p.status as GenerationProgressStatus;
      if (docStatus === "ready" && status !== "completed") {
        status = "completed";
      } else if (docStatus === "failed" && status !== "failed") {
        status = "failed";
      }

      const stage = (p.stage as GenerationPipelineStage | null) ?? null;
      const stageLabel = stage ? STAGE_LABELS_FA[stage] || stage : null;
      let progress = null;
      if (status === "generating" || status === "planning" || status === "reviewing") {
        const total = p.progressTotal > 0 ? p.progressTotal : 1;
        const current = Math.min(p.progressCurrent, total);
        const percentage = Math.min(100, Math.round((current / total) * 100));
        progress = {
          current: p.progressCurrent,
          total: p.progressTotal,
          percentage,
        };
      }
      return {
        status,
        stage,
        stageLabel,
        progress,
        stageStartedAt: p.stageStartedAt ? p.stageStartedAt.toISOString() : null,
        lastActivityAt: p.lastActivityAt ? p.lastActivityAt.toISOString() : null,
        error: p.errorMessage,
      };
    }

    if (docStatus === "generating") {
      return {
        status: "generating",
        stage: null,
        stageLabel: null,
        progress: null,
        stageStartedAt: null,
        lastActivityAt: null,
        error: null,
      };
    }
    if (docStatus === "review_pending") {
      return {
        status: "reviewing",
        stage: "review",
        stageLabel: STAGE_LABELS_FA.review,
        progress: null,
        stageStartedAt: null,
        lastActivityAt: null,
        error: null,
      };
    }
    if (docStatus === "ready") {
      return {
        status: "completed",
        stage: null,
        stageLabel: null,
        progress: null,
        stageStartedAt: null,
        lastActivityAt: null,
        error: null,
      };
    }
    if (docStatus === "failed") {
      return {
        status: "failed",
        stage: null,
        stageLabel: null,
        progress: null,
        stageStartedAt: null,
        lastActivityAt: null,
        error: docErrorCode || "خطا در پردازش یا تولید سند",
      };
    }
    return {
      status: "idle",
      stage: null,
      stageLabel: null,
      progress: null,
      stageStartedAt: null,
      lastActivityAt: null,
      error: null,
    };
  }

  async listDocuments(params: { page: number; pageSize: number; search?: string; status?: string }): Promise<{ documents: AdminDocumentRecord[]; totalCount: number }> {
    const { page, pageSize, search, status } = params;
    const offset = (page - 1) * pageSize;

    const conditions: Array<SQL | undefined> = [isNull(documents.deletedAt)];
    if (search) {
      conditions.push(ilike(documents.originalName, `%${search}%`));
    }
    if (status) {
      conditions.push(eq(documents.status, status));
    }
    const whereClause = and(...conditions);

    const [totalRes, docRows] = await Promise.all([
      this.db.select({ count: count() }).from(documents).where(whereClause),
      this.db.select({
        doc: documents,
        courseName: courses.name,
        userEmail: users.email,
        progress: documentGenerationProgress,
      })
      .from(documents)
      .leftJoin(courses, eq(documents.courseId, courses.id))
      .leftJoin(users, eq(documents.ownerUserId, users.id))
      .leftJoin(documentGenerationProgress, eq(documents.id, documentGenerationProgress.documentId))
      .where(whereClause)
      .limit(pageSize)
      .offset(offset)
      .orderBy(sql`${documents.createdAt} DESC`),
    ]);

    return {
      totalCount: totalRes[0].count,
      documents: docRows.map((row) => ({
        id: row.doc.id,
        organizationId: row.doc.organizationId,
        originalName: row.doc.originalName,
        mimeType: row.doc.mimeType,
        sizeBytes: row.doc.sizeBytes,
        status: row.doc.status,
        createdAt: row.doc.createdAt.toISOString(),
        courseName: row.courseName || undefined,
        ownerEmail: row.userEmail || undefined,
        generationProgress: this.formatDocumentGenerationProgress(row.progress, row.doc.status, row.doc.errorCode),
      })),
    };
  }

  async getDocument(id: string): Promise<AdminDocumentRecord | null> {
    const res = await this.db.select({
      doc: documents,
      courseName: courses.name,
      userEmail: users.email,
      progress: documentGenerationProgress,
    })
    .from(documents)
    .leftJoin(courses, eq(documents.courseId, courses.id))
    .leftJoin(users, eq(documents.ownerUserId, users.id))
    .leftJoin(documentGenerationProgress, eq(documents.id, documentGenerationProgress.documentId))
    .where(and(eq(documents.id, id), isNull(documents.deletedAt)))
    .limit(1);

    if (res.length === 0) return null;

    const row = res[0];
    return {
      id: row.doc.id,
      organizationId: row.doc.organizationId,
      originalName: row.doc.originalName,
      mimeType: row.doc.mimeType,
      sizeBytes: row.doc.sizeBytes,
      status: row.doc.status,
      createdAt: row.doc.createdAt.toISOString(),
      courseName: row.courseName || undefined,
      ownerEmail: row.userEmail || undefined,
      generationProgress: this.formatDocumentGenerationProgress(row.progress, row.doc.status, row.doc.errorCode),
    };
  }

  async getSystemHealth(): Promise<AdminSystemHealth> {
    let dbStatus: "healthy" | "error" = "healthy";
    let dbReason: string | null = null;
    try {
      await this.db.select({ val: sql`1` });
    } catch (err: unknown) {
      dbStatus = "error";
      dbReason = err instanceof Error ? err.message : "Database connection failed";
    }

    const redisResult = await checkRedisHealth(this.options?.redisUrl, 1000);

    let aiStatus: string = "healthy";
    let aiReason: string | null | undefined = null;
    let aiLatency: number | null | undefined = 0;

    if (this.options?.gateway?.checkHealth) {
      try {
        const aiCheck = await this.options.gateway.checkHealth();
        aiStatus = aiCheck.status;
        aiReason = aiCheck.reason;
        aiLatency = aiCheck.latencyMs;
      } catch (err: unknown) {
        aiStatus = "unhealthy";
        aiReason = err instanceof Error ? err.message : "AI health check failed";
      }
    }

    return {
      database: dbStatus,
      redis: redisResult.status,
      ai: aiStatus,
      lastCheck: new Date().toISOString(),
      services: {
        database: { status: dbStatus, reason: dbReason, latencyMs: 0 },
        redis: { status: redisResult.status, reason: redisResult.reason, latencyMs: redisResult.latencyMs },
        ai: { status: aiStatus, reason: aiReason, latencyMs: aiLatency },
      },
    };
  }

  async listLogs(params: { page: number; pageSize: number; level?: string }): Promise<{ logs: AdminLogRecord[]; totalCount: number }> {
    try {
      const result = await this.errorStore.listRecentLogs(params);
      return {
        logs: result.logs as AdminLogRecord[],
        totalCount: result.totalCount,
      };
    } catch {
      return { logs: [], totalCount: 0 };
    }
  }

  async listAuditLogs(params: { page: number; pageSize: number; search?: string; action?: string; entityType?: string; adminEmail?: string; from?: string }): Promise<{ logs: AdminAuditRecord[]; totalCount: number }> {
    const { page, pageSize, search, action, entityType, adminEmail, from } = params;
    const safePage = Math.max(1, isNaN(page) ? 1 : page);
    const safePageSize = Math.min(100, Math.max(1, isNaN(pageSize) ? 20 : pageSize));
    const offset = (safePage - 1) * safePageSize;

    const conditions: Array<SQL | undefined> = [];
    if (action) conditions.push(eq(auditLogs.action, action));
    if (entityType) conditions.push(eq(auditLogs.entityType, entityType));
    if (adminEmail) conditions.push(eq(users.email, adminEmail));
    if (from) {
      const fromDate = new Date(from);
      if (!isNaN(fromDate.getTime())) {
        conditions.push(gte(auditLogs.createdAt, fromDate));
      }
    }
    if (search) {
      conditions.push(
        or(
          ilike(auditLogs.action, `%${search}%`),
          ilike(auditLogs.entityType, `%${search}%`),
          ilike(users.email, `%${search}%`),
          sql`${auditLogs.details}::text ILIKE ${`%${search}%`}`
        )
      );
    }
    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const [totalRes, rows] = await Promise.all([
      this.db.select({ count: count() }).from(auditLogs)
        .leftJoin(users, eq(auditLogs.actorId, users.id))
        .where(whereClause),
      this.db.select({
        log: auditLogs,
        adminEmail: users.email,
      })
      .from(auditLogs)
      .leftJoin(users, eq(auditLogs.actorId, users.id))
      .where(whereClause)
      .limit(safePageSize)
      .offset(offset)
      .orderBy(sql`${auditLogs.createdAt} DESC, ${auditLogs.id} DESC`),
    ]);

    return {
      totalCount: Number(totalRes[0]?.count ?? 0),
      logs: rows.map(r => ({
        id: r.log.id,
        adminEmail: r.adminEmail || "system",
        action: r.log.action,
        entity: r.log.entityType,
        entityId: r.log.entityId,
        timestamp: r.log.createdAt.toISOString(),
        metadata: (r.log.details as Record<string, unknown> | null) ?? null,
      })),
    };
  }

  async listLessons(params: { page: number; pageSize: number; search?: string }): Promise<{ lessons: AdminLessonRecord[]; totalCount: number }> {
    const { page, pageSize, search } = params;
    const offset = (page - 1) * pageSize;

    const conditions: Array<SQL | undefined> = [isNull(lessons.deletedAt)];
    if (search) {
      conditions.push(ilike(lessons.title, `%${search}%`));
    }
    const whereClause = and(...conditions);

    const [totalRes, rows] = await Promise.all([
      this.db.select({ count: count() }).from(lessons).where(whereClause),
      this.db.select({
        lesson: lessons,
        moduleTitle: modules.title,
        courseName: courses.name,
      })
      .from(lessons)
      .leftJoin(modules, eq(lessons.moduleId, modules.id))
      .leftJoin(courses, eq(modules.courseId, courses.id))
      .where(whereClause)
      .limit(pageSize)
      .offset(offset)
      .orderBy(sql`${lessons.createdAt} DESC`),
    ]);

    return {
      totalCount: totalRes[0].count,
      lessons: rows.map(r => ({
        id: r.lesson.id,
        title: r.lesson.title,
        courseName: r.courseName || undefined,
        moduleTitle: r.moduleTitle || undefined,
        publicationStatus: r.lesson.publicationStatus,
        createdAt: r.lesson.createdAt.toISOString(),
      })),
    };
  }

  async getLesson(id: string): Promise<AdminLessonDetailRecord | null> {
    const rows = await this.db
      .select({
        lesson: lessons,
        moduleTitle: modules.title,
        courseName: courses.name,
      })
      .from(lessons)
      .leftJoin(modules, eq(lessons.moduleId, modules.id))
      .leftJoin(courses, eq(modules.courseId, courses.id))
      .where(and(eq(lessons.id, id), isNull(lessons.deletedAt)))
      .limit(1);

    if (rows.length === 0) return null;
    const r = rows[0];

    const [fcRows, qqRows, gcRows] = await Promise.all([
      this.db
        .select({
          id: flashcards.id,
          question: flashcards.question,
          answer: flashcards.answer,
          explanation: flashcards.explanation,
          difficulty: flashcards.difficulty,
        })
        .from(flashcards)
        .where(and(eq(flashcards.lessonId, id), isNull(flashcards.deletedAt))),
      this.db
        .select({
          id: quizQuestions.id,
          question: quizQuestions.question,
          choices: quizQuestions.choices,
          correctAnswer: quizQuestions.correctAnswer,
          explanation: quizQuestions.explanation,
          difficulty: quizQuestions.difficulty,
        })
        .from(quizQuestions)
        .where(and(eq(quizQuestions.lessonId, id), isNull(quizQuestions.deletedAt)))
        .orderBy(quizQuestions.sortOrder),
      this.db
        .select({ id: generatedContents.id })
        .from(generatedContents)
        .where(
          and(
            eq(generatedContents.materializedLessonId, id),
            eq(generatedContents.status, "accepted"),
            isNull(generatedContents.deletedAt),
          ),
        )
        .limit(1),
    ]);

    return {
      id: r.lesson.id,
      title: r.lesson.title,
      courseName: r.courseName || undefined,
      moduleTitle: r.moduleTitle || undefined,
      moduleId: r.lesson.moduleId,
      publicationStatus: r.lesson.publicationStatus,
      contentMarkdown: r.lesson.contentMarkdown,
      reference: r.lesson.reference || undefined,
      createdAt: r.lesson.createdAt.toISOString(),
      generatedContentId: gcRows[0]?.id || null,
      flashcards: fcRows.map((fc) => ({
        id: fc.id,
        front: fc.question,
        back: fc.answer,
        explanation: fc.explanation,
        difficulty: fc.difficulty,
      })),
      quizQuestions: qqRows.map((qq) => ({
        id: qq.id,
        question: qq.question,
        choices: Array.isArray(qq.choices) ? (qq.choices as string[]) : undefined,
        correctAnswer: qq.correctAnswer,
        explanation: qq.explanation,
        difficulty: qq.difficulty,
      })),
    };
  }

  async updateLessonContent(id: string, contentMarkdown: string): Promise<void> {
    await this.db
      .update(lessons)
      .set({
        contentMarkdown,
        updatedAt: new Date(),
      })
      .where(eq(lessons.id, id));
  }

  async updateLesson(
    id: string,
    updates: { reference?: string | null; title?: string; contentMarkdown?: string },
  ): Promise<void> {
    const fieldsToSet: Record<string, any> = {
      updatedAt: new Date(),
    };
    if (updates.reference !== undefined) {
      fieldsToSet.reference = updates.reference ? updates.reference.trim() : null;
    }
    if (updates.title !== undefined) {
      fieldsToSet.title = updates.title.trim();
    }
    if (updates.contentMarkdown !== undefined) {
      fieldsToSet.contentMarkdown = updates.contentMarkdown;
    }
    await this.db
      .update(lessons)
      .set(fieldsToSet)
      .where(eq(lessons.id, id));
  }

  async listFlashcards(params: { page: number; pageSize: number; search?: string }): Promise<{ flashcards: AdminFlashcardRecord[]; totalCount: number }> {
    const { page, pageSize, search } = params;
    const offset = (page - 1) * pageSize;

    const conditions: Array<SQL | undefined> = [isNull(flashcards.deletedAt)];
    if (search) {
      conditions.push(ilike(flashcards.question, `%${search}%`));
    }
    const whereClause = and(...conditions);

    const [totalRes, rows] = await Promise.all([
      this.db.select({ count: count() }).from(flashcards).where(whereClause),
      this.db.select({
        flashcard: flashcards,
        lessonTitle: lessons.title,
      })
      .from(flashcards)
      .leftJoin(lessons, eq(flashcards.lessonId, lessons.id))
      .where(whereClause)
      .limit(pageSize)
      .offset(offset)
      .orderBy(sql`${flashcards.createdAt} DESC`),
    ]);

    return {
      totalCount: totalRes[0].count,
      flashcards: rows.map(r => ({
        id: r.flashcard.id,
        front: r.flashcard.question,
        back: r.flashcard.answer,
        lessonTitle: r.lessonTitle || undefined,
        createdAt: r.flashcard.createdAt.toISOString(),
      })),
    };
  }

  async listExams(params: { page: number; pageSize: number; search?: string }): Promise<{ exams: AdminExamRecord[]; totalCount: number }> {
    const { page, pageSize, search } = params;
    const offset = (page - 1) * pageSize;

    const conditions: Array<SQL | undefined> = [isNull(quizzes.deletedAt)];
    if (search) {
      conditions.push(ilike(quizzes.title, `%${search}%`));
    }
    const whereClause = and(...conditions);

    const [totalRes, rows] = await Promise.all([
      this.db.select({ count: count() }).from(quizzes).where(whereClause),
      this.db.select({
        exam: quizzes,
      })
      .from(quizzes)
      .where(whereClause)
      .limit(pageSize)
      .offset(offset)
      .orderBy(sql`${quizzes.createdAt} DESC`),
    ]);

    // fetch question counts for rows
    const examIds = rows.map(r => r.exam.id);
    const questionCounts = new Map<string, number>();
    if (examIds.length > 0) {
      const counts = await this.db.select({ quizId: quizQuestions.quizId, count: count() })
        .from(quizQuestions)
        .where(and(inArray(quizQuestions.quizId, examIds), isNull(quizQuestions.deletedAt)))
        .groupBy(quizQuestions.quizId);
      for (const id of examIds) questionCounts.set(id, 0);
      for (const row of counts) questionCounts.set(row.quizId, row.count);
    }

    return {
      totalCount: totalRes[0].count,
      exams: rows.map(r => ({
        id: r.exam.id,
        title: r.exam.title,
        passingScore: 80, // Default passing score
        questionCount: questionCounts.get(r.exam.id) || 0,
        createdAt: r.exam.createdAt.toISOString(),
      })),
    };
  }

  async getCourseHierarchy(courseId: string): Promise<AdminCourseHierarchy | null> {
    const courseRes = await this.db.select().from(courses).where(eq(courses.id, courseId)).limit(1);
    if (!courseRes.length) return null;
    const course = courseRes[0];

    const courseModules = await this.db.select().from(modules)
      .where(and(eq(modules.courseId, courseId), isNull(modules.deletedAt)))
      .orderBy(modules.sortOrder);

    const moduleIds = courseModules.map((m) => m.id);
    let courseLessons: Array<{
      id: string;
      moduleId: string;
      title: string;
      publicationStatus: string;
      createdAt: Date;
      hasContent: boolean;
      flashcards?: number;
      quizzes?: number;
      generatedContentId?: string | null;
    }> = [];
    let dbLessons: Array<{
      id: string;
      moduleId: string;
      title: string;
      publicationStatus: string;
      createdAt: Date;
      hasContent: boolean;
    }> = [];
    if (moduleIds.length > 0) {
      dbLessons = await this.db.select({
        id: lessons.id,
        moduleId: lessons.moduleId,
        title: lessons.title,
        publicationStatus: lessons.publicationStatus,
        createdAt: lessons.createdAt,
        hasContent: sql<boolean>`length(${lessons.contentMarkdown}) > 0`.as('has_content')
      }).from(lessons)
      .where(and(inArray(lessons.moduleId, moduleIds), isNull(lessons.deletedAt)))
      .orderBy(lessons.sortOrder);

      const lessonIds = dbLessons.map((l) => l.id);

      if (lessonIds.length > 0) {
        const [fcCounts, qCounts, gcRows] = await Promise.all([
          this.db.select({ lessonId: flashcards.lessonId, count: count() })
            .from(flashcards)
            .where(and(inArray(flashcards.lessonId, lessonIds), isNull(flashcards.deletedAt)))
            .groupBy(flashcards.lessonId),
          this.db.select({ lessonId: quizQuestions.lessonId, count: count() })
            .from(quizQuestions)
            .where(and(inArray(quizQuestions.lessonId, lessonIds), isNull(quizQuestions.deletedAt)))
            .groupBy(quizQuestions.lessonId),
          this.db.select({
            id: generatedContents.id,
            materializedLessonId: generatedContents.materializedLessonId,
          })
            .from(generatedContents)
            .where(
              and(
                inArray(generatedContents.materializedLessonId, lessonIds),
                eq(generatedContents.status, "accepted"),
                isNull(generatedContents.deletedAt),
              ),
            ),
        ]);

        const fcMap = new Map(fcCounts.map((r) => [r.lessonId, r.count]));
        const qMap = new Map(qCounts.map((r) => [r.lessonId, r.count]));
        const gcMap = new Map(
          gcRows
            .filter((g) => g.materializedLessonId)
            .map((g) => [g.materializedLessonId!, g.id]),
        );

        courseLessons = dbLessons.map((l) => ({
          ...l,
          flashcards: fcMap.get(l.id) || 0,
          quizzes: qMap.get(l.id) || 0,
          hasContent: Boolean(l.hasContent),
          generatedContentId: gcMap.get(l.id) || null,
        }));
      } else {
        courseLessons = dbLessons.map((l) => ({
          ...l,
          flashcards: 0,
          quizzes: 0,
          hasContent: Boolean(l.hasContent),
          generatedContentId: null,
        }));
      }
    }

    const [courseGroups, courseFcCount, courseQCount, unassignedQuestionsCount, totalQuestionsCount] = await Promise.all([
      this.db.select().from(subCourseGroups)
        .where(and(eq(subCourseGroups.courseId, courseId), isNull(subCourseGroups.deletedAt)))
        .orderBy(subCourseGroups.sortOrder),
      this.db.select({ count: count() })
        .from(flashcards)
        .where(and(eq(flashcards.courseId, courseId), isNull(flashcards.lessonId), isNull(flashcards.deletedAt))),
      this.db.select({ count: count() })
        .from(quizzes)
        .where(and(eq(quizzes.courseId, courseId), isNull(quizzes.deletedAt))),
      this.db.select({ count: sql<number>`count(${quizQuestions.id})::int` })
        .from(quizzes)
        .innerJoin(
          quizQuestions,
          and(
            eq(quizQuestions.quizId, quizzes.id),
            isNull(quizQuestions.deletedAt),
          ),
        )
        .where(
          and(
            eq(quizzes.courseId, courseId),
            isNull(quizzes.deletedAt),
            isNull(quizQuestions.lessonId),
          ),
        ),
      this.db.select({ count: sql<number>`count(${quizQuestions.id})::int` })
        .from(quizzes)
        .innerJoin(
          quizQuestions,
          and(
            eq(quizQuestions.quizId, quizzes.id),
            isNull(quizQuestions.deletedAt),
          ),
        )
        .where(
          and(
            eq(quizzes.courseId, courseId),
            isNull(quizzes.deletedAt),
          ),
        ),
    ]);

    const acceptedCourseContents = await this.db
      .select({
        id: generatedContents.id,
        type: generatedContents.type,
        documentId: generatedContents.documentId,
        materializedLessonId: generatedContents.materializedLessonId,
      })
      .from(generatedContents)
      .where(
        and(
          eq(generatedContents.courseId, courseId),
          eq(generatedContents.status, "accepted"),
          isNull(generatedContents.deletedAt),
        ),
      );

    const moduleUnapprovableCountMap = new Map<string, number>();

    if (acceptedCourseContents.length > 0) {
      const candidateGcIds = acceptedCourseContents.map((g) => g.id);
      const [fcRows, qqRows] = await Promise.all([
        this.db
          .select({
            generatedContentId: flashcards.generatedContentId,
            lessonId: flashcards.lessonId,
          })
          .from(flashcards)
          .where(
            and(
              inArray(flashcards.generatedContentId, candidateGcIds),
              isNull(flashcards.deletedAt),
            ),
          ),
        this.db
          .select({
            generatedContentId: quizQuestions.generatedContentId,
            lessonId: quizQuestions.lessonId,
          })
          .from(quizQuestions)
          .where(
            and(
              inArray(quizQuestions.generatedContentId, candidateGcIds),
              isNull(quizQuestions.deletedAt),
            ),
          ),
      ]);

      const flashcardsByGc = new Map<string, Array<{ lessonId: string | null }>>();
      for (const fc of fcRows) {
        if (fc.generatedContentId) {
          const list = flashcardsByGc.get(fc.generatedContentId) || [];
          list.push({ lessonId: fc.lessonId });
          flashcardsByGc.set(fc.generatedContentId, list);
        }
      }

      const quizQuestionsByGc = new Map<string, Array<{ lessonId: string | null }>>();
      for (const qq of qqRows) {
        if (qq.generatedContentId) {
          const list = quizQuestionsByGc.get(qq.generatedContentId) || [];
          list.push({ lessonId: qq.lessonId });
          quizQuestionsByGc.set(qq.generatedContentId, list);
        }
      }

      const lessonsByModule = new Map<string, Set<string>>();
      for (const m of courseModules) {
        lessonsByModule.set(m.id, new Set());
      }
      for (const l of dbLessons) {
        lessonsByModule.get(l.moduleId)?.add(l.id);
      }

      for (const m of courseModules) {
        const moduleLessonIds = lessonsByModule.get(m.id) || new Set<string>();
        const otherModules = courseModules.filter((om) => om.id !== m.id);
        const otherLessonIds = new Set<string>();
        for (const om of otherModules) {
          const oIds = lessonsByModule.get(om.id) || new Set<string>();
          for (const id of oIds) otherLessonIds.add(id);
        }

        const otherModuleDocIds = new Set<string>();
        for (const om of otherModules) {
          if (om.documentId) otherModuleDocIds.add(om.documentId);
        }
        const isDocumentShared = Boolean(
          m.documentId && otherModuleDocIds.has(m.documentId),
        );

        const ownershipContext = {
          targetModuleId: m.id,
          targetModuleDocId: m.documentId,
          moduleLessonIds,
          otherLessonIds,
          otherModuleDocIds,
          isDocumentShared,
        };

        let count = 0;
        for (const gc of acceptedCourseContents) {
          if (
            isContentOwnedByModule(
              gc,
              ownershipContext,
              flashcardsByGc,
              quizQuestionsByGc,
            )
          ) {
            count++;
          }
        }
        moduleUnapprovableCountMap.set(m.id, count);
      }
    }

    return {
      id: course.id,
      name: course.name,
      subject: course.subject,
      courseFlashcardCount: courseFcCount[0]?.count || 0,
      courseQuizCount: courseQCount[0]?.count || 0,
      courseQuizQuestionCount: unassignedQuestionsCount[0]?.count || 0,
      totalQuizQuestionCount: totalQuestionsCount[0]?.count || 0,
      groups: courseGroups.map((g) => ({
        id: g.id,
        title: g.title,
        sortOrder: g.sortOrder,
      })),
      modules: courseModules.map((m) => ({
        id: m.id,
        title: m.title,
        sortOrder: m.sortOrder,
        subCourseGroupId: m.subCourseGroupId ?? null,
        unapprovableContentCount: moduleUnapprovableCountMap.get(m.id) || 0,
        lessons: courseLessons.filter((l) => l.moduleId === m.id).map((l) => ({
          id: l.id,
          title: l.title,
          publicationStatus: l.publicationStatus,
          flashcardCount: l.flashcards || 0,
          quizCount: l.quizzes || 0,
          hasContent: l.hasContent || false,
          createdAt: l.createdAt.toISOString(),
          generatedContentId: l.generatedContentId || null,
        })),
      }))
    };
  }

  async getGenerationJob(id: string): Promise<AdminGenerationDetail | null> {
    const res = await this.db.select({
      job: generationJobs,
      documentName: documents.originalName,
      documentId: documents.id,
      documentSizeBytes: documents.sizeBytes,
      documentMimeType: documents.mimeType,
      userEmail: users.email,
      userId: users.id,
      userGlobalRole: users.globalRole,
      courseId: courses.id,
      courseName: courses.name,
      organizationId: organizations.id,
      organizationName: organizations.name,
    })
    .from(generationJobs)
    .leftJoin(documents, eq(generationJobs.documentId, documents.id))
    .leftJoin(users, eq(documents.ownerUserId, users.id))
    .leftJoin(courses, eq(generationJobs.courseId, courses.id))
    .leftJoin(organizations, eq(generationJobs.organizationId, organizations.id))
    .where(and(eq(generationJobs.id, id), isNull(generationJobs.deletedAt)))
    .limit(1);

    if (res.length === 0) return null;

    const row = res[0];
    let durationMs: number | undefined;
    if (row.job.startedAt && row.job.completedAt) {
      durationMs = row.job.completedAt.getTime() - row.job.startedAt.getTime();
    }

    const isOwnerAdmin =
      row.userGlobalRole === Roles.platform_admin ||
      row.userGlobalRole === Roles.course_editor ||
      Boolean(row.job.generationKey && row.job.generationKey.includes(":admin:"));

    // 1. Fetch wallet transactions for this specific generation job
    const jobTxRows = await this.db
      .select({
        id: walletTransactions.id,
        type: walletTransactions.type,
        amount: walletTransactions.amount,
        source: walletTransactions.source,
        referenceType: walletTransactions.referenceType,
        referenceId: walletTransactions.referenceId,
        idempotencyKey: walletTransactions.idempotencyKey,
      })
      .from(walletTransactions)
      .where(
        or(
          and(
            eq(walletTransactions.referenceType, "generation_job"),
            eq(walletTransactions.referenceId, id),
          ),
          eq(walletTransactions.idempotencyKey, `generation-debit:${id}`),
          eq(walletTransactions.idempotencyKey, `generation-refund:${id}`),
        ),
      );

    const userCost = resolveUserCostFromTransactions(id, jobTxRows, isOwnerAdmin);

    // 2. Fetch all operations and financial summary for this file (document)
    let fileFinancialSummary: FileFinancialSummary | undefined;
    if (row.documentId) {
      const fileJobs = await this.db
        .select({
          id: generationJobs.id,
          type: generationJobs.type,
          status: generationJobs.status,
          createdAt: generationJobs.createdAt,
          generationKey: generationJobs.generationKey,
        })
        .from(generationJobs)
        .where(
          and(
            eq(generationJobs.documentId, row.documentId),
            isNull(generationJobs.deletedAt),
          ),
        )
        .orderBy(desc(generationJobs.createdAt));

      const fileJobIds = fileJobs.map((j) => j.id);

      let allDocTx: Array<{
        id: string;
        type: string;
        amount: number;
        source: string;
        referenceType: string;
        referenceId: string;
        idempotencyKey: string | null;
      }> = [];

      if (fileJobIds.length > 0) {
        const debitKeys = fileJobIds.map((jId) => `generation-debit:${jId}`);
        const refundKeys = fileJobIds.map((jId) => `generation-refund:${jId}`);
        allDocTx = await this.db
          .select({
            id: walletTransactions.id,
            type: walletTransactions.type,
            amount: walletTransactions.amount,
            source: walletTransactions.source,
            referenceType: walletTransactions.referenceType,
            referenceId: walletTransactions.referenceId,
            idempotencyKey: walletTransactions.idempotencyKey,
          })
          .from(walletTransactions)
          .where(
            or(
              and(
                eq(walletTransactions.referenceType, "generation_job"),
                inArray(walletTransactions.referenceId, fileJobIds),
              ),
              inArray(walletTransactions.idempotencyKey, [...debitKeys, ...refundKeys]),
            ),
          );
      }

      let hasUnavailableRecords = false;
      let hasRefundedRecords = false;

      const operations: FileOperationFinancialRecord[] = fileJobs.map((fj) => {
        const fjAdmin =
          isOwnerAdmin || Boolean(fj.generationKey && fj.generationKey.includes(":admin:"));
        const fjCost = resolveUserCostFromTransactions(fj.id, allDocTx, fjAdmin);
        if (!fjCost.isAvailable) {
          hasUnavailableRecords = true;
        }
        if (fjCost.status === "refunded" || (fjCost.refundedAmountToman ?? 0) > 0) {
          hasRefundedRecords = true;
        }
        return {
          jobId: fj.id,
          type: fj.type,
          status: fj.status,
          createdAt: fj.createdAt.toISOString(),
          userCost: fjCost,
        };
      });

      // Strict deduplication of distinct transactions across this file's operations
      const seenTxIds = new Set<string>();
      let totalDebitedToman = 0;
      let totalRefundedToman = 0;

      for (const tx of allDocTx) {
        if (!seenTxIds.has(tx.id)) {
          seenTxIds.add(tx.id);
          if (tx.type === "debit" || tx.source === "content_generation") {
            totalDebitedToman += tx.amount || 0;
          } else if (tx.type === "refund" || tx.source === "generation_refund") {
            totalRefundedToman += tx.amount || 0;
          }
        }
      }

      const totalNetPaidToman = Math.max(0, totalDebitedToman - totalRefundedToman);
      const formattedTotalNetPaid = `${toPersianDigits(totalNetPaidToman.toLocaleString("en-US"))} تومان`;

      fileFinancialSummary = {
        documentId: row.documentId,
        documentName: row.documentName || "سند نامشخص",
        totalOperationsCount: fileJobs.length,
        totalDebitedToman,
        totalRefundedToman,
        totalNetPaidToman,
        formattedTotalNetPaid,
        hasUnavailableRecords,
        hasRefundedRecords,
        isComplete: !hasUnavailableRecords,
        operations,
      };
    }

    // 3. Query generated contents for model and token usage if available
    let genModel: string | undefined;
    let inputTokens: number | undefined;
    let outputTokens: number | undefined;
    let totalTokens: number | undefined;
    let payload: unknown | undefined;

    if (row.documentId) {
      const genContents = await this.db
        .select({
          type: generatedContents.type,
          model: generatedContents.model,
          tokenUsage: generatedContents.tokenUsage,
          payload: generatedContents.payload,
          generationKey: generatedContents.generationKey,
        })
        .from(generatedContents)
        .where(
          and(
            eq(generatedContents.documentId, row.documentId),
            isNull(generatedContents.deletedAt),
          ),
        );

      const matchingGen = row.job.generationKey
        ? genContents.filter((g) => g.generationKey === row.job.generationKey)
        : genContents;

      const candidates = matchingGen.length > 0 ? matchingGen : genContents;
      if (candidates.length > 0) {
        genModel = candidates.find((c) => c.model)?.model || undefined;
        let inT = 0;
        let outT = 0;
        let hasTokens = false;
        for (const c of candidates) {
          const u = c.tokenUsage as {
            inputTokens?: number;
            outputTokens?: number;
            prompt_tokens?: number;
            completion_tokens?: number;
          } | null;
          if (u) {
            const inp = u.inputTokens ?? u.prompt_tokens ?? 0;
            const outp = u.outputTokens ?? u.completion_tokens ?? 0;
            if (inp > 0 || outp > 0) {
              inT += inp;
              outT += outp;
              hasTokens = true;
            }
          }
        }
        if (hasTokens) {
          inputTokens = inT;
          outputTokens = outT;
          totalTokens = inT + outT;
        }
        payload = candidates[0].payload;
      }
    }

    // Retrieve multi-source documents if present
    const sourcesRows = await this.db.select({
      sourceId: generationJobSources.id,
      documentId: generationJobSources.documentId,
      role: generationJobSources.role,
      orderIndex: generationJobSources.orderIndex,
      originalName: documents.originalName,
      mimeType: documents.mimeType,
      sizeBytes: documents.sizeBytes,
      status: documents.status,
    })
    .from(generationJobSources)
    .leftJoin(documents, eq(generationJobSources.documentId, documents.id))
    .where(eq(generationJobSources.generationJobId, id))
    .orderBy(asc(generationJobSources.orderIndex));

    const sources = sourcesRows.map((s) => ({
      documentId: s.documentId,
      originalName: s.originalName || "فایل منبع",
      role: s.role,
      orderIndex: s.orderIndex,
      sizeBytes: s.sizeBytes ?? undefined,
      mimeType: s.mimeType ?? undefined,
      status: s.status ?? undefined,
    }));

    const docInfo = row.documentId && row.documentName ? {
      id: row.documentId,
      originalName: row.documentName,
      sizeBytes: row.documentSizeBytes ?? undefined,
      mimeType: row.documentMimeType ?? undefined,
    } : undefined;

    return {
      id: row.job.id,
      type: row.job.type,
      status: row.job.status,
      organizationId: row.job.organizationId,
      documentId: row.job.documentId,
      courseId: row.job.courseId,
      questionPatternId: row.job.questionPatternId ?? null,
      questionPatternVersion: row.job.questionPatternVersion ?? null,
      errorMessage: row.job.errorMessage ?? null,
      createdAt: row.job.createdAt.toISOString(),
      completedAt: row.job.completedAt ? row.job.completedAt.toISOString() : null,
      startedAt: row.job.startedAt?.toISOString(),
      durationMs,
      retryCount: row.job.attempts,
      errorType: row.job.errorCode || undefined,
      documentName: row.documentName ?? undefined,
      userEmail: row.userEmail ?? undefined,
      document: docInfo,
      user: row.userId && row.userEmail ? { id: row.userId, email: row.userEmail } : undefined,
      course: row.courseId ? { id: row.courseId, name: row.courseName || undefined } : undefined,
      organization: row.organizationId && row.organizationName ? { id: row.organizationId, name: row.organizationName } : undefined,
      sources: sources.length > 0 ? sources : undefined,
      model: genModel,
      inputTokens,
      outputTokens,
      totalTokens,
      payload,
      userCost,
      fileFinancialSummary,
    };
  }

  async getAnalytics(): Promise<AdminAnalytics> {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const d7 = new Date(today);
    d7.setDate(today.getDate() - 7);
    const d30 = new Date(today);
    d30.setDate(today.getDate() - 30);

    const getStats = async (date: Date) => {
      const [u, cu, l, f, q, g, gs, gf] = await Promise.all([
        this.db.select({ count: count() }).from(users).where(and(gte(users.createdAt, date), isNull(users.deletedAt))).then(r => r[0].count),
        this.db.select({ count: count() }).from(courses).where(and(gte(courses.createdAt, date), isNull(courses.deletedAt))).then(r => r[0].count),
        this.db.select({ count: count() }).from(lessons).where(and(gte(lessons.createdAt, date), isNull(lessons.deletedAt))).then(r => r[0].count),
        this.db.select({ count: count() }).from(flashcards).where(and(gte(flashcards.createdAt, date), isNull(flashcards.deletedAt))).then(r => r[0].count),
        this.db.select({ count: count() }).from(quizzes).where(and(gte(quizzes.createdAt, date), isNull(quizzes.deletedAt))).then(r => r[0].count),
        this.db.select({ count: count() }).from(generationJobs).where(and(gte(generationJobs.createdAt, date), isNull(generationJobs.deletedAt))).then(r => r[0].count),
        this.db.select({ count: count() }).from(generationJobs).where(and(gte(generationJobs.createdAt, date), or(eq(generationJobs.status, 'succeeded'), eq(generationJobs.status, 'completed')), isNull(generationJobs.deletedAt))).then(r => r[0].count),
        this.db.select({ count: count() }).from(generationJobs).where(and(gte(generationJobs.createdAt, date), eq(generationJobs.status, 'failed'), isNull(generationJobs.deletedAt))).then(r => r[0].count),
      ]);
      return { newUsers: u, courses: cu, lessons: l, flashcards: f, quizzes: q, aiJobs: g, aiSuccess: gs, aiFailed: gf };
    };

    const [total, tToday, t7, t30] = await Promise.all([
      (async () => {
        const [u, cu, l, f, q] = await Promise.all([
          this.db.select({ count: count() }).from(users).where(isNull(users.deletedAt)).then(r => r[0].count),
          this.db.select({ count: count() }).from(courses).where(isNull(courses.deletedAt)).then(r => r[0].count),
          this.db.select({ count: count() }).from(lessons).where(isNull(lessons.deletedAt)).then(r => r[0].count),
          this.db.select({ count: count() }).from(flashcards).where(isNull(flashcards.deletedAt)).then(r => r[0].count),
          this.db.select({ count: count() }).from(quizzes).where(isNull(quizzes.deletedAt)).then(r => r[0].count),
        ]);
        return {
          totalUsers: u,
          totalCourses: cu,
          totalLessons: l,
          totalFlashcards: f,
          totalQuizzes: q,
        };
      })(),
      getStats(today),
      getStats(d7),
      getStats(d30),
    ]);

    return { total, today: tToday, last7Days: t7, last30Days: t30 };
  }

  async getAiAnalytics(): Promise<AdminAiAnalytics> {
    const [overviewRows, byTypeRows, tokenRows] = await Promise.all([
      this.db
        .select({
          totalJobs: count(),
          successful: sql<number>`count(case when ${generationJobs.status} in ('succeeded', 'completed') then 1 end)`,
          failed: sql<number>`count(case when ${generationJobs.status} = 'failed' then 1 end)`,
          processing: sql<number>`count(case when ${generationJobs.status} in ('running', 'processing') then 1 end)`,
          queued: sql<number>`count(case when ${generationJobs.status} = 'queued' then 1 end)`,
          averageDurationMs: sql<number>`coalesce(avg(case when ${generationJobs.completedAt} is not null and ${generationJobs.startedAt} is not null then extract(epoch from (${generationJobs.completedAt} - ${generationJobs.startedAt})) * 1000 end), 0)`,
        })
        .from(generationJobs)
        .where(isNull(generationJobs.deletedAt)),

      this.db
        .select({
          type: generationJobs.type,
          total: count(),
          success: sql<number>`count(case when ${generationJobs.status} in ('succeeded', 'completed') then 1 end)`,
        })
        .from(generationJobs)
        .where(isNull(generationJobs.deletedAt))
        .groupBy(generationJobs.type),

      this.db
        .select({
          tokenRecordsCount: sql<number>`count(case when ${generatedContents.tokenUsage} is not null then 1 end)`,
          totalInput: sql<number>`coalesce(sum(case when (${generatedContents.tokenUsage}->>'inputTokens') ~ '^[0-9]+$' then (${generatedContents.tokenUsage}->>'inputTokens')::numeric when (${generatedContents.tokenUsage}->>'prompt_tokens') ~ '^[0-9]+$' then (${generatedContents.tokenUsage}->>'prompt_tokens')::numeric else 0 end), 0)`,
          totalOutput: sql<number>`coalesce(sum(case when (${generatedContents.tokenUsage}->>'outputTokens') ~ '^[0-9]+$' then (${generatedContents.tokenUsage}->>'outputTokens')::numeric when (${generatedContents.tokenUsage}->>'completion_tokens') ~ '^[0-9]+$' then (${generatedContents.tokenUsage}->>'completion_tokens')::numeric else 0 end), 0)`,
        })
        .from(generatedContents)
        .where(isNull(generatedContents.deletedAt)),
    ]);

    const overview = overviewRows?.[0] ?? {
      totalJobs: 0,
      successful: 0,
      failed: 0,
      processing: 0,
      queued: 0,
      averageDurationMs: 0,
    };

    const totalJobs = Number(overview.totalJobs) || 0;
    const successful = Number(overview.successful) || 0;
    const failed = Number(overview.failed) || 0;
    const processing = Number(overview.processing) || 0;
    const queued = Number(overview.queued) || 0;
    const averageDurationMs = Number(overview.averageDurationMs) || 0;
    const finishedJobs = successful + failed;
    const successRate = finishedJobs > 0
      ? Math.round((successful / finishedJobs) * 1000) / 10
      : 0;

    const byType: Record<string, { total: number; success: number }> = {};
    if (Array.isArray(byTypeRows)) {
      for (const row of byTypeRows) {
        if (row?.type) {
          byType[row.type] = {
            total: Number(row.total) || 0,
            success: Number(row.success) || 0,
          };
        }
      }
    }

    const tokenData = tokenRows?.[0];
    const tokenCount = Number(tokenData?.tokenRecordsCount) || 0;
    const input = Number(tokenData?.totalInput) || 0;
    const output = Number(tokenData?.totalOutput) || 0;
    const hasTokenData = tokenCount > 0 || input > 0 || output > 0;

    return {
      overview: {
        totalJobs,
        successful,
        failed,
        processing,
        queued,
        successRate,
        averageDurationMs,
      },
      byType,
      tokens: {
        available: hasTokenData,
        input: hasTokenData ? input : 0,
        output: hasTokenData ? output : 0,
        total: hasTokenData ? input + output : 0,
      },
    };
  }

  // ---------------------------------------------------------------------------
  // Phase 4: Mutations
  // ---------------------------------------------------------------------------

  async updateUserRole(adminId: string, targetUserId: string, newRole: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const memberships = await tx.select().from(organizationMemberships)
        .where(eq(organizationMemberships.userId, targetUserId));

      if (newRole === Roles.platform_admin) {
        await tx.update(users)
          .set({ globalRole: Roles.platform_admin, updatedAt: new Date() })
          .where(eq(users.id, targetUserId));
      } else if (newRole === Roles.content_worker) {
        await tx.update(users)
          .set({ globalRole: Roles.content_worker, updatedAt: new Date() })
          .where(eq(users.id, targetUserId));
      } else if (newRole === Roles.student) {
        await tx.update(users)
          .set({ globalRole: null, updatedAt: new Date() })
          .where(eq(users.id, targetUserId));

        if (memberships.length === 1) {
          await tx.update(organizationMemberships)
            .set({ role: Roles.student, updatedAt: new Date() })
            .where(eq(organizationMemberships.id, memberships[0].id));
        }
      } else {
        if (memberships.length === 0) {
          throw new Error("user_has_no_org");
        }
        if (memberships.length > 1) {
          throw new Error("multi_org_requires_explicit_handling");
        }

        await tx.update(users)
          .set({ globalRole: null, updatedAt: new Date() })
          .where(eq(users.id, targetUserId));

        await tx.update(organizationMemberships)
          .set({ role: newRole, updatedAt: new Date() })
          .where(eq(organizationMemberships.id, memberships[0].id));
      }

      await tx.insert(auditLogs).values({
        id: randomUUID(),
        actorId: adminId,
        action: "USER_ROLE_CHANGED",
        entityType: "user",
        entityId: targetUserId,
        details: { newRole, organizationId: memberships.length > 0 ? memberships[0].organizationId : null },
        createdAt: new Date()
      });
    });
  }

  async deleteUser(adminId: string, targetUserId: string): Promise<void> {
    const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!targetUserId || !UUID_REGEX.test(targetUserId)) {
      throw new DomainError("bad_request", "شناسه کاربر نامعتبر است.");
    }
    if (adminId === targetUserId) {
      throw new DomainError("conflict", "امکان حذف حساب کاربری مدیر جاری وجود ندارد.");
    }

    await this.db.transaction(async (tx) => {
      const userRows = await tx.select().from(users).where(eq(users.id, targetUserId)).for("update");
      if (userRows.length === 0) {
        throw new DomainError("not_found", "کاربر مورد نظر یافت نشد.");
      }

      // Check financial & operational constraints
      const walletRows = await tx.select().from(wallets).where(eq(wallets.userId, targetUserId));
      if (walletRows.length > 0 && walletRows[0].balance > 0) {
        throw new DomainError(
          "conflict",
          "حساب کاربر دارای موجودی فعال در کیف پول است. لطفاً ابتدا موجودی را تسویه کنید.",
        );
      }

      const now = new Date();
      const activeSubs = await tx
        .select()
        .from(userSubscriptions)
        .where(
          and(
            eq(userSubscriptions.userId, targetUserId),
            eq(userSubscriptions.status, "active"),
            gte(userSubscriptions.expiresAt, now),
          ),
        );
      if (activeSubs.length > 0) {
        throw new DomainError(
          "conflict",
          "حساب کاربر دارای اشتراک فعال است. لطفاً ابتدا اشتراک کاربر را لغو کنید.",
        );
      }

      const paidPayments = await tx
        .select()
        .from(payments)
        .where(
          and(
            eq(payments.userId, targetUserId),
            or(eq(payments.status, "paid"), eq(payments.status, "approved")),
          ),
        );
      if (paidPayments.length > 0) {
        throw new DomainError(
          "conflict",
          "حساب کاربر دارای سوابق پرداخت مالی قطعی است. به دلیل الزامات قانونی نگهداری اسناد مالی، حذف مستقیم این حساب مجاز نیست.",
        );
      }

      const userClassrooms = await tx
        .select()
        .from(classrooms)
        .where(
          and(eq(classrooms.teacherId, targetUserId), eq(classrooms.status, "active")),
        );
      if (userClassrooms.length > 0) {
        throw new DomainError(
          "conflict",
          "کاربر دارای کلاس‌های آموزشی فعال به عنوان معلم است. لطفاً ابتدا کلاس‌ها را آرشیو یا منتقل کنید.",
        );
      }

      const publishedReleases = await tx
        .select()
        .from(courseReleases)
        .where(eq(courseReleases.publishedBy, targetUserId));
      if (publishedReleases.length > 0) {
        throw new DomainError(
          "conflict",
          "کاربر به عنوان ناشر نسخه دوره‌های آموزشی ثبت شده است و امکان حذف حساب آن وجود ندارد.",
        );
      }

      // Check Protected Pack License ownership (ON DELETE RESTRICT)
      const [ownedProtectedPackLicense] = await tx
        .select({ id: protectedPackLicenses.id })
        .from(protectedPackLicenses)
        .where(eq(protectedPackLicenses.ownerUserId, targetUserId))
        .limit(1);

      if (ownedProtectedPackLicense) {
        throw new DomainError(
          "conflict",
          "کاربر مالک یک یا چند لایسنس بسته محافظت‌شده است و امکان حذف حساب آن وجود ندارد.",
        );
      }

      // 1. Detach non-cascading FK references to users.id
      // Anonymize actor in audit logs to preserve historical audit logs without breaking FK constraint
      await tx
        .update(auditLogs)
        .set({ actorId: null })
        .where(eq(auditLogs.actorId, targetUserId));

      // Anonymize reviewer/acceptor/editor in generated contents
      await tx
        .update(generatedContents)
        .set({ acceptedBy: null })
        .where(eq(generatedContents.acceptedBy, targetUserId));
      await tx
        .update(generatedContents)
        .set({ reviewedBy: null })
        .where(eq(generatedContents.reviewedBy, targetUserId));
      await tx
        .update(generatedContents)
        .set({ editedBy: null })
        .where(eq(generatedContents.editedBy, targetUserId));

      // Anonymize feedbacks respondedBy
      await tx
        .update(feedbacks)
        .set({ respondedBy: null })
        .where(eq(feedbacks.respondedBy, targetUserId));

      // Anonymize payments reviewedBy
      await tx
        .update(payments)
        .set({ reviewedBy: null })
        .where(eq(payments.reviewedBy, targetUserId));

      // Anonymize systemConfigurations updatedBy
      await tx
        .update(systemConfigurations)
        .set({ updatedBy: null })
        .where(eq(systemConfigurations.updatedBy, targetUserId));

      // 2. Delete user row (cascading tables will be removed atomically)
      await tx.delete(users).where(eq(users.id, targetUserId));

      // 3. Record admin audit log in the transaction
      await tx.insert(auditLogs).values({
        id: randomUUID(),
        actorId: adminId,
        action: "admin.delete_user",
        entityType: "user",
        entityId: targetUserId,
        details: {
          admin_user_id: adminId,
          target_user_id: targetUserId,
          reason: "account_deleted_by_platform_admin",
        },
        createdAt: new Date(),
      });
    });
  }

  async updateCourseMetadata(
    adminId: string,
    courseId: string,
    payload: { name?: string; slug?: string; subject?: string; targetAcademicFields?: string[] },
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const updateData: {
        updatedAt: Date;
        name?: string;
        slug?: string;
        subject?: string;
        targetAcademicFields?: any;
      } = { updatedAt: new Date() };
      if (payload.name !== undefined) updateData.name = payload.name;
      if (payload.subject !== undefined) updateData.subject = payload.subject;
      if (payload.targetAcademicFields !== undefined) {
        updateData.targetAcademicFields = normalizeAcademicFields(payload.targetAcademicFields);
      }

      if (payload.slug !== undefined) {
        const cleanSlug = normalizeCourseSlug(payload.slug);
        if (!isValidCourseSlug(cleanSlug)) {
          throw new DomainError("bad_request", "Invalid course slug format");
        }
        const [curr] = await tx
          .select({ slug: courses.slug })
          .from(courses)
          .where(and(eq(courses.id, courseId), isNull(courses.deletedAt)))
          .limit(1)
          .for("update");

        if (!curr) throw new Error("not_found");

        if (curr.slug !== cleanSlug) {
          // Lock both current and target slugs in sorted order to eliminate deadlocks.
          await acquireCourseSlugLocks(tx, [curr.slug, cleanSlug]);

          if (await isCourseSlugOccupiedInTx(tx, cleanSlug, courseId)) {
            throw new DomainError(
              "conflict",
              "این شناسه (اسلاگ) قبلاً استفاده شده است.",
            );
          }

          try {
            await tx.transaction(async (sp) => {
              // Prevent redirect loop: remove cleanSlug from redirects for this course
              await sp
                .delete(courseSlugRedirects)
                .where(
                  and(
                    eq(courseSlugRedirects.courseId, courseId),
                    eq(courseSlugRedirects.slug, cleanSlug),
                  ),
                );
              // Insert previous slug into historical redirects
              if (curr.slug && curr.slug.trim()) {
                await sp
                  .insert(courseSlugRedirects)
                  .values({
                    courseId,
                    slug: curr.slug.trim(),
                  })
                  .onConflictDoNothing();
              }
              updateData.slug = cleanSlug;
            });
          } catch (err) {
            if (isPgUniqueViolationFor(err, COURSE_SLUG_UNIQUE_CONSTRAINTS)) {
              throw new DomainError(
                "conflict",
                "این شناسه (اسلاگ) قبلاً استفاده شده است.",
              );
            }
            throw err;
          }
        }
      }

      let res: { id: string } | undefined;
      try {
        [res] = await tx.update(courses)
          .set(updateData)
          .where(eq(courses.id, courseId))
          .returning({ id: courses.id });
      } catch (err) {
        if (isPgUniqueViolationFor(err, COURSE_SLUG_UNIQUE_CONSTRAINTS)) {
          throw new DomainError(
            "conflict",
            "این شناسه (اسلاگ) قبلاً استفاده شده است.",
          );
        }
        throw err;
      }

      if (!res) throw new Error("not_found");

      await tx.insert(auditLogs).values({
        id: randomUUID(),
        actorId: adminId,
        action: "COURSE_UPDATED",
        entityType: "course",
        entityId: courseId,
        details: payload,
        createdAt: new Date()
      });
    });
  }

  async retryDocumentProcessing(adminId: string, documentId: string): Promise<void> {
    await this.db.insert(auditLogs).values({
      id: randomUUID(),
      actorId: adminId,
      action: "DOCUMENT_RETRY_REQUESTED",
      entityType: "document",
      entityId: documentId,
      details: {},
      createdAt: new Date()
    });
  }

  async retryGenerationJob(adminId: string, jobId: string): Promise<void> {
    await this.db.insert(auditLogs).values({
      id: randomUUID(),
      actorId: adminId,
      action: "GENERATION_RETRY_REQUESTED",
      entityType: "generation_job",
      entityId: jobId,
      details: {},
      createdAt: new Date()
    });
  }

  // ---------------------------------------------------------------------------
  // Monetization & Commerce Methods
  // ---------------------------------------------------------------------------

  async getCommerceStats(): Promise<AdminCommerceStats> {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const currentMonth = new Date(now.getFullYear(), now.getMonth(), 1);

    const [
      totalRevRow,
      todayRevRow,
      monthRevRow,
      subRevRow,
      courseRevRow,
      packRevRow,
      ordersSuccessfulCount,
      ordersPendingCount,
      failedPaymentsCount,
      activeSubsCount,
      lifetimePurchasesCount,
    ] = await Promise.all([
      // Total Revenue from paid payments
      this.db
        .select({ total: sql<number>`COALESCE(SUM(${payments.amount}), 0)` })
        .from(payments)
        .where(eq(payments.status, "paid"))
        .then((res) => Number(res[0]?.total ?? 0)),

      // Today Revenue
      this.db
        .select({ total: sql<number>`COALESCE(SUM(${payments.amount}), 0)` })
        .from(payments)
        .where(and(eq(payments.status, "paid"), gte(payments.paidAt, today)))
        .then((res) => Number(res[0]?.total ?? 0)),

      // Current Month Revenue
      this.db
        .select({ total: sql<number>`COALESCE(SUM(${payments.amount}), 0)` })
        .from(payments)
        .where(and(eq(payments.status, "paid"), gte(payments.paidAt, currentMonth)))
        .then((res) => Number(res[0]?.total ?? 0)),

      // Subscription Revenue (join payments -> orders -> products)
      this.db
        .select({ total: sql<number>`COALESCE(SUM(${payments.amount}), 0)` })
        .from(payments)
        .innerJoin(orders, eq(payments.orderId, orders.id))
        .innerJoin(products, eq(orders.productId, products.id))
        .where(and(eq(payments.status, "paid"), eq(products.type, "subscription")))
        .then((res) => Number(res[0]?.total ?? 0)),

      // Course Revenue
      this.db
        .select({ total: sql<number>`COALESCE(SUM(${payments.amount}), 0)` })
        .from(payments)
        .innerJoin(orders, eq(payments.orderId, orders.id))
        .innerJoin(products, eq(orders.productId, products.id))
        .where(and(eq(payments.status, "paid"), eq(products.type, "course")))
        .then((res) => Number(res[0]?.total ?? 0)),

      // Content Pack Revenue
      this.db
        .select({ total: sql<number>`COALESCE(SUM(${payments.amount}), 0)` })
        .from(payments)
        .innerJoin(orders, eq(payments.orderId, orders.id))
        .innerJoin(products, eq(orders.productId, products.id))
        .where(and(eq(payments.status, "paid"), eq(products.type, "content_pack")))
        .then((res) => Number(res[0]?.total ?? 0)),

      // Successful Paid Orders (exclude 100%-coupon free orders)
      this.db
        .select({ count: count() })
        .from(orders)
        .where(
          and(
            eq(orders.status, "paid"),
            sql`COALESCE(${orders.metadata}->>'method', '') <> 'coupon_free'`,
          ),
        )
        .then((res) => Number(res[0]?.count ?? 0)),

      // Pending Orders
      this.db
        .select({ count: count() })
        .from(orders)
        .where(eq(orders.status, "pending"))
        .then((res) => Number(res[0]?.count ?? 0)),

      // Failed / Cancelled Payments
      this.db
        .select({ count: count() })
        .from(payments)
        .where(inArray(payments.status, ["failed", "cancelled"]))
        .then((res) => Number(res[0]?.count ?? 0)),

      // Active Subscriptions
      this.db
        .select({ count: count() })
        .from(userSubscriptions)
        .where(and(eq(userSubscriptions.status, "active"), gte(userSubscriptions.expiresAt, now)))
        .then((res) => Number(res[0]?.count ?? 0)),

      // Lifetime Purchases (courses & content packs)
      this.db
        .select({ count: count() })
        .from(userEntitlements)
        .where(and(isNull(userEntitlements.expiresAt), inArray(userEntitlements.resourceType, ["course", "content_pack"])))
        .then((res) => Number(res[0]?.count ?? 0)),
    ]);

    return {
      totalRevenue: totalRevRow,
      todayRevenue: todayRevRow,
      currentMonthRevenue: monthRevRow,
      successfulOrders: ordersSuccessfulCount,
      activeSubscriptions: activeSubsCount,
      lifetimePurchases: lifetimePurchasesCount,
      subscriptionRevenue: subRevRow,
      courseRevenue: courseRevRow,
      contentPackRevenue: packRevRow,
      pendingOrders: ordersPendingCount,
      failedPayments: failedPaymentsCount,
    };
  }

  async listCommerceOrders(params: {
    page: number;
    pageSize: number;
    search?: string;
    status?: string;
    from?: string;
    to?: string;
  }): Promise<AdminOrdersList> {
    const { page, pageSize, search, status, from, to } = params;
    const offset = (page - 1) * pageSize;

    const conditions: Array<SQL | undefined> = [];

    if (status && status !== "all") {
      conditions.push(eq(orders.status, status));
    }
    if (from) {
      conditions.push(gte(orders.createdAt, new Date(from)));
    }
    if (to) {
      conditions.push(lte(orders.createdAt, new Date(to)));
    }

    if (search && search.trim().length > 0) {
      const q = `%${search.trim()}%`;
      conditions.push(
        or(
          ilike(orders.orderNumber, q),
          ilike(users.email, q),
          ilike(users.name, q),
          ilike(products.title, q),
        )
      );
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const [totalCountRes, rows] = await Promise.all([
      this.db
        .select({ count: count() })
        .from(orders)
        .innerJoin(users, eq(orders.userId, users.id))
        .innerJoin(products, eq(orders.productId, products.id))
        .where(whereClause),
      this.db
        .select({
          order: orders,
          user: { id: users.id, email: users.email, name: users.name },
          product: { id: products.id, title: products.title, type: products.type },
        })
        .from(orders)
        .innerJoin(users, eq(orders.userId, users.id))
        .innerJoin(products, eq(orders.productId, products.id))
        .where(whereClause)
        .orderBy(desc(orders.createdAt))
        .limit(pageSize)
        .offset(offset),
    ]);

    const orderIds = rows.map((r) => r.order.id);
    let paymentRows: Array<{ orderId: string; status: string; gateway: string; transactionId: string | null }> = [];
    if (orderIds.length > 0) {
      paymentRows = await this.db
        .select({
          orderId: payments.orderId,
          status: payments.status,
          gateway: payments.gateway,
          transactionId: payments.transactionId,
        })
        .from(payments)
        .where(inArray(payments.orderId, orderIds));
    }

    const paymentMap = new Map<string, { status: string; gateway: string; transactionId: string | null }>();
    for (const p of paymentRows) {
      paymentMap.set(p.orderId, p);
    }

    const ordersList: AdminOrderRecord[] = rows.map((r) => {
      const pay = paymentMap.get(r.order.id);
      return {
        id: r.order.id,
        orderNumber: r.order.orderNumber,
        userId: r.user.id,
        userName: r.user.name || undefined,
        userEmail: r.user.email,
        productId: r.product.id,
        productTitle: r.product.title,
        productType: r.product.type,
        amount: r.order.amount,
        currency: r.order.currency,
        status: r.order.status,
        createdAt: r.order.createdAt.toISOString(),
        updatedAt: r.order.updatedAt.toISOString(),
        paymentStatus: pay?.status,
        paymentGateway: pay?.gateway,
        paymentTransactionId: pay?.transactionId || undefined,
      };
    });

    return {
      orders: ordersList,
      totalCount: Number(totalCountRes[0]?.count ?? 0),
    };
  }

  async listCommercePayments(params: {
    page: number;
    pageSize: number;
    search?: string;
    gateway?: string;
    status?: string;
    from?: string;
    to?: string;
    category?: string;
    productType?: string;
  }): Promise<AdminPaymentsList> {
    const { page, pageSize, search, gateway, status, from, to, category, productType } = params;
    const offset = (page - 1) * pageSize;

    const conditions: Array<SQL | undefined> = [];

    if (gateway && gateway !== "all") {
      conditions.push(eq(payments.gateway, gateway));
    }
    if (status && status !== "all") {
      conditions.push(eq(payments.status, status));
    }
    if (from) {
      conditions.push(gte(payments.createdAt, new Date(from)));
    }
    if (to) {
      conditions.push(lte(payments.createdAt, new Date(to)));
    }

    if (category === "subscription") {
      conditions.push(eq(products.type, "subscription"));
    } else if (category === "wallet_topup") {
      conditions.push(eq(products.type, "wallet_topup"));
    } else if (category === "product") {
      conditions.push(and(ne(products.type, "subscription"), ne(products.type, "wallet_topup")));
    } else if (productType && productType !== "all") {
      conditions.push(eq(products.type, productType));
    }

    if (search && search.trim().length > 0) {
      const q = `%${search.trim()}%`;
      conditions.push(
        or(
          ilike(payments.authority, q),
          ilike(payments.transactionId, q),
          ilike(payments.trackingNumber, q),
          ilike(payments.payerName, q),
          ilike(orders.orderNumber, q),
          ilike(users.email, q),
          ilike(users.name, q),
          ilike(products.title, q),
        )
      );
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const [totalCountRes, rows] = await Promise.all([
      this.db
        .select({ count: count() })
        .from(payments)
        .innerJoin(orders, eq(payments.orderId, orders.id))
        .innerJoin(users, eq(payments.userId, users.id))
        .innerJoin(products, eq(orders.productId, products.id))
        .where(whereClause),
      this.db
        .select({
          payment: payments,
          order: { id: orders.id, orderNumber: orders.orderNumber },
          user: { id: users.id, email: users.email, name: users.name },
          product: { id: products.id, title: products.title, type: products.type },
        })
        .from(payments)
        .innerJoin(orders, eq(payments.orderId, orders.id))
        .innerJoin(users, eq(payments.userId, users.id))
        .innerJoin(products, eq(orders.productId, products.id))
        .where(whereClause)
        .orderBy(desc(payments.createdAt))
        .limit(pageSize)
        .offset(offset),
    ]);

    const paymentsList: AdminPaymentRecord[] = rows.map((r) => ({
      id: r.payment.id,
      orderId: r.order.id,
      orderNumber: r.order.orderNumber,
      userId: r.user.id,
      userName: r.user.name || undefined,
      userEmail: r.user.email,
      productId: r.product.id,
      productTitle: r.product.title,
      productType: r.product.type,
      amount: r.payment.amount,
      currency: r.payment.currency,
      gateway: r.payment.gateway,
      authority: r.payment.authority,
      transactionId: r.payment.transactionId,
      status: r.payment.status,
      trackingNumber: r.payment.trackingNumber ?? null,
      sourceCardLast4: r.payment.sourceCardLast4 ?? null,
      payerName: r.payment.payerName ?? null,
      receiptUrl: r.payment.receiptUrl ?? null,
      initialValidationResult:
        (r.payment.initialValidationResult as Record<string, unknown>) ?? null,
      rejectionReason: r.payment.rejectionReason ?? null,
      reviewedAt: r.payment.reviewedAt
        ? r.payment.reviewedAt.toISOString()
        : null,
      reviewedBy: r.payment.reviewedBy ?? null,
      paidAt: r.payment.paidAt ? r.payment.paidAt.toISOString() : null,
      createdAt: r.payment.createdAt.toISOString(),
    }));

    return {
      payments: paymentsList,
      totalCount: Number(totalCountRes[0]?.count ?? 0),
    };
  }

  async listCommerceSubscriptions(params: {
    page: number;
    pageSize: number;
    search?: string;
    status?: string;
  }): Promise<AdminSubscriptionsList> {
    const { page, pageSize, search, status } = params;
    const offset = (page - 1) * pageSize;
    const now = new Date();

    const conditions: Array<SQL | undefined> = [];

    if (status === "active") {
      conditions.push(and(eq(userSubscriptions.status, "active"), gte(userSubscriptions.expiresAt, now)));
    } else if (status === "expired") {
      conditions.push(or(eq(userSubscriptions.status, "expired"), sql`${userSubscriptions.expiresAt} < ${now}`));
    } else if (status === "cancelled") {
      conditions.push(eq(userSubscriptions.status, "cancelled"));
    }

    if (search && search.trim().length > 0) {
      const q = `%${search.trim()}%`;
      conditions.push(
        or(
          ilike(users.email, q),
          ilike(users.name, q),
          ilike(products.title, q),
          ilike(products.code, q),
        )
      );
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const [totalCountRes, rows] = await Promise.all([
      this.db
        .select({ count: count() })
        .from(userSubscriptions)
        .innerJoin(users, eq(userSubscriptions.userId, users.id))
        .innerJoin(products, eq(userSubscriptions.productId, products.id))
        .where(whereClause),
      this.db
        .select({
          sub: userSubscriptions,
          user: { id: users.id, email: users.email, name: users.name },
          product: { id: products.id, title: products.title, code: products.code },
        })
        .from(userSubscriptions)
        .innerJoin(users, eq(userSubscriptions.userId, users.id))
        .innerJoin(products, eq(userSubscriptions.productId, products.id))
        .where(whereClause)
        .orderBy(desc(userSubscriptions.createdAt))
        .limit(pageSize)
        .offset(offset),
    ]);

    const subscriptionsList: AdminSubscriptionRecord[] = rows.map((r) => {
      let resolvedStatus = r.sub.status;
      if (r.sub.status === "active" && new Date(r.sub.expiresAt).getTime() < now.getTime()) {
        resolvedStatus = "expired";
      }

      return {
        id: r.sub.id,
        userId: r.user.id,
        userName: r.user.name || undefined,
        userEmail: r.user.email,
        productId: r.product.id,
        productTitle: r.product.title,
        plan: r.product.code,
        status: resolvedStatus,
        startedAt: r.sub.startedAt.toISOString(),
        expiresAt: r.sub.expiresAt.toISOString(),
        orderId: r.sub.orderId,
        createdAt: r.sub.createdAt.toISOString(),
      };
    });

    return {
      subscriptions: subscriptionsList,
      totalCount: Number(totalCountRes[0]?.count ?? 0),
    };
  }

  async listCommerceEntitlements(params: {
    page: number;
    pageSize: number;
    search?: string;
    resourceType?: string;
    sourceType?: string;
    status?: string;
  }): Promise<AdminEntitlementsList> {
    const { page, pageSize, search, resourceType, sourceType, status } = params;
    const offset = (page - 1) * pageSize;
    const now = new Date();

    const conditions: Array<SQL | undefined> = [];

    if (resourceType && resourceType !== "all") {
      conditions.push(eq(userEntitlements.resourceType, resourceType));
    }
    if (sourceType && sourceType !== "all") {
      conditions.push(eq(userEntitlements.sourceType, sourceType));
    }

    if (status === "lifetime") {
      conditions.push(isNull(userEntitlements.expiresAt));
    } else if (status === "active") {
      conditions.push(or(isNull(userEntitlements.expiresAt), gte(userEntitlements.expiresAt, now)));
    } else if (status === "expired") {
      conditions.push(and(isNotNull(userEntitlements.expiresAt), sql`${userEntitlements.expiresAt} < ${now}`));
    }

    if (search && search.trim().length > 0) {
      const q = `%${search.trim()}%`;
      conditions.push(
        or(
          ilike(users.email, q),
          ilike(users.name, q),
          sql`CAST(${userEntitlements.resourceId} AS text) ILIKE ${q}`,
        )
      );
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const [totalCountRes, rows] = await Promise.all([
      this.db
        .select({ count: count() })
        .from(userEntitlements)
        .innerJoin(users, eq(userEntitlements.userId, users.id))
        .where(whereClause),
      this.db
        .select({
          ent: userEntitlements,
          user: { id: users.id, email: users.email, name: users.name },
        })
        .from(userEntitlements)
        .innerJoin(users, eq(userEntitlements.userId, users.id))
        .where(whereClause)
        .orderBy(desc(userEntitlements.createdAt))
        .limit(pageSize)
        .offset(offset),
    ]);

    // Resource titles lookup
    const courseIds = rows.filter((r) => r.ent.resourceType === "course" && r.ent.resourceId).map((r) => r.ent.resourceId!);
    const packIds = rows.filter((r) => r.ent.resourceType === "content_pack" && r.ent.resourceId).map((r) => r.ent.resourceId!);

    const [courseRows, packRows] = await Promise.all([
      courseIds.length > 0
        ? this.db.select({ id: courses.id, name: courses.name }).from(courses).where(inArray(courses.id, courseIds))
        : Promise.resolve([]),
      packIds.length > 0
        ? this.db.select({ id: contentPacks.id, title: contentPacks.title }).from(contentPacks).where(inArray(contentPacks.id, packIds))
        : Promise.resolve([]),
    ]);

    const titleMap = new Map<string, string>();
    for (const c of courseRows) titleMap.set(c.id, c.name);
    for (const p of packRows) titleMap.set(p.id, p.title);

    const entitlementsList: AdminEntitlementRecord[] = rows.map((r) => {
      const isLifetime = r.ent.expiresAt === null;
      const isActive = isLifetime || new Date(r.ent.expiresAt!).getTime() >= now.getTime();

      let resourceTitle: string | undefined;
      if (r.ent.resourceType === "subscription") {
        resourceTitle = "اشتراک سراسری آوانا";
      } else if (r.ent.resourceId) {
        resourceTitle = titleMap.get(r.ent.resourceId);
      }

      return {
        id: r.ent.id,
        userId: r.user.id,
        userName: r.user.name || undefined,
        userEmail: r.user.email,
        resourceType: r.ent.resourceType,
        resourceId: r.ent.resourceId,
        resourceTitle,
        sourceType: r.ent.sourceType,
        orderId: r.ent.orderId,
        startsAt: r.ent.startsAt.toISOString(),
        expiresAt: r.ent.expiresAt ? r.ent.expiresAt.toISOString() : null,
        lifetime: isLifetime,
        active: isActive,
        createdAt: r.ent.createdAt.toISOString(),
      };
    });

    return {
      entitlements: entitlementsList,
      totalCount: Number(totalCountRes[0]?.count ?? 0),
    };
  }

  async listCommerceProducts(): Promise<AdminProductRecord[]> {
    const rows = await this.db
      .select()
      .from(products)
      .where(isNull(products.deletedAt))
      .orderBy(products.type, products.price);

    const courseIds = rows.filter((r) => r.targetType === "course" && r.targetId).map((r) => r.targetId!);
    const packIds = rows.filter((r) => r.targetType === "content_pack" && r.targetId).map((r) => r.targetId!);
    const lessonIds = rows.filter((r) => (r.targetType === "content" || r.targetType === "lesson") && r.targetId).map((r) => r.targetId!);

    const [courseRows, packRows, lessonRows] = await Promise.all([
      courseIds.length > 0
        ? this.db.select({ id: courses.id, name: courses.name }).from(courses).where(inArray(courses.id, courseIds))
        : Promise.resolve([]),
      packIds.length > 0
        ? this.db.select({ id: contentPacks.id, title: contentPacks.title }).from(contentPacks).where(inArray(contentPacks.id, packIds))
        : Promise.resolve([]),
      lessonIds.length > 0
        ? this.db.select({ id: lessons.id, title: lessons.title }).from(lessons).where(inArray(lessons.id, lessonIds))
        : Promise.resolve([]),
    ]);

    const titleMap = new Map<string, string>();
    for (const c of courseRows) titleMap.set(c.id, c.name);
    for (const p of packRows) titleMap.set(p.id, p.title);
    for (const l of lessonRows) titleMap.set(l.id, l.title);

    return rows.map((r) => {
      let targetTitle: string | undefined;
      if (r.targetId) {
        targetTitle = titleMap.get(r.targetId);
      }

      return {
        id: r.id,
        code: r.code,
        type: r.type,
        title: r.title,
        description: r.description,
        price: r.price,
        currency: r.currency,
        targetType: r.targetType,
        targetId: r.targetId,
        durationDays: r.durationDays,
        active: r.active,
        createdAt: r.createdAt.toISOString(),
        targetTitle,
      };
    });
  }

  async updateCommerceProduct(
    adminId: string,
    productId: string,
    payload: { active?: boolean; price?: number },
  ): Promise<AdminProductRecord> {
    return this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(products)
        .where(and(eq(products.id, productId), isNull(products.deletedAt)))
        .limit(1);

      if (!existing) {
        throw new Error("not_found");
      }


      const updateData: { active?: boolean; price?: number; updatedAt: Date } = {
        updatedAt: new Date(),
      };
      if (payload.active !== undefined) updateData.active = payload.active;
      if (payload.price !== undefined) updateData.price = payload.price;

      const [updated] = await tx
        .update(products)
        .set(updateData)
        .where(eq(products.id, productId))
        .returning();

      await tx.insert(auditLogs).values({
        id: randomUUID(),
        actorId: adminId,
        action: "COMMERCE_PRODUCT_UPDATED",
        entityType: "product",
        entityId: productId,
        details: {
          previousPrice: existing.price,
          newPrice: updated.price,
          previousActive: existing.active,
          newActive: updated.active,
        },
        createdAt: new Date(),
      });

      return {
        id: updated.id,
        code: updated.code,
        type: updated.type,
        title: updated.title,
        description: updated.description,
        price: updated.price,
        currency: updated.currency,
        targetType: updated.targetType,
        targetId: updated.targetId,
        durationDays: updated.durationDays,
        active: updated.active,
        createdAt: updated.createdAt.toISOString(),
      };
    });
  }

  async grantCommerceEntitlement(
    adminId: string,
    input: AdminGrantInput,
  ): Promise<AdminEntitlementRecord> {
    return this.db.transaction(async (tx) => {
      // 1. Verify User exists
      const [targetUser] = await tx
        .select({ id: users.id, email: users.email, name: users.name })
        .from(users)
        .where(and(eq(users.id, input.userId), isNull(users.deletedAt)))
        .limit(1);

      if (!targetUser) {
        throw new Error("user_not_found");
      }

      const now = new Date();
      let resourceTitle: string | undefined;

      // 2. Resource-specific verification and setup
      if (input.resourceType === "course") {
        if (!input.resourceId) throw new Error("missing_resource_id");
        const [courseRecord] = await tx
          .select({ id: courses.id, name: courses.name })
          .from(courses)
          .where(and(eq(courses.id, input.resourceId), isNull(courses.deletedAt)))
          .limit(1);

        if (!courseRecord) throw new Error("course_not_found");
        resourceTitle = courseRecord.name;

        // Insert Lifetime Course Entitlement (expires_at = null)
        const [inserted] = await tx
          .insert(userEntitlements)
          .values({
            id: randomUUID(),
            userId: targetUser.id,
            resourceType: "course",
            resourceId: input.resourceId,
            sourceType: "admin_grant",
            orderId: null,
            startsAt: now,
            expiresAt: null,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoNothing()
          .returning();

        let finalEntitlement = inserted;
        if (!finalEntitlement) {
          const [existing] = await tx
            .select()
            .from(userEntitlements)
            .where(
              and(
                eq(userEntitlements.userId, targetUser.id),
                eq(userEntitlements.resourceType, "course"),
                eq(userEntitlements.resourceId, input.resourceId),
                isNull(userEntitlements.expiresAt)
              )
            )
            .limit(1);
          finalEntitlement = existing;
        }

        await tx.insert(auditLogs).values({
          id: randomUUID(),
          actorId: adminId,
          action: "COMMERCE_ADMIN_GRANT",
          entityType: "entitlement",
          entityId: finalEntitlement.id,
          details: {
            userId: targetUser.id,
            userEmail: targetUser.email,
            resourceType: "course",
            resourceId: input.resourceId,
            resourceTitle,
            lifetime: true,
          },
          createdAt: now,
        });

        return {
          id: finalEntitlement.id,
          userId: targetUser.id,
          userName: targetUser.name || undefined,
          userEmail: targetUser.email,
          resourceType: "course",
          resourceId: input.resourceId,
          resourceTitle,
          sourceType: "admin_grant",
          orderId: null,
          startsAt: finalEntitlement.startsAt.toISOString(),
          expiresAt: null,
          lifetime: true,
          active: true,
          createdAt: finalEntitlement.createdAt.toISOString(),
        };
      } else if (input.resourceType === "content_pack") {
        if (!input.resourceId) throw new Error("missing_resource_id");
        const [packRecord] = await tx
          .select({ id: contentPacks.id, title: contentPacks.title })
          .from(contentPacks)
          .where(and(eq(contentPacks.id, input.resourceId), isNull(contentPacks.deletedAt)))
          .limit(1);

        if (!packRecord) throw new Error("content_pack_not_found");
        resourceTitle = packRecord.title;

        // Insert Lifetime Content Pack Entitlement (expires_at = null)
        const [inserted] = await tx
          .insert(userEntitlements)
          .values({
            id: randomUUID(),
            userId: targetUser.id,
            resourceType: "content_pack",
            resourceId: input.resourceId,
            sourceType: "admin_grant",
            orderId: null,
            startsAt: now,
            expiresAt: null,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoNothing()
          .returning();

        let finalEntitlement = inserted;
        if (!finalEntitlement) {
          const [existing] = await tx
            .select()
            .from(userEntitlements)
            .where(
              and(
                eq(userEntitlements.userId, targetUser.id),
                eq(userEntitlements.resourceType, "content_pack"),
                eq(userEntitlements.resourceId, input.resourceId),
                isNull(userEntitlements.expiresAt)
              )
            )
            .limit(1);
          finalEntitlement = existing;
        }

        await tx.insert(auditLogs).values({
          id: randomUUID(),
          actorId: adminId,
          action: "COMMERCE_ADMIN_GRANT",
          entityType: "entitlement",
          entityId: finalEntitlement.id,
          details: {
            userId: targetUser.id,
            userEmail: targetUser.email,
            resourceType: "content_pack",
            resourceId: input.resourceId,
            resourceTitle,
            lifetime: true,
          },
          createdAt: now,
        });

        return {
          id: finalEntitlement.id,
          userId: targetUser.id,
          userName: targetUser.name || undefined,
          userEmail: targetUser.email,
          resourceType: "content_pack",
          resourceId: input.resourceId,
          resourceTitle,
          sourceType: "admin_grant",
          orderId: null,
          startsAt: finalEntitlement.startsAt.toISOString(),
          expiresAt: null,
          lifetime: true,
          active: true,
          createdAt: finalEntitlement.createdAt.toISOString(),
        };
      } else if (input.resourceType === "content") {
        if (!input.resourceId) throw new Error("missing_resource_id");
        const [lessonRecord] = await tx
          .select({ id: lessons.id, title: lessons.title })
          .from(lessons)
          .where(and(eq(lessons.id, input.resourceId), isNull(lessons.deletedAt)))
          .limit(1);

        if (!lessonRecord) throw new Error("lesson_not_found");
        resourceTitle = lessonRecord.title;

        // Insert Lifetime Content Entitlement (expires_at = null)
        const [inserted] = await tx
          .insert(userEntitlements)
          .values({
            id: randomUUID(),
            userId: targetUser.id,
            resourceType: "content",
            resourceId: input.resourceId,
            sourceType: "admin_grant",
            orderId: null,
            startsAt: now,
            expiresAt: null,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoNothing()
          .returning();

        let finalEntitlement = inserted;
        if (!finalEntitlement) {
          const [existing] = await tx
            .select()
            .from(userEntitlements)
            .where(
              and(
                eq(userEntitlements.userId, targetUser.id),
                eq(userEntitlements.resourceType, "content"),
                eq(userEntitlements.resourceId, input.resourceId),
                isNull(userEntitlements.expiresAt),
              ),
            )
            .limit(1);
          finalEntitlement = existing;
        }

        await tx.insert(auditLogs).values({
          id: randomUUID(),
          actorId: adminId,
          action: "COMMERCE_ADMIN_GRANT",
          entityType: "entitlement",
          entityId: finalEntitlement.id,
          details: {
            userId: targetUser.id,
            userEmail: targetUser.email,
            resourceType: "content",
            resourceId: input.resourceId,
            resourceTitle,
            lifetime: true,
          },
          createdAt: now,
        });

        return {
          id: finalEntitlement.id,
          userId: targetUser.id,
          userName: targetUser.name || undefined,
          userEmail: targetUser.email,
          resourceType: "content",
          resourceId: input.resourceId,
          resourceTitle,
          sourceType: "admin_grant",
          orderId: null,
          startsAt: finalEntitlement.startsAt.toISOString(),
          expiresAt: null,
          lifetime: true,
          active: true,
          createdAt: finalEntitlement.createdAt.toISOString(),
        };
      } else {
        // Subscription Grant
        resourceTitle = "اشتراک سراسری آوانا";
        const durationDays = input.durationDays && input.durationDays > 0 ? input.durationDays : 30;

        // Check if user has active subscription to extend
        const [activeSub] = await tx
          .select()
          .from(userSubscriptions)
          .where(and(eq(userSubscriptions.userId, targetUser.id), eq(userSubscriptions.status, "active"), gte(userSubscriptions.expiresAt, now)))
          .orderBy(desc(userSubscriptions.expiresAt))
          .limit(1);

        const baseDate = activeSub && new Date(activeSub.expiresAt).getTime() > now.getTime()
          ? new Date(activeSub.expiresAt)
          : now;

        const expiryDate = calculateSubscriptionExpiry(baseDate, durationDays);

        // Fetch standard subscription product for record linking
        const [subProduct] = await tx
          .select({ id: products.id })
          .from(products)
          .where(and(eq(products.type, "subscription"), isNull(products.deletedAt)))
          .limit(1);

        const subProductId = subProduct ? subProduct.id : randomUUID();

        // Create user_subscriptions record
        await tx.insert(userSubscriptions).values({
          id: randomUUID(),
          userId: targetUser.id,
          productId: subProductId,
          orderId: null,
          status: "active",
          startedAt: now,
          expiresAt: expiryDate,
          createdAt: now,
          updatedAt: now,
        });

        // Insert / Update user_entitlements record for subscription
        const [insertedEnt] = await tx
          .insert(userEntitlements)
          .values({
            id: randomUUID(),
            userId: targetUser.id,
            resourceType: "subscription",
            resourceId: null,
            sourceType: "admin_grant",
            orderId: null,
            startsAt: now,
            expiresAt: expiryDate,
            createdAt: now,
            updatedAt: now,
          })
          .returning();

        await tx.insert(auditLogs).values({
          id: randomUUID(),
          actorId: adminId,
          action: "COMMERCE_ADMIN_GRANT",
          entityType: "entitlement",
          entityId: insertedEnt.id,
          details: {
            userId: targetUser.id,
            userEmail: targetUser.email,
            resourceType: "subscription",
            durationDays,
            expiresAt: expiryDate.toISOString(),
          },
          createdAt: now,
        });

        return {
          id: insertedEnt.id,
          userId: targetUser.id,
          userName: targetUser.name || undefined,
          userEmail: targetUser.email,
          resourceType: "subscription",
          resourceId: null,
          resourceTitle,
          sourceType: "admin_grant",
          orderId: null,
          startsAt: insertedEnt.startsAt.toISOString(),
          expiresAt: insertedEnt.expiresAt ? insertedEnt.expiresAt.toISOString() : null,
          lifetime: false,
          active: true,
          createdAt: insertedEnt.createdAt.toISOString(),
        };
      }
    });
  }

  async cancelCommerceSubscription(
    adminId: string,
    subscriptionId: string,
    reason?: string,
  ): Promise<{ success: boolean; subscription: AdminSubscriptionRecord; message?: string }> {
    const now = new Date();

    const [sub] = await this.db
      .select({
        sub: userSubscriptions,
        product: { id: products.id, title: products.title, code: products.code },
        user: { id: users.id, email: users.email, name: users.name },
      })
      .from(userSubscriptions)
      .innerJoin(products, eq(userSubscriptions.productId, products.id))
      .innerJoin(users, eq(userSubscriptions.userId, users.id))
      .where(eq(userSubscriptions.id, subscriptionId))
      .limit(1);

    if (!sub) {
      throw new Error("not_found");
    }

    // Idempotent: If already cancelled, return existing state without duplicate mutation
    if (sub.sub.status === "cancelled") {
      return {
        success: true,
        subscription: {
          id: sub.sub.id,
          userId: sub.user.id,
          userName: sub.user.name || undefined,
          userEmail: sub.user.email,
          productId: sub.product.id,
          productTitle: sub.product.title,
          plan: sub.product.code,
          status: "cancelled",
          startedAt: sub.sub.startedAt.toISOString(),
          expiresAt: sub.sub.expiresAt.toISOString(),
          orderId: sub.sub.orderId,
          createdAt: sub.sub.createdAt.toISOString(),
        },
        message: "اشتراک قبلاً لغو شده است.",
      };
    }

    // Expired subscriptions cannot be cancelled
    const isExpired =
      sub.sub.status === "expired" ||
      new Date(sub.sub.expiresAt).getTime() <= now.getTime();
    if (isExpired) {
      throw new Error("subscription_already_expired");
    }

    return this.db.transaction(async (tx) => {
      // 1. Update user_subscriptions status to 'cancelled' and expiresAt to 'now'
      const [updatedSub] = await tx
        .update(userSubscriptions)
        .set({
          status: "cancelled",
          expiresAt: now,
          updatedAt: now,
        })
        .where(eq(userSubscriptions.id, subscriptionId))
        .returning();

      // 2. Identify and expire strictly the entitlement linked to this subscription
      if (sub.sub.orderId) {
        // Linked by purchase orderId
        await tx
          .update(userEntitlements)
          .set({
            expiresAt: now,
            updatedAt: now,
          })
          .where(
            and(
              eq(userEntitlements.userId, sub.user.id),
              eq(userEntitlements.resourceType, "subscription"),
              eq(userEntitlements.orderId, sub.sub.orderId),
              or(isNull(userEntitlements.expiresAt), gt(userEntitlements.expiresAt, now)),
            ),
          );
      } else {
        // Linked by admin_grant - strictly target the exact matching entitlement
        await tx
          .update(userEntitlements)
          .set({
            expiresAt: now,
            updatedAt: now,
          })
          .where(
            and(
              eq(userEntitlements.userId, sub.user.id),
              eq(userEntitlements.resourceType, "subscription"),
              eq(userEntitlements.sourceType, "admin_grant"),
              isNull(userEntitlements.orderId),
              eq(userEntitlements.startsAt, sub.sub.startedAt),
              eq(userEntitlements.expiresAt, sub.sub.expiresAt),
            ),
          );
      }

      // 3. Emit immutable audit log
      await tx.insert(auditLogs).values({
        id: randomUUID(),
        actorId: adminId,
        action: "COMMERCE_SUBSCRIPTION_CANCELLED",
        entityType: "subscription",
        entityId: subscriptionId,
        details: {
          userId: sub.user.id,
          userEmail: sub.user.email,
          orderId: sub.sub.orderId,
          plan: sub.product.code,
          productTitle: sub.product.title,
          previousStatus: sub.sub.status,
          previousExpiresAt: sub.sub.expiresAt.toISOString(),
          cancelledAt: now.toISOString(),
          reason: reason?.trim() || null,
          immediate: true,
        },
        createdAt: now,
      });

      return {
        success: true,
        subscription: {
          id: updatedSub.id,
          userId: sub.user.id,
          userName: sub.user.name || undefined,
          userEmail: sub.user.email,
          productId: sub.product.id,
          productTitle: sub.product.title,
          plan: sub.product.code,
          status: "cancelled",
          startedAt: updatedSub.startedAt.toISOString(),
          expiresAt: updatedSub.expiresAt.toISOString(),
          orderId: updatedSub.orderId,
          createdAt: updatedSub.createdAt.toISOString(),
        },
      };
    });
  }

  async revokeCommerceEntitlement(
    adminId: string,
    entitlementId: string,
    reason?: string,
  ): Promise<{ success: boolean; entitlement: AdminEntitlementRecord; message?: string }> {
    const now = new Date();

    const [ent] = await this.db
      .select({
        ent: userEntitlements,
        user: { id: users.id, email: users.email, name: users.name },
      })
      .from(userEntitlements)
      .innerJoin(users, eq(userEntitlements.userId, users.id))
      .where(eq(userEntitlements.id, entitlementId))
      .limit(1);

    if (!ent) {
      throw new Error("not_found");
    }

    // Check if already expired / revoked
    const isAlreadyExpired =
      ent.ent.expiresAt !== null && new Date(ent.ent.expiresAt).getTime() <= now.getTime();

    if (isAlreadyExpired) {
      let resourceTitle: string = ent.ent.resourceType;
      if (ent.ent.resourceType === "course" && ent.ent.resourceId) {
        const [c] = await this.db
          .select({ name: courses.name })
          .from(courses)
          .where(eq(courses.id, ent.ent.resourceId))
          .limit(1);
        if (c) resourceTitle = c.name;
      } else if (ent.ent.resourceType === "content_pack" && ent.ent.resourceId) {
        const [cp] = await this.db
          .select({ title: contentPacks.title })
          .from(contentPacks)
          .where(eq(contentPacks.id, ent.ent.resourceId))
          .limit(1);
        if (cp) resourceTitle = cp.title;
      } else if (ent.ent.resourceType === "content" && ent.ent.resourceId) {
        const [les] = await this.db
          .select({ title: lessons.title })
          .from(lessons)
          .where(eq(lessons.id, ent.ent.resourceId))
          .limit(1);
        if (les) resourceTitle = les.title;
      } else if (ent.ent.resourceType === "subscription") {
        resourceTitle = "اشتراک سراسری آوانا";
      }

      return {
        success: true,
        entitlement: {
          id: ent.ent.id,
          userId: ent.user.id,
          userName: ent.user.name || undefined,
          userEmail: ent.user.email,
          resourceType: ent.ent.resourceType as any,
          resourceId: ent.ent.resourceId,
          resourceTitle,
          sourceType: ent.ent.sourceType as any,
          orderId: ent.ent.orderId,
          startsAt: ent.ent.startsAt.toISOString(),
          expiresAt: ent.ent.expiresAt ? ent.ent.expiresAt.toISOString() : null,
          lifetime: false,
          active: false,
          createdAt: ent.ent.createdAt.toISOString(),
        },
        message: "دسترسی این منبع قبلاً لغو یا منقضی شده است.",
      };
    }

    return this.db.transaction(async (tx) => {
      // 1. Update user_entitlements expiresAt to now
      const [updatedEnt] = await tx
        .update(userEntitlements)
        .set({
          expiresAt: now,
          updatedAt: now,
        })
        .where(eq(userEntitlements.id, entitlementId))
        .returning();

      // Resolve resource title for display
      let resourceTitle: string = updatedEnt.resourceType;
      if (updatedEnt.resourceType === "course" && updatedEnt.resourceId) {
        const [c] = await tx
          .select({ name: courses.name })
          .from(courses)
          .where(eq(courses.id, updatedEnt.resourceId))
          .limit(1);
        if (c) resourceTitle = c.name;
      } else if (updatedEnt.resourceType === "content_pack" && updatedEnt.resourceId) {
        const [cp] = await tx
          .select({ title: contentPacks.title })
          .from(contentPacks)
          .where(eq(contentPacks.id, updatedEnt.resourceId))
          .limit(1);
        if (cp) resourceTitle = cp.title;
      } else if (updatedEnt.resourceType === "content" && updatedEnt.resourceId) {
        const [les] = await tx
          .select({ title: lessons.title })
          .from(lessons)
          .where(eq(lessons.id, updatedEnt.resourceId))
          .limit(1);
        if (les) resourceTitle = les.title;
      } else if (updatedEnt.resourceType === "subscription") {
        resourceTitle = "اشتراک سراسری آوانا";
      }

      // 2. Emit immutable audit log
      await tx.insert(auditLogs).values({
        id: randomUUID(),
        actorId: adminId,
        action: "COMMERCE_ENTITLEMENT_REVOKED",
        entityType: "entitlement",
        entityId: entitlementId,
        details: {
          userId: ent.user.id,
          userEmail: ent.user.email,
          resourceType: updatedEnt.resourceType,
          resourceId: updatedEnt.resourceId,
          resourceTitle,
          orderId: updatedEnt.orderId,
          sourceType: updatedEnt.sourceType,
          previousExpiresAt: ent.ent.expiresAt ? ent.ent.expiresAt.toISOString() : null,
          revokedAt: now.toISOString(),
          reason: reason?.trim() || null,
        },
        createdAt: now,
      });

      return {
        success: true,
        entitlement: {
          id: updatedEnt.id,
          userId: ent.user.id,
          userName: ent.user.name || undefined,
          userEmail: ent.user.email,
          resourceType: updatedEnt.resourceType as any,
          resourceId: updatedEnt.resourceId,
          resourceTitle,
          sourceType: updatedEnt.sourceType as any,
          orderId: updatedEnt.orderId,
          startsAt: updatedEnt.startsAt.toISOString(),
          expiresAt: updatedEnt.expiresAt ? updatedEnt.expiresAt.toISOString() : null,
          lifetime: false,
          active: false,
          createdAt: updatedEnt.createdAt.toISOString(),
        },
        message: "دسترسی کاربر با موفقیت لغو شد.",
      };
    });
  }

  async getCommercePayment(paymentId: string): Promise<AdminPaymentRecord | null> {
    const [record] = await this.db
      .select({
        payment: payments,
        order: { id: orders.id, orderNumber: orders.orderNumber },
        user: { id: users.id, email: users.email, name: users.name },
        product: { id: products.id, title: products.title, type: products.type },
      })
      .from(payments)
      .innerJoin(orders, eq(payments.orderId, orders.id))
      .innerJoin(users, eq(payments.userId, users.id))
      .innerJoin(products, eq(orders.productId, products.id))
      .where(eq(payments.id, paymentId))
      .limit(1);

    if (!record) {
      return null;
    }

    return {
      id: record.payment.id,
      orderId: record.order.id,
      orderNumber: record.order.orderNumber,
      userId: record.user.id,
      userName: record.user.name || undefined,
      userEmail: record.user.email,
      productId: record.product.id,
      productTitle: record.product.title,
      productType: record.product.type,
      amount: record.payment.amount,
      currency: record.payment.currency,
      gateway: record.payment.gateway,
      authority: record.payment.authority,
      transactionId: record.payment.transactionId,
      status: record.payment.status,
      trackingNumber: record.payment.trackingNumber ?? null,
      sourceCardLast4: record.payment.sourceCardLast4 ?? null,
      payerName: record.payment.payerName ?? null,
      receiptUrl: record.payment.receiptUrl ?? null,
      initialValidationResult:
        (record.payment.initialValidationResult as Record<string, unknown>) ?? null,
      rejectionReason: record.payment.rejectionReason ?? null,
      reviewedAt: record.payment.reviewedAt
        ? record.payment.reviewedAt.toISOString()
        : null,
      reviewedBy: record.payment.reviewedBy ?? null,
      paidAt: record.payment.paidAt ? record.payment.paidAt.toISOString() : null,
      createdAt: record.payment.createdAt.toISOString(),
    };
  }

  async approveCommercePayment(
    adminId: string,
    paymentId: string,
  ): Promise<{ success: boolean; payment: AdminPaymentRecord; message?: string }> {
    const now = new Date();

    const [record] = await this.db
      .select({
        payment: payments,
        order: { id: orders.id, orderNumber: orders.orderNumber },
        user: { id: users.id, email: users.email, name: users.name },
        product: { id: products.id, title: products.title },
      })
      .from(payments)
      .innerJoin(orders, eq(payments.orderId, orders.id))
      .innerJoin(users, eq(payments.userId, users.id))
      .innerJoin(products, eq(orders.productId, products.id))
      .where(eq(payments.id, paymentId))
      .limit(1);

    if (!record) {
      throw new Error("not_found");
    }

    // Idempotent: If already approved or paid
    if (
      record.payment.status === "admin_approved" ||
      record.payment.status === "paid"
    ) {
      return {
        success: true,
        payment: {
          id: record.payment.id,
          orderId: record.order.id,
          orderNumber: record.order.orderNumber,
          userId: record.user.id,
          userName: record.user.name || undefined,
          userEmail: record.user.email,
          productTitle: record.product.title,
          amount: record.payment.amount,
          currency: record.payment.currency,
          gateway: record.payment.gateway,
          authority: record.payment.authority,
          transactionId: record.payment.transactionId,
          status: record.payment.status,
          trackingNumber: record.payment.trackingNumber ?? null,
          sourceCardLast4: record.payment.sourceCardLast4 ?? null,
          payerName: record.payment.payerName ?? null,
          receiptUrl: record.payment.receiptUrl ?? null,
          initialValidationResult:
            (record.payment.initialValidationResult as Record<string, unknown>) ??
            null,
          rejectionReason: record.payment.rejectionReason ?? null,
          reviewedAt: record.payment.reviewedAt
            ? record.payment.reviewedAt.toISOString()
            : null,
          reviewedBy: record.payment.reviewedBy ?? null,
          paidAt: record.payment.paidAt
            ? record.payment.paidAt.toISOString()
            : null,
          createdAt: record.payment.createdAt.toISOString(),
        },
        message: "پرداخت قبلاً تأیید شده است.",
      };
    }

    if (
      record.payment.status === "admin_rejected" ||
      record.payment.status === "cancelled"
    ) {
      throw new Error("payment_already_rejected");
    }

    if (record.payment.status !== "pending_admin_review") {
      throw new Error("invalid_payment_status");
    }

    return this.db.transaction(async (tx) => {
      // 1. Atomically transition payment from pending_admin_review -> admin_approved.
      //    Guarantees only one concurrent approval request performs the transition and audit log.
      const [updatedPayment] = await tx
        .update(payments)
        .set({
          status: "admin_approved",
          reviewedAt: now,
          reviewedBy: adminId,
          updatedAt: now,
        })
        .where(
          and(
            eq(payments.id, paymentId),
            eq(payments.status, "pending_admin_review"),
          ),
        )
        .returning();

      if (!updatedPayment) {
        const [latestPayment] = await tx
          .select()
          .from(payments)
          .where(eq(payments.id, paymentId))
          .limit(1);

        if (!latestPayment) {
          throw new Error("not_found");
        }

        if (
          latestPayment.status === "admin_approved" ||
          latestPayment.status === "paid"
        ) {
          return {
            success: true,
            payment: {
              id: latestPayment.id,
              orderId: record.order.id,
              orderNumber: record.order.orderNumber,
              userId: record.user.id,
              userName: record.user.name || undefined,
              userEmail: record.user.email,
              productTitle: record.product.title,
              amount: latestPayment.amount,
              currency: latestPayment.currency,
              gateway: latestPayment.gateway,
              authority: latestPayment.authority,
              transactionId: latestPayment.transactionId,
              status: latestPayment.status,
              trackingNumber: latestPayment.trackingNumber ?? null,
              sourceCardLast4: latestPayment.sourceCardLast4 ?? null,
              payerName: latestPayment.payerName ?? null,
              receiptUrl: latestPayment.receiptUrl ?? null,
              initialValidationResult:
                (latestPayment.initialValidationResult as Record<
                  string,
                  unknown
                >) ?? null,
              rejectionReason: latestPayment.rejectionReason ?? null,
              reviewedAt: latestPayment.reviewedAt
                ? latestPayment.reviewedAt.toISOString()
                : null,
              reviewedBy: latestPayment.reviewedBy ?? null,
              paidAt: latestPayment.paidAt
                ? latestPayment.paidAt.toISOString()
                : null,
              createdAt: latestPayment.createdAt.toISOString(),
            },
            message: "پرداخت قبلاً تأیید شده است.",
          };
        }

        if (
          latestPayment.status === "admin_rejected" ||
          latestPayment.status === "cancelled"
        ) {
          throw new Error("payment_already_rejected");
        }

        throw new Error("invalid_payment_status");
      }

      // 2. Update order to paid
      await tx
        .update(orders)
        .set({
          status: "paid",
          updatedAt: now,
        })
        .where(eq(orders.id, record.order.id));

      // 3. Update user subscription status to active
      await tx
        .update(userSubscriptions)
        .set({
          status: "active",
          updatedAt: now,
        })
        .where(eq(userSubscriptions.orderId, record.order.id));

      // 4. Emit Audit Log
      await tx.insert(auditLogs).values({
        id: randomUUID(),
        actorId: adminId,
        action: "COMMERCE_PAYMENT_ADMIN_APPROVED",
        entityType: "payment",
        entityId: paymentId,
        details: {
          userId: record.user.id,
          userEmail: record.user.email,
          orderId: record.order.id,
          orderNumber: record.order.orderNumber,
          amount: record.payment.amount,
          trackingNumber: record.payment.trackingNumber,
          sourceCardLast4: record.payment.sourceCardLast4,
          approvedAt: now.toISOString(),
        },
        createdAt: now,
      });

      return {
        success: true,
        payment: {
          id: updatedPayment.id,
          orderId: record.order.id,
          orderNumber: record.order.orderNumber,
          userId: record.user.id,
          userName: record.user.name || undefined,
          userEmail: record.user.email,
          productTitle: record.product.title,
          amount: updatedPayment.amount,
          currency: updatedPayment.currency,
          gateway: updatedPayment.gateway,
          authority: updatedPayment.authority,
          transactionId: updatedPayment.transactionId,
          status: updatedPayment.status,
          trackingNumber: updatedPayment.trackingNumber ?? null,
          sourceCardLast4: updatedPayment.sourceCardLast4 ?? null,
          payerName: updatedPayment.payerName ?? null,
          receiptUrl: updatedPayment.receiptUrl ?? null,
          initialValidationResult:
            (updatedPayment.initialValidationResult as Record<
              string,
              unknown
            >) ?? null,
          rejectionReason: updatedPayment.rejectionReason ?? null,
          reviewedAt: updatedPayment.reviewedAt
            ? updatedPayment.reviewedAt.toISOString()
            : null,
          reviewedBy: updatedPayment.reviewedBy ?? null,
          paidAt: updatedPayment.paidAt
            ? updatedPayment.paidAt.toISOString()
            : null,
          createdAt: updatedPayment.createdAt.toISOString(),
        },
        message: "پرداخت کارت‌به‌کارت با موفقیت تأیید شد.",
      };
    });
  }

  async rejectCommercePayment(
    adminId: string,
    paymentId: string,
    reason: string,
  ): Promise<{ success: boolean; payment: AdminPaymentRecord; message?: string }> {
    const trimmedReason = reason?.trim();
    if (!trimmedReason) {
      throw new Error("rejection_reason_required");
    }

    const now = new Date();

    const [record] = await this.db
      .select({
        payment: payments,
        order: { id: orders.id, orderNumber: orders.orderNumber },
        user: { id: users.id, email: users.email, name: users.name },
        product: { id: products.id, title: products.title },
      })
      .from(payments)
      .innerJoin(orders, eq(payments.orderId, orders.id))
      .innerJoin(users, eq(payments.userId, users.id))
      .innerJoin(products, eq(orders.productId, products.id))
      .where(eq(payments.id, paymentId))
      .limit(1);

    if (!record) {
      throw new Error("not_found");
    }

    // Idempotent: If already rejected
    if (record.payment.status === "admin_rejected") {
      return {
        success: true,
        payment: {
          id: record.payment.id,
          orderId: record.order.id,
          orderNumber: record.order.orderNumber,
          userId: record.user.id,
          userName: record.user.name || undefined,
          userEmail: record.user.email,
          productTitle: record.product.title,
          amount: record.payment.amount,
          currency: record.payment.currency,
          gateway: record.payment.gateway,
          authority: record.payment.authority,
          transactionId: record.payment.transactionId,
          status: record.payment.status,
          trackingNumber: record.payment.trackingNumber ?? null,
          sourceCardLast4: record.payment.sourceCardLast4 ?? null,
          payerName: record.payment.payerName ?? null,
          receiptUrl: record.payment.receiptUrl ?? null,
          initialValidationResult:
            (record.payment.initialValidationResult as Record<string, unknown>) ??
            null,
          rejectionReason: record.payment.rejectionReason ?? null,
          reviewedAt: record.payment.reviewedAt
            ? record.payment.reviewedAt.toISOString()
            : null,
          reviewedBy: record.payment.reviewedBy ?? null,
          paidAt: record.payment.paidAt
            ? record.payment.paidAt.toISOString()
            : null,
          createdAt: record.payment.createdAt.toISOString(),
        },
        message: "پرداخت قبلاً رد شده است.",
      };
    }

    if (
      record.payment.status === "admin_approved" ||
      record.payment.status === "paid"
    ) {
      throw new Error("payment_already_approved");
    }

    if (record.payment.status !== "pending_admin_review") {
      throw new Error("invalid_payment_status");
    }

    return this.db.transaction(async (tx) => {
      // 1. Update payment to admin_rejected with reason
      const [updatedPayment] = await tx
        .update(payments)
        .set({
          status: "admin_rejected",
          rejectionReason: trimmedReason,
          reviewedAt: now,
          reviewedBy: adminId,
          updatedAt: now,
        })
        .where(eq(payments.id, paymentId))
        .returning();

      // 2. Update order to cancelled
      await tx
        .update(orders)
        .set({
          status: "cancelled",
          updatedAt: now,
        })
        .where(eq(orders.id, record.order.id));

      // 3. Update subscription status to cancelled_payment_rejected and expire it
      await tx
        .update(userSubscriptions)
        .set({
          status: "cancelled_payment_rejected",
          expiresAt: now,
          updatedAt: now,
        })
        .where(eq(userSubscriptions.orderId, record.order.id));

      // 4. Centralized Access Control Revocation: Immediately expire user_entitlements linked to this order
      await tx
        .update(userEntitlements)
        .set({
          expiresAt: now,
          updatedAt: now,
        })
        .where(
          and(
            eq(userEntitlements.userId, record.user.id),
            eq(userEntitlements.orderId, record.order.id),
            or(isNull(userEntitlements.expiresAt), gt(userEntitlements.expiresAt, now)),
          ),
        );

      // 5. Emit Audit Log
      await tx.insert(auditLogs).values({
        id: randomUUID(),
        actorId: adminId,
        action: "COMMERCE_PAYMENT_ADMIN_REJECTED",
        entityType: "payment",
        entityId: paymentId,
        details: {
          userId: record.user.id,
          userEmail: record.user.email,
          orderId: record.order.id,
          orderNumber: record.order.orderNumber,
          amount: record.payment.amount,
          trackingNumber: record.payment.trackingNumber,
          sourceCardLast4: record.payment.sourceCardLast4,
          reason: trimmedReason,
          rejectedAt: now.toISOString(),
        },
        createdAt: now,
      });

      return {
        success: true,
        payment: {
          id: updatedPayment.id,
          orderId: record.order.id,
          orderNumber: record.order.orderNumber,
          userId: record.user.id,
          userName: record.user.name || undefined,
          userEmail: record.user.email,
          productTitle: record.product.title,
          amount: updatedPayment.amount,
          currency: updatedPayment.currency,
          gateway: updatedPayment.gateway,
          authority: updatedPayment.authority,
          transactionId: updatedPayment.transactionId,
          status: updatedPayment.status,
          trackingNumber: updatedPayment.trackingNumber ?? null,
          sourceCardLast4: updatedPayment.sourceCardLast4 ?? null,
          payerName: updatedPayment.payerName ?? null,
          receiptUrl: updatedPayment.receiptUrl ?? null,
          initialValidationResult:
            (updatedPayment.initialValidationResult as Record<
              string,
              unknown
            >) ?? null,
          rejectionReason: updatedPayment.rejectionReason ?? null,
          reviewedAt: updatedPayment.reviewedAt
            ? updatedPayment.reviewedAt.toISOString()
            : null,
          reviewedBy: updatedPayment.reviewedBy ?? null,
          paidAt: updatedPayment.paidAt
            ? updatedPayment.paidAt.toISOString()
            : null,
          createdAt: updatedPayment.createdAt.toISOString(),
        },
        message: "پرداخت رد شد و دسترسی اشتراک بلافاصله لغو گردید.",
      };
    });
  }

  async getUserCommerceProfile(userId: string): Promise<AdminUserCommerceProfile> {
    const now = new Date();

    const [userRecord] = await this.db
      .select({ id: users.id, email: users.email, name: users.name })
      .from(users)
      .where(and(eq(users.id, userId), isNull(users.deletedAt)))
      .limit(1);

    if (!userRecord) {
      throw new Error("user_not_found");
    }

    // Subscriptions
    const subRows = await this.db
      .select({
        sub: userSubscriptions,
        product: { id: products.id, title: products.title, code: products.code },
      })
      .from(userSubscriptions)
      .innerJoin(products, eq(userSubscriptions.productId, products.id))
      .where(eq(userSubscriptions.userId, userId))
      .orderBy(desc(userSubscriptions.createdAt));

    let activeSubscription: AdminSubscriptionRecord | null = null;
    const subscriptionHistory: AdminSubscriptionRecord[] = [];

    for (const r of subRows) {
      let resolvedStatus = r.sub.status;
      const isSubActive = r.sub.status === "active" && new Date(r.sub.expiresAt).getTime() >= now.getTime();
      if (r.sub.status === "active" && !isSubActive) {
        resolvedStatus = "expired";
      }

      const rec: AdminSubscriptionRecord = {
        id: r.sub.id,
        userId: userRecord.id,
        userName: userRecord.name || undefined,
        userEmail: userRecord.email,
        productId: r.product.id,
        productTitle: r.product.title,
        plan: r.product.code,
        status: resolvedStatus,
        startedAt: r.sub.startedAt.toISOString(),
        expiresAt: r.sub.expiresAt.toISOString(),
        orderId: r.sub.orderId,
        createdAt: r.sub.createdAt.toISOString(),
      };

      subscriptionHistory.push(rec);
      if (isSubActive && !activeSubscription) {
        activeSubscription = rec;
      }
    }

    // Entitlements
    const entRows = await this.db
      .select()
      .from(userEntitlements)
      .where(eq(userEntitlements.userId, userId))
      .orderBy(desc(userEntitlements.createdAt));

    const courseIds = entRows.filter((r) => r.resourceType === "course" && r.resourceId).map((r) => r.resourceId!);
    const packIds = entRows.filter((r) => r.resourceType === "content_pack" && r.resourceId).map((r) => r.resourceId!);

    const [courseRows, packRows] = await Promise.all([
      courseIds.length > 0
        ? this.db.select({ id: courses.id, name: courses.name }).from(courses).where(inArray(courses.id, courseIds))
        : Promise.resolve([]),
      packIds.length > 0
        ? this.db.select({ id: contentPacks.id, title: contentPacks.title }).from(contentPacks).where(inArray(contentPacks.id, packIds))
        : Promise.resolve([]),
    ]);

    const titleMap = new Map<string, string>();
    for (const c of courseRows) titleMap.set(c.id, c.name);
    for (const p of packRows) titleMap.set(p.id, p.title);

    const entitlements: AdminEntitlementRecord[] = [];
    const lifetimePurchases: AdminEntitlementRecord[] = [];

    for (const r of entRows) {
      const isLifetime = r.expiresAt === null;
      const isActive = isLifetime || new Date(r.expiresAt!).getTime() >= now.getTime();

      let resourceTitle: string | undefined;
      if (r.resourceType === "subscription") {
        resourceTitle = "اشتراک سراسری آوانا";
      } else if (r.resourceId) {
        resourceTitle = titleMap.get(r.resourceId);
      }

      const rec: AdminEntitlementRecord = {
        id: r.id,
        userId: userRecord.id,
        userName: userRecord.name || undefined,
        userEmail: userRecord.email,
        resourceType: r.resourceType,
        resourceId: r.resourceId,
        resourceTitle,
        sourceType: r.sourceType,
        orderId: r.orderId,
        startsAt: r.startsAt.toISOString(),
        expiresAt: r.expiresAt ? r.expiresAt.toISOString() : null,
        lifetime: isLifetime,
        active: isActive,
        createdAt: r.createdAt.toISOString(),
      };

      entitlements.push(rec);
      if (isLifetime) {
        lifetimePurchases.push(rec);
      }
    }

    // Orders
    const orderRows = await this.db
      .select({
        order: orders,
        product: { id: products.id, title: products.title, type: products.type },
      })
      .from(orders)
      .innerJoin(products, eq(orders.productId, products.id))
      .where(eq(orders.userId, userId))
      .orderBy(desc(orders.createdAt));

    const orderList: AdminOrderRecord[] = orderRows.map((r) => ({
      id: r.order.id,
      orderNumber: r.order.orderNumber,
      userId: userRecord.id,
      userName: userRecord.name || undefined,
      userEmail: userRecord.email,
      productId: r.product.id,
      productTitle: r.product.title,
      productType: r.product.type,
      amount: r.order.amount,
      currency: r.order.currency,
      status: r.order.status,
      createdAt: r.order.createdAt.toISOString(),
      updatedAt: r.order.updatedAt.toISOString(),
    }));

    // Payments
    const paymentRows = await this.db
      .select({
        payment: payments,
        order: { id: orders.id, orderNumber: orders.orderNumber },
      })
      .from(payments)
      .innerJoin(orders, eq(payments.orderId, orders.id))
      .where(eq(payments.userId, userId))
      .orderBy(desc(payments.createdAt));

    const paymentList: AdminPaymentRecord[] = paymentRows.map((r) => ({
      id: r.payment.id,
      orderId: r.order.id,
      orderNumber: r.order.orderNumber,
      userId: userRecord.id,
      userName: userRecord.name || undefined,
      userEmail: userRecord.email,
      amount: r.payment.amount,
      currency: r.payment.currency,
      gateway: r.payment.gateway,
      authority: r.payment.authority,
      transactionId: r.payment.transactionId,
      status: r.payment.status,
      paidAt: r.payment.paidAt ? r.payment.paidAt.toISOString() : null,
      createdAt: r.payment.createdAt.toISOString(),
    }));

    // Wallet
    const [walletRow] = await this.db
      .select({ balance: wallets.balance, currency: wallets.currency })
      .from(wallets)
      .where(eq(wallets.userId, userId))
      .limit(1);

    return {
      user: {
        id: userRecord.id,
        email: userRecord.email,
        name: userRecord.name || undefined,
      },
      activeSubscription,
      subscriptionHistory,
      lifetimePurchases,
      entitlements,
      orders: orderList,
      payments: paymentList,
      wallet: walletRow
        ? { balance: walletRow.balance, currency: walletRow.currency }
        : { balance: 0, currency: "toman" },
    };
  }

  async getContentGenerationPricing(): Promise<ContentGenerationPricingConfig> {
    try {
      const [row] = await this.db
        .select()
        .from(systemConfigurations)
        .where(eq(systemConfigurations.key, "generation_reference_pricing"))
        .limit(1);

      if (!row || !row.value || typeof row.value !== "object") {
        return { ...DEFAULT_CONTENT_GENERATION_PRICING_CONFIG };
      }

      const val = row.value as Record<string, unknown>;
      return {
        referenceDocumentId:
          typeof val.referenceDocumentId === "string"
            ? val.referenceDocumentId
            : DEFAULT_CONTENT_GENERATION_PRICING_CONFIG.referenceDocumentId,
        referenceFileName:
          typeof val.referenceFileName === "string"
            ? val.referenceFileName
            : DEFAULT_CONTENT_GENERATION_PRICING_CONFIG.referenceFileName,
        referenceUsableTokens:
          typeof val.referenceUsableTokens === "number" && !isNaN(val.referenceUsableTokens) && val.referenceUsableTokens > 0
            ? val.referenceUsableTokens
            : DEFAULT_CONTENT_GENERATION_PRICING_CONFIG.referenceUsableTokens,
        lessonBaselinePriceToman:
          typeof val.lessonBaselinePriceToman === "number" && !isNaN(val.lessonBaselinePriceToman) && val.lessonBaselinePriceToman >= 0
            ? val.lessonBaselinePriceToman
            : DEFAULT_CONTENT_GENERATION_PRICING_CONFIG.lessonBaselinePriceToman,
        flashcardBaselinePriceToman:
          typeof val.flashcardBaselinePriceToman === "number" && !isNaN(val.flashcardBaselinePriceToman) && val.flashcardBaselinePriceToman >= 0
            ? val.flashcardBaselinePriceToman
            : DEFAULT_CONTENT_GENERATION_PRICING_CONFIG.flashcardBaselinePriceToman,
        examBaselinePriceToman:
          typeof val.examBaselinePriceToman === "number" && !isNaN(val.examBaselinePriceToman) && val.examBaselinePriceToman >= 0
            ? val.examBaselinePriceToman
            : DEFAULT_CONTENT_GENERATION_PRICING_CONFIG.examBaselinePriceToman,
        summaryFixedPriceToman:
          typeof val.summaryFixedPriceToman === "number" && !isNaN(val.summaryFixedPriceToman) && val.summaryFixedPriceToman >= 0
            ? val.summaryFixedPriceToman
            : DEFAULT_CONTENT_GENERATION_PRICING_CONFIG.summaryFixedPriceToman,
        updatedAt: row.updatedAt ? row.updatedAt.toISOString() : undefined,
        updatedBy: row.updatedBy || null,
      };
    } catch {
      return { ...DEFAULT_CONTENT_GENERATION_PRICING_CONFIG };
    }
  }

  async updateContentGenerationPricing(
    adminId: string,
    input: UpdateContentGenerationPricingInput,
  ): Promise<ContentGenerationPricingConfig> {
    const current = await this.getContentGenerationPricing();

    const updatedValue = {
      referenceDocumentId: current.referenceDocumentId,
      referenceFileName: current.referenceFileName,
      referenceUsableTokens: current.referenceUsableTokens,
      lessonBaselinePriceToman:
        input.lessonBaselinePriceToman !== undefined
          ? input.lessonBaselinePriceToman
          : current.lessonBaselinePriceToman,
      flashcardBaselinePriceToman:
        input.flashcardBaselinePriceToman !== undefined
          ? input.flashcardBaselinePriceToman
          : current.flashcardBaselinePriceToman,
      examBaselinePriceToman:
        input.examBaselinePriceToman !== undefined
          ? input.examBaselinePriceToman
          : current.examBaselinePriceToman,
      summaryFixedPriceToman:
        input.summaryFixedPriceToman !== undefined
          ? input.summaryFixedPriceToman
          : current.summaryFixedPriceToman,
    };

    const now = new Date();
    const isUuid = (val?: string | null): boolean =>
      typeof val === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
    const validAdminUuid = isUuid(adminId) ? adminId : null;

    return this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(systemConfigurations)
        .where(eq(systemConfigurations.key, "generation_reference_pricing"))
        .limit(1);

      if (existing) {
        await tx
          .update(systemConfigurations)
          .set({
            value: updatedValue,
            updatedAt: now,
            updatedBy: validAdminUuid,
          })
          .where(eq(systemConfigurations.key, "generation_reference_pricing"));
      } else {
        await tx.insert(systemConfigurations).values({
          key: "generation_reference_pricing",
          value: updatedValue,
          description: "Baseline reference pricing for AI content generation calibrated on Katzung Chapter 40",
          updatedAt: now,
          updatedBy: validAdminUuid,
        });
      }

      await tx.insert(auditLogs).values({
        id: randomUUID(),
        actorId: validAdminUuid,
        action: "CONTENT_GENERATION_PRICING_UPDATED",
        entityType: "system_configuration",
        entityId: REFERENCE_DOCUMENT_ID,
        details: {
          configKey: "generation_reference_pricing",
          previous: current,
          updated: updatedValue,
        },
        createdAt: now,
      });

      return {
        ...updatedValue,
        updatedAt: now.toISOString(),
        updatedBy: validAdminUuid,
      };
    });
  }

  async getSubscriptionCreditBonuses(): Promise<SubscriptionCreditBonusesConfig> {
    try {
      const [row] = await this.db
        .select()
        .from(systemConfigurations)
        .where(eq(systemConfigurations.key, SUBSCRIPTION_CREDIT_BONUSES_CONFIG_KEY))
        .limit(1);

      if (!row || !row.value || typeof row.value !== "object") {
        return { ...DEFAULT_SUBSCRIPTION_CREDIT_BONUSES };
      }

      const val = row.value as Record<string, unknown>;
      return {
        monthly:
          typeof val.monthly === "number" && !isNaN(val.monthly) && val.monthly >= 0
            ? Math.round(val.monthly)
            : DEFAULT_SUBSCRIPTION_CREDIT_BONUSES.monthly,
        quarterly:
          typeof val.quarterly === "number" && !isNaN(val.quarterly) && val.quarterly >= 0
            ? Math.round(val.quarterly)
            : DEFAULT_SUBSCRIPTION_CREDIT_BONUSES.quarterly,
        annual:
          typeof val.annual === "number" && !isNaN(val.annual) && val.annual >= 0
            ? Math.round(val.annual)
            : DEFAULT_SUBSCRIPTION_CREDIT_BONUSES.annual,
        updatedAt: row.updatedAt ? row.updatedAt.toISOString() : undefined,
        updatedBy: row.updatedBy || null,
      };
    } catch {
      return { ...DEFAULT_SUBSCRIPTION_CREDIT_BONUSES };
    }
  }

  async updateSubscriptionCreditBonuses(
    adminId: string,
    input: Partial<SubscriptionCreditBonusesConfig>,
  ): Promise<SubscriptionCreditBonusesConfig> {
    const current = await this.getSubscriptionCreditBonuses();

    const updatedValue = {
      monthly:
        input.monthly !== undefined && typeof input.monthly === "number" && !isNaN(input.monthly) && input.monthly >= 0
          ? Math.round(input.monthly)
          : current.monthly,
      quarterly:
        input.quarterly !== undefined && typeof input.quarterly === "number" && !isNaN(input.quarterly) && input.quarterly >= 0
          ? Math.round(input.quarterly)
          : current.quarterly,
      annual:
        input.annual !== undefined && typeof input.annual === "number" && !isNaN(input.annual) && input.annual >= 0
          ? Math.round(input.annual)
          : current.annual,
    };

    const now = new Date();
    const isUuid = (val?: string | null): boolean =>
      typeof val === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
    const validAdminUuid = isUuid(adminId) ? adminId : null;

    return this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(systemConfigurations)
        .where(eq(systemConfigurations.key, SUBSCRIPTION_CREDIT_BONUSES_CONFIG_KEY))
        .limit(1);

      if (existing) {
        await tx
          .update(systemConfigurations)
          .set({
            value: updatedValue,
            updatedAt: now,
            updatedBy: validAdminUuid,
          })
          .where(eq(systemConfigurations.key, SUBSCRIPTION_CREDIT_BONUSES_CONFIG_KEY));
      } else {
        await tx.insert(systemConfigurations).values({
          key: SUBSCRIPTION_CREDIT_BONUSES_CONFIG_KEY,
          value: updatedValue,
          description: "Avana Credit gift bonuses awarded to user wallets upon subscription activation",
          updatedAt: now,
          updatedBy: validAdminUuid,
        });
      }

      await tx.insert(auditLogs).values({
        id: randomUUID(),
        actorId: validAdminUuid,
        action: "SUBSCRIPTION_CREDIT_BONUSES_UPDATED",
        entityType: "system_configuration",
        entityId: SUBSCRIPTION_CREDIT_BONUSES_CONFIG_KEY,
        details: {
          configKey: SUBSCRIPTION_CREDIT_BONUSES_CONFIG_KEY,
          previous: current,
          updated: updatedValue,
        },
        createdAt: now,
      });

      return {
        ...updatedValue,
        updatedAt: now.toISOString(),
        updatedBy: validAdminUuid,
      };
    });
  }

  // --- Promotions & Coupons Management ---

  private _promotionService?: PromotionService;
  private get promotionService(): PromotionService {
    if (!this._promotionService) {
      this._promotionService = new PromotionService(this.db);
    }
    return this._promotionService;
  }

  private _toAdminPromotionDetail(res: any): AdminPromotionDetail | null {
    if (!res) return null;
    const p = res.promotion || res;
    return {
      id: p.id,
      name: p.name,
      description: p.description ?? null,
      benefitType: p.benefitType,
      benefitValue: p.benefitValue,
      maxDiscountAmount: p.maxDiscountAmount ?? null,
      minOrderAmount: p.minOrderAmount ?? null,
      maxEligibleAmount: p.maxEligibleAmount ?? null,
      perUserCashbackLimit: p.perUserCashbackLimit ?? null,
      totalCashbackBudget: p.totalCashbackBudget ?? null,
      triggerType: p.triggerType ?? "coupon",
      priority: p.priority ?? 0,
      totalUsageLimit: p.totalUsageLimit ?? null,
      perUserUsageLimit: p.perUserUsageLimit ?? null,
      active: p.active,
      startsAt: p.startsAt ?? null,
      endsAt: p.endsAt ?? null,
      codes: res.codes || p.codes || [],
      productRestrictions: res.productRestrictions || p.productRestrictions || [],
      userRestrictions: res.userRestrictions || p.userRestrictions || [],
      stats: res.stats || p.stats || {
        totalRedemptions: 0,
        completedRedemptions: 0,
        pendingRedemptions: 0,
        totalDiscountGranted: 0,
        totalCashbackGranted: 0,
        remainingUsage: null,
      },
      metadata: p.metadata || {},
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    };
  }

  async listCommercePromotions(params: {
    page: number;
    pageSize: number;
    search?: string;
    status?: string;
    benefitType?: string;
  }): Promise<{ items: any[]; totalCount: number }> {
    return this.promotionService.listPromotions(params);
  }

  async getCommercePromotion(id: string): Promise<AdminPromotionDetail | null> {
    try {
      const details = await this.promotionService.getPromotionDetails(asPromotionId(id as any));
      return this._toAdminPromotionDetail(details);
    } catch {
      return null;
    }
  }

  async createCommercePromotion(
    adminId: string,
    input: any,
  ): Promise<AdminPromotionDetail> {
    const res = await this.promotionService.createPromotion(adminId, input);
    return this._toAdminPromotionDetail(res)!;
  }

  async updateCommercePromotion(
    adminId: string,
    id: string,
    patch: any,
  ): Promise<AdminPromotionDetail> {
    const res = await this.promotionService.updatePromotion(adminId, asPromotionId(id as any), patch);
    return this._toAdminPromotionDetail(res)!;
  }

  async toggleCommercePromotionActive(
    adminId: string,
    id: string,
    active: boolean,
  ): Promise<AdminPromotionDetail> {
    await this.promotionService.togglePromotionActive(adminId, asPromotionId(id as any), active);
    const updated = await this.getCommercePromotion(id);
    if (!updated) {
      throw new DomainError("not_found", "پروموشن یافت نشد.");
    }
    return updated;
  }

  async deleteCommercePromotion(adminId: string, id: string): Promise<boolean> {
    return this.promotionService.deletePromotion(adminId, asPromotionId(id as any));
  }

  async bulkGenerateCommercePromotionCodes(
    adminId: string,
    id: string,
    input: { count: number; prefix?: string; length?: number; maxUses?: number },
  ): Promise<{ generatedCount: number; sampleCodes: string[] }> {
    return this.promotionService.bulkGenerateCodes(adminId, asPromotionId(id as any), input);
  }

  async listCommercePromotionRedemptions(
    id: string | undefined,
    params: { page: number; pageSize: number },
  ): Promise<{ items: any[]; totalCount: number }> {
    return this.promotionService.listPromotionRedemptions(id ? asPromotionId(id as any) : undefined, params);
  }

  // ---------------------------------------------------------------------------
  // Teacher Platform Management
  // ---------------------------------------------------------------------------

  async listTeachers(params: {
    page: number;
    pageSize: number;
    search?: string;
    status?: string;
  }): Promise<AdminTeachersList> {
    const { page, pageSize, search, status } = params;
    const offset = (page - 1) * pageSize;

    const roleIndex = ORGANIZATION_ROLE_PRECEDENCE.indexOf(Roles.teacher);
    const higherRoles = roleIndex > 0 ? ORGANIZATION_ROLE_PRECEDENCE.slice(0, roleIndex) : [];

    const teacherRoleConditions: Array<SQL | undefined> = [
      eq(users.globalRole, Roles.teacher),
      and(
        or(isNull(users.globalRole), and(ne(users.globalRole, Roles.platform_admin), ne(users.globalRole, Roles.content_worker))),
        inArray(
          users.id,
          this.db
            .select({ userId: organizationMemberships.userId })
            .from(organizationMemberships)
            .where(eq(organizationMemberships.role, Roles.teacher))
        ),
        higherRoles.length > 0
          ? notInArray(
              users.id,
              this.db
                .select({ userId: organizationMemberships.userId })
                .from(organizationMemberships)
                .where(inArray(organizationMemberships.role, higherRoles))
            )
          : undefined,
      ),
      inArray(
        users.id,
        this.db
          .select({ teacherId: classrooms.teacherId })
          .from(classrooms)
      ),
    ];

    const conditions: Array<SQL | undefined> = [
      isNull(users.deletedAt),
    ];

    if (search && search.trim()) {
      const s = `%${search.trim()}%`;
      conditions.push(
        or(
          ilike(users.email, s),
          ilike(users.name, s),
          ilike(users.university, s),
        )
      );
    }

    if (status && status !== "all") {
      if (status === "approved" || status === "active") {
        conditions.push(
          and(
            eq(users.teacherStatus, "approved"),
            or(...teacherRoleConditions),
          )
        );
      } else if (status === "pending" || status === "inactive") {
        conditions.push(eq(users.teacherStatus, "pending"));
      } else if (status === "rejected") {
        conditions.push(eq(users.teacherStatus, "rejected"));
      }
    } else {
      conditions.push(
        or(
          and(
            eq(users.teacherStatus, "approved"),
            or(...teacherRoleConditions),
          ),
          eq(users.teacherStatus, "pending"),
          eq(users.teacherStatus, "rejected"),
        )
      );
    }

    const whereClause = and(...conditions);

    const [countResult, userRows] = await Promise.all([
      this.db.select({ count: count() }).from(users).where(whereClause),
      this.db.select().from(users).where(whereClause).limit(pageSize).offset(offset).orderBy(desc(users.createdAt)),
    ]);

    const totalCount = Number(countResult[0]?.count ?? 0);
    const userIds = userRows.map((u) => u.id);

    const allTeachersWhere = and(isNull(users.deletedAt), or(...teacherRoleConditions));
    const [globalTeachersCountRes, allClassrooms, allMembers, allExams] = await Promise.all([
      this.db.select({ count: count() }).from(users).where(allTeachersWhere),
      this.db.select({ id: classrooms.id, teacherId: classrooms.teacherId }).from(classrooms),
      this.db
        .select({ studentId: classroomMembers.studentId, classroomId: classroomMembers.classroomId })
        .from(classroomMembers)
        .where(eq(classroomMembers.status, "active")),
      this.db.select({ id: teacherExams.id, classroomId: teacherExams.classroomId }).from(teacherExams),
    ]);

    const totalTeachers = Number(globalTeachersCountRes[0]?.count ?? 0);
    const totalClassrooms = allClassrooms.length;
    const totalExams = allExams.length;

    const uniqueStudentIds = new Set(allMembers.map((m) => m.studentId));
    const totalStudents = uniqueStudentIds.size;

    const stats: AdminTeacherStats = {
      totalTeachers,
      totalClassrooms,
      totalExams,
      totalStudents,
    };

    if (userIds.length === 0) {
      return {
        teachers: [],
        totalCount,
        stats,
      };
    }

    const classroomsByTeacher = new Map<string, string[]>();
    for (const c of allClassrooms) {
      const existing = classroomsByTeacher.get(c.teacherId) || [];
      existing.push(c.id);
      classroomsByTeacher.set(c.teacherId, existing);
    }

    const examsByClassroom = new Map<string, number>();
    for (const e of allExams) {
      examsByClassroom.set(e.classroomId, (examsByClassroom.get(e.classroomId) || 0) + 1);
    }

    const membersByClassroom = new Map<string, Set<string>>();
    for (const m of allMembers) {
      const set = membersByClassroom.get(m.classroomId) || new Set<string>();
      set.add(m.studentId);
      membersByClassroom.set(m.classroomId, set);
    }

    const teachers: AdminTeacherRecord[] = userRows.map((u) => {
      const classroomIds = classroomsByTeacher.get(u.id) || [];
      const classroomsCount = classroomIds.length;

      let examsCount = 0;
      const teacherStudentSet = new Set<string>();

      for (const cId of classroomIds) {
        examsCount += examsByClassroom.get(cId) || 0;
        const cMembers = membersByClassroom.get(cId);
        if (cMembers) {
          for (const sId of cMembers) {
            teacherStudentSet.add(sId);
          }
        }
      }

      return {
        id: u.id,
        name: u.name,
        email: u.email,
        role: "teacher",
        teacherStatus: (u.teacherStatus as "pending" | "approved" | "rejected") || "approved",
        emailVerified: !!u.emailVerifiedAt,
        createdAt: safeToIsoString(u.createdAt),
        lastActiveAt: safeToIsoString(u.updatedAt),
        classroomsCount,
        examsCount,
        studentsCount: teacherStudentSet.size,
        university: u.university ?? null,
        faculty: u.faculty ?? null,
        department: u.department ?? null,
        phoneNumber: u.phoneNumber ?? null,
      };
    });

    return {
      teachers,
      totalCount,
      stats,
    };
  }

  async getTeacherOverview(teacherId: string): Promise<AdminTeacherOverview> {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(teacherId);
    if (!isUuid) {
      throw new Error("teacher_not_found");
    }

    const [userRecord] = await this.db
      .select()
      .from(users)
      .where(and(eq(users.id, teacherId), isNull(users.deletedAt)))
      .limit(1);

    if (!userRecord) {
      throw new Error("teacher_not_found");
    }

    const classroomRows = await this.db
      .select({
        classroom: classrooms,
        course: { id: courses.id, name: courses.name },
      })
      .from(classrooms)
      .leftJoin(courses, and(eq(classrooms.courseId, courses.id), isNull(courses.deletedAt)))
      .where(eq(classrooms.teacherId, teacherId))
      .orderBy(desc(classrooms.createdAt));

    const classroomIds = classroomRows.map((r) => r.classroom.id).filter(Boolean);

    let memberRows: Array<{ classroomId: string; studentId: string; status: string }> = [];
    let examRows: Array<typeof teacherExams.$inferSelect> = [];
    let questionRows: Array<{ id: string; examId: string }> = [];
    let attemptRows: Array<typeof teacherExamAttempts.$inferSelect & { studentName?: string; studentEmail?: string }> = [];

    if (classroomIds.length > 0) {
      const [members, exams] = await Promise.all([
        this.db
          .select({
            classroomId: classroomMembers.classroomId,
            studentId: classroomMembers.studentId,
            status: classroomMembers.status,
          })
          .from(classroomMembers)
          .where(and(inArray(classroomMembers.classroomId, classroomIds), eq(classroomMembers.status, "active"))),
        this.db
          .select()
          .from(teacherExams)
          .where(inArray(teacherExams.classroomId, classroomIds))
          .orderBy(desc(teacherExams.createdAt)),
      ]);
      memberRows = members;
      examRows = exams;

      const examIds = examRows.map((e) => e.id).filter(Boolean);
      if (examIds.length > 0) {
        const [questions, rawAttempts] = await Promise.all([
          this.db
            .select({ id: teacherExamQuestions.id, examId: teacherExamQuestions.examId })
            .from(teacherExamQuestions)
            .where(inArray(teacherExamQuestions.examId, examIds)),
          this.db
            .select({
              attempt: teacherExamAttempts,
              student: { id: users.id, name: users.name, email: users.email },
            })
            .from(teacherExamAttempts)
            .leftJoin(users, eq(teacherExamAttempts.studentId, users.id))
            .where(inArray(teacherExamAttempts.examId, examIds))
            .orderBy(desc(teacherExamAttempts.startedAt)),
        ]);
        questionRows = questions;
        attemptRows = rawAttempts.map((r) => ({
          ...r.attempt,
          studentName: r.student?.name ?? "دانش‌آموز",
          studentEmail: r.student?.email ?? "",
        }));
      }
    }

    const membersByClassroomId = new Map<string, Set<string>>();
    const uniqueTeacherStudents = new Set<string>();
    for (const m of memberRows) {
      const set = membersByClassroomId.get(m.classroomId) || new Set<string>();
      set.add(m.studentId);
      membersByClassroomId.set(m.classroomId, set);
      uniqueTeacherStudents.add(m.studentId);
    }

    const examsByClassroomId = new Map<string, number>();
    const classroomTitleById = new Map<string, string>();
    for (const r of classroomRows) {
      classroomTitleById.set(r.classroom.id, r.classroom.title);
    }
    for (const e of examRows) {
      examsByClassroomId.set(e.classroomId, (examsByClassroomId.get(e.classroomId) || 0) + 1);
    }

    const questionsByExamId = new Map<string, number>();
    for (const q of questionRows) {
      questionsByExamId.set(q.examId, (questionsByExamId.get(q.examId) || 0) + 1);
    }

    const attemptsByExamId = new Map<string, number>();
    const scoresByExamId = new Map<string, { total: number; count: number }>();
    for (const a of attemptRows) {
      attemptsByExamId.set(a.examId, (attemptsByExamId.get(a.examId) || 0) + 1);
      if (a.score !== null && a.score !== undefined && (a.status === "submitted" || a.status === "graded" || a.status === "timed_out")) {
        const scoreNum = Number(a.score);
        const maxScoreNum = Number(a.maxScore) || 100;
        const percentageNum = a.percentage !== null && a.percentage !== undefined ? Number(a.percentage) : (maxScoreNum > 0 ? (scoreNum / maxScoreNum) * 100 : 0);
        if (!isNaN(percentageNum)) {
          const current = scoresByExamId.get(a.examId) || { total: 0, count: 0 };
          current.total += percentageNum;
          current.count += 1;
          scoresByExamId.set(a.examId, current);
        }
      }
    }

    const classroomsList: AdminTeacherClassroom[] = classroomRows.map((r) => ({
      id: r.classroom.id,
      title: r.classroom.title,
      description: r.classroom.description ?? null,
      inviteCode: r.classroom.inviteCode,
      status: r.classroom.status,
      createdAt: safeToIsoString(r.classroom.createdAt),
      courseId: r.course?.id ?? null,
      courseTitle: r.course?.name ?? null,
      membersCount: (membersByClassroomId.get(r.classroom.id) || new Set()).size,
      examsCount: examsByClassroomId.get(r.classroom.id) || 0,
    }));

    const examsList: AdminTeacherExam[] = examRows.map((e) => {
      const scoreObj = scoresByExamId.get(e.id);
      const averageScore = scoreObj && scoreObj.count > 0 ? Math.round((scoreObj.total / scoreObj.count) * 10) / 10 : null;
      return {
        id: e.id,
        classroomId: e.classroomId,
        classroomTitle: classroomTitleById.get(e.classroomId) || "کلاس",
        title: e.title,
        status: e.status,
        durationMinutes: e.durationMinutes ?? null,
        startsAt: safeToIsoString(e.startsAt),
        endsAt: safeToIsoString(e.endsAt),
        questionsCount: questionsByExamId.get(e.id) || 0,
        attemptsCount: attemptsByExamId.get(e.id) || 0,
        averageScore,
      };
    });

    const recentActivity: AdminTeacherActivity[] = attemptRows.slice(0, 10).map((a) => {
      const examTitle = examRows.find((e) => e.id === a.examId)?.title || "آزمون";
      const classroomId = examRows.find((e) => e.id === a.examId)?.classroomId;
      const classroomTitle = (classroomId && classroomTitleById.get(classroomId)) || "کلاس";
      return {
        attemptId: a.id,
        studentId: a.studentId,
        studentName: a.studentName || "دانش‌آموز",
        studentEmail: a.studentEmail || "",
        examId: a.examId,
        examTitle,
        classroomTitle,
        status: a.status,
        score: a.score !== null && a.score !== undefined ? Number(a.score) : null,
        maxScore: a.maxScore !== null && a.maxScore !== undefined ? Number(a.maxScore) : null,
        percentage: a.percentage !== null && a.percentage !== undefined ? Number(a.percentage) : null,
        passed: a.passed ?? null,
        startedAt: safeToIsoString(a.startedAt),
        submittedAt: safeToIsoOrNull(a.submittedAt),
      };
    });

    return {
      teacher: {
        id: userRecord.id,
        name: userRecord.name,
        email: userRecord.email,
        role: "teacher",
        teacherStatus: (userRecord.teacherStatus as "pending" | "approved" | "rejected") || "approved",
        emailVerified: !!userRecord.emailVerifiedAt,
        phoneVerified: !!userRecord.phoneVerifiedAt,
        isVerified: !!(userRecord.emailVerifiedAt || userRecord.phoneVerifiedAt),
        createdAt: safeToIsoString(userRecord.createdAt),
        lastActiveAt: safeToIsoString(userRecord.updatedAt),
        university: userRecord.university ?? null,
        faculty: userRecord.faculty ?? null,
        department: userRecord.department ?? null,
        phoneNumber: userRecord.phoneNumber ?? null,
      },
      stats: {
        classroomsCount: classroomRows.length,
        examsCount: examRows.length,
        studentsCount: uniqueTeacherStudents.size,
        attemptsCount: attemptRows.length,
      },
      classrooms: classroomsList,
      exams: examsList,
      recentActivity,
    };
  }

  async approveTeacher(adminId: string, teacherId: string): Promise<void> {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(teacherId);
    if (!isUuid) {
      throw new Error("teacher_not_found");
    }

    await this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(users)
        .where(and(eq(users.id, teacherId), isNull(users.deletedAt)))
        .limit(1);

      if (!existing) {
        throw new Error("teacher_not_found");
      }

      await tx
        .update(users)
        .set({ teacherStatus: "approved", updatedAt: new Date() })
        .where(eq(users.id, teacherId));

      const memberships = await tx
        .select()
        .from(organizationMemberships)
        .where(eq(organizationMemberships.userId, teacherId));

      if (memberships.length > 0) {
        const hasTeacherMembership = memberships.some((m) => m.role === Roles.teacher);
        if (!hasTeacherMembership) {
          const studentMembership = memberships.find((m) => m.role === Roles.student);
          if (studentMembership) {
            await tx
              .update(organizationMemberships)
              .set({ role: Roles.teacher, updatedAt: new Date() })
              .where(eq(organizationMemberships.id, studentMembership.id));
          } else {
            // User does not have a student membership to upgrade (e.g. holds higher roles like org_admin).
            // Create a dedicated personal workspace with teacher role without downgrading existing memberships.
            const orgId = randomUUID();
            const orgName = existing.name ? `فضای یادگیری ${existing.name}` : "فضای یادگیری آوانا";
            const slug = `${existing.id.slice(0, 8)}-teacher`;
            await tx.insert(organizations).values({
              id: orgId,
              name: orgName,
              slug,
              createdAt: new Date(),
              updatedAt: new Date(),
            });
            await tx.insert(organizationMemberships).values({
              id: randomUUID(),
              organizationId: orgId,
              userId: teacherId,
              role: Roles.teacher,
              createdAt: new Date(),
              updatedAt: new Date(),
            });
          }
        }
      } else {
        const orgId = randomUUID();
        const orgName = existing.name ? `فضای یادگیری ${existing.name}` : "فضای یادگیری آوانا";
        const slug = `${existing.id.slice(0, 8)}-teacher`;
        await tx.insert(organizations).values({
          id: orgId,
          name: orgName,
          slug,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
        await tx.insert(organizationMemberships).values({
          id: randomUUID(),
          organizationId: orgId,
          userId: teacherId,
          role: Roles.teacher,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
      }

      await tx.insert(auditLogs).values({
        id: randomUUID(),
        actorId: adminId,
        action: "TEACHER_APPROVED",
        entityType: "teacher",
        entityId: teacherId,
        details: { previousStatus: existing.teacherStatus, newStatus: "approved" },
        createdAt: new Date(),
      });
    });
  }

  async rejectTeacher(adminId: string, teacherId: string, reason?: string): Promise<void> {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(teacherId);
    if (!isUuid) {
      throw new Error("teacher_not_found");
    }

    await this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(users)
        .where(and(eq(users.id, teacherId), isNull(users.deletedAt)))
        .limit(1);

      if (!existing) {
        throw new Error("teacher_not_found");
      }

      await tx
        .update(users)
        .set({ teacherStatus: "rejected", updatedAt: new Date() })
        .where(eq(users.id, teacherId));

      const memberships = await tx
        .select()
        .from(organizationMemberships)
        .where(eq(organizationMemberships.userId, teacherId));

      for (const m of memberships) {
        if (m.role === Roles.teacher) {
          await tx
            .update(organizationMemberships)
            .set({ role: Roles.student, updatedAt: new Date() })
            .where(eq(organizationMemberships.id, m.id));
        }
      }

      if (existing.globalRole === Roles.teacher) {
        await tx
          .update(users)
          .set({ globalRole: null, updatedAt: new Date() })
          .where(eq(users.id, teacherId));
      }

      await tx.insert(auditLogs).values({
        id: randomUUID(),
        actorId: adminId,
        action: "TEACHER_REJECTED",
        entityType: "teacher",
        entityId: teacherId,
        details: { previousStatus: existing.teacherStatus, newStatus: "rejected", reason: reason || null },
        createdAt: new Date(),
      });
    });
  }
}
