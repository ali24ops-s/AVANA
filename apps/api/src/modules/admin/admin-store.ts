/**
 * Admin store abstractions.
 *
 * Provides aggregated queries and platform-wide data access for the admin panel.
 */

export type DashboardStats = {
  totalUsers: number;
  newUsersToday: number;
  totalCourses: number;
  totalLessons: number;
  totalFlashcards: number;
  totalQuizzes: number;
  totalDocuments: number;
  generationSuccessRate: number; // percentage
  generationsToday: number;
};

export type AdminUserRecord = {
  id: string;
  email: string;
  name?: string;
  role: string;
  teacherStatus?: "pending" | "approved" | "rejected";
  emailVerified: boolean;
  phoneVerified: boolean;
  isVerified: boolean;
  createdAt: string;
  lastActiveAt?: string;
  university?: string | null;
  faculty?: string | null;
  department?: string | null;
  phoneNumber?: string | null;
};

export type AdminUsersList = {
  users: AdminUserRecord[];
  totalCount: number;
};

export type GenerationUserCostStatus = "debited" | "refunded" | "free" | "unavailable";

export interface GenerationUserCost {
  isAvailable: boolean;
  status: GenerationUserCostStatus;
  statusLabel: string;
  chargedAmountToman?: number;
  refundedAmountToman?: number;
  netPaidAmountToman?: number;
  formattedNetPaid?: string;
  isFree?: boolean;
}

export interface FileOperationFinancialRecord {
  jobId: string;
  type: string;
  status: string;
  createdAt: string;
  userCost: GenerationUserCost;
}

export interface FileFinancialSummary {
  documentId: string;
  documentName: string;
  totalOperationsCount: number;
  totalDebitedToman: number;
  totalRefundedToman: number;
  totalNetPaidToman: number;
  formattedTotalNetPaid: string;
  hasUnavailableRecords: boolean;
  hasRefundedRecords: boolean;
  isComplete: boolean;
  operations: FileOperationFinancialRecord[];
}

export type AdminGenerationJobRecord = {
  id: string;
  type: string;
  status: string;
  errorMessage: string | null;
  createdAt: string;
  completedAt: string | null;
  documentName?: string;
  userEmail?: string;
  userCost?: GenerationUserCost;
};

export type DataIntegrityReport = {
  lessonsWithoutModule: number;
  flashcardsWithoutLesson: number;
  quizzesWithoutLesson: number;
  documentsWithoutCourse: number;
  failedGenerations: number;
};

export type AdminCourseScope = "official" | "teacher" | "user";

export interface AdminCourseActorInfo {
  id: string;
  name: string;
  email: string;
  role?: string;
}

export interface AdminCourseClassroomInfo {
  id: string;
  title: string;
  inviteCode: string;
  teacherId?: string;
  teacherName?: string;
}

export interface AdminCourseRecord {
  id: string;
  slug?: string | null;
  name: string;
  subject: string | null;
  description?: string | null;
  status: string;
  isOfficial: boolean;
  scope: AdminCourseScope;
  organizationId: string;
  createdAt: string;
  updatedAt?: string;
  creator?: AdminCourseActorInfo | null;
  owner?: AdminCourseActorInfo | null;
  teacher?: AdminCourseActorInfo | null;
  classroom?: AdminCourseClassroomInfo | null;
  hasContent: boolean;
  needsReview?: boolean;
  counts: {
    modules: number;
    lessons: number;
    flashcards: number;
    quizzes: number;
    quizQuestions?: number;
  };
  product?: {
    id: string;
    code: string;
    price: number;
    currency: string;
    active: boolean;
  } | null;
  publication?: {
    id: string;
    version: number;
    status: string;
    publishedAt?: string | null;
  } | null;
}

export interface AdminCoursesList {
  courses: AdminCourseRecord[];
  totalCount: number;
  counts?: {
    official: number;
    teacher: number;
    user: number;
  };
}

import type {
  DocumentGenerationProgressResource,
  ContentGenerationPricingConfig,
  UpdateContentGenerationPricingInput,
  SubscriptionCreditBonusesConfig,
} from "@avana/domain";

export interface AdminDocumentRecord {
  id: string;
  organizationId: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  status: string;
  createdAt: string;
  courseName?: string;
  ownerEmail?: string;
  generationProgress?: DocumentGenerationProgressResource | null;
}

export interface AdminSystemHealth {
  database: "healthy" | "error" | string;
  redis: "healthy" | "unhealthy" | "disabled" | "not_configured" | "unknown" | string;
  ai: "healthy" | "warning" | "error" | "unhealthy" | "degraded" | "unknown" | string;
  lastCheck: string;
  services?: {
    database: { status: string; reason?: string | null; latencyMs?: number | null };
    redis: { status: string; reason?: string | null; latencyMs?: number | null };
    ai: { status: string; reason?: string | null; latencyMs?: number | null };
  };
}

export interface AdminStoreOptions {
  redisUrl?: string;
  systemOrganizationId?: string;
  errorStore?: import("../../observability/error-monitoring-store.js").ErrorMonitoringStore;
  gateway?: {
    checkHealth?: () => Promise<{
      status: string;
      latencyMs?: number | null;
      reason?: string | null;
      provider?: string;
    }>;
  };
}

export interface AdminLogRecord {
  id: string;
  timestamp: string;
  level: "INFO" | "WARNING" | "ERROR";
  service: string;
  message: string;
  requestId?: string;
  userId?: string;
}

export interface AdminAuditRecord {
  id: string;
  adminEmail: string;
  action: string;
  entity: string;
  entityId: string;
  timestamp: string;
  metadata: Record<string, unknown> | null;
}

export interface AdminLessonRecord {
  id: string;
  title: string;
  courseName?: string;
  moduleTitle?: string;
  publicationStatus: string;
  createdAt: string;
}

export interface AdminLessonDetailRecord extends AdminLessonRecord {
  contentMarkdown: string;
  reference?: string | null;
  moduleId?: string;
  generatedContentId?: string | null;
  flashcards?: Array<{
    id: string;
    front: string;
    back: string;
    explanation?: string | null;
    difficulty?: string | null;
  }>;
  quizQuestions?: Array<{
    id: string;
    question: string;
    choices?: string[] | null;
    correctAnswer: unknown;
    explanation?: string | null;
    difficulty?: string | null;
  }>;
}

export interface AdminFlashcardRecord {
  id: string;
  front: string;
  back: string;
  lessonTitle?: string;
  createdAt: string;
}

export interface AdminExamRecord {
  id: string;
  title: string;
  passingScore: number;
  questionCount: number;
  createdAt: string;
}

export interface AdminGenerationDetailSource {
  documentId: string;
  originalName: string;
  role: string;
  orderIndex: number;
  sizeBytes?: number;
  mimeType?: string;
  status?: string;
}

export interface AdminGenerationDetail extends AdminGenerationJobRecord {
  organizationId?: string;
  documentId?: string;
  courseId?: string;
  questionPatternId?: string | null;
  questionPatternVersion?: number | null;
  provider?: string;
  model?: string;
  startedAt?: string;
  durationMs?: number;
  retryCount?: number;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  errorType?: string;
  httpStatus?: number;
  payload?: unknown;
  user?: { id: string; email: string };
  organization?: { id: string; name: string };
  document?: { id: string; originalName: string; sizeBytes?: number; mimeType?: string };
  course?: { id: string; name?: string };
  sources?: AdminGenerationDetailSource[];
  fileFinancialSummary?: FileFinancialSummary;
}

export interface AdminCourseHierarchyLesson {
  id: string;
  title: string;
  publicationStatus: string;
  flashcardCount: number;
  quizCount: number;
  hasContent: boolean;
  createdAt: string;
  generatedContentId?: string | null;
}

export interface AdminCourseHierarchyGroup {
  id: string;
  title: string;
  sortOrder: number;
}

export interface AdminCourseHierarchyModule {
  id: string;
  title: string;
  sortOrder: number;
  subCourseGroupId?: string | null;
  unapprovableContentCount?: number;
  lessons: AdminCourseHierarchyLesson[];
}

export interface AdminCourseHierarchy {
  id: string;
  name: string;
  subject: string | null;
  groups?: AdminCourseHierarchyGroup[];
  modules: AdminCourseHierarchyModule[];
  courseFlashcardCount?: number;
  courseQuizCount?: number;
  courseQuizQuestionCount?: number;
  totalQuizQuestionCount?: number;
}

export interface AdminAnalyticsPeriodStats {
  newUsers: number;
  courses: number;
  lessons: number;
  flashcards: number;
  quizzes: number;
  aiJobs: number;
  aiSuccess: number;
  aiFailed: number;
}

export interface AdminAnalytics {
  total: {
    totalUsers: number;
    totalCourses?: number;
    totalLessons: number;
    totalFlashcards?: number;
    totalQuizzes?: number;
  };
  today: AdminAnalyticsPeriodStats;
  last7Days: AdminAnalyticsPeriodStats;
  last30Days: AdminAnalyticsPeriodStats;
}

export interface AdminAiAnalyticsOverview {
  totalJobs: number;
  successful: number;
  failed: number;
  processing: number;
  queued?: number;
  successRate: number;
  averageDurationMs: number;
}

export interface AdminAiAnalyticsTokens {
  available: boolean;
  input: number;
  output: number;
  total: number;
}

export interface AdminAiAnalytics {
  overview: AdminAiAnalyticsOverview;
  byType: Record<string, { total: number; success: number }>;
  tokens: AdminAiAnalyticsTokens;
}

export interface AdminCommerceStats {
  totalRevenue: number;
  todayRevenue: number;
  currentMonthRevenue: number;
  successfulOrders: number;
  activeSubscriptions: number;
  lifetimePurchases: number;
  subscriptionRevenue: number;
  courseRevenue: number;
  contentPackRevenue: number;
  pendingOrders: number;
  failedPayments: number;
}

export interface AdminOrderRecord {
  id: string;
  orderNumber: string;
  userId: string;
  userName?: string;
  userEmail: string;
  productId: string;
  productTitle: string;
  productType: string;
  amount: number;
  currency: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  paymentStatus?: string;
  paymentGateway?: string;
  paymentTransactionId?: string;
}

export interface AdminOrdersList {
  orders: AdminOrderRecord[];
  totalCount: number;
}

export interface AdminPaymentRecord {
  id: string;
  orderId: string;
  orderNumber: string;
  userId: string;
  userName?: string;
  userEmail: string;
  productId?: string;
  productTitle?: string;
  productType?: string;
  amount: number;
  currency: string;
  gateway: string;
  authority: string | null;
  transactionId: string | null;
  status: string;
  trackingNumber?: string | null;
  sourceCardLast4?: string | null;
  payerName?: string | null;
  receiptUrl?: string | null;
  initialValidationResult?: Record<string, unknown> | null;
  rejectionReason?: string | null;
  reviewedAt?: string | null;
  reviewedBy?: string | null;
  reviewerEmail?: string | null;
  paidAt: string | null;
  createdAt: string;
}

export interface AdminPaymentsList {
  payments: AdminPaymentRecord[];
  totalCount: number;
}

export interface AdminSubscriptionRecord {
  id: string;
  userId: string;
  userName?: string;
  userEmail: string;
  productId: string;
  productTitle: string;
  plan: string;
  status: "active" | "expired" | "cancelled" | string;
  startedAt: string;
  expiresAt: string;
  orderId: string | null;
  createdAt: string;
}

export interface AdminSubscriptionsList {
  subscriptions: AdminSubscriptionRecord[];
  totalCount: number;
}

export interface AdminEntitlementRecord {
  id: string;
  userId: string;
  userName?: string;
  userEmail: string;
  resourceType: "subscription" | "content_pack" | "course" | string;
  resourceId: string | null;
  resourceTitle?: string;
  sourceType: "purchase" | "admin_grant" | "promotion" | "gift" | string;
  orderId: string | null;
  startsAt: string;
  expiresAt: string | null;
  lifetime: boolean;
  active: boolean;
  createdAt: string;
}

export interface AdminEntitlementsList {
  entitlements: AdminEntitlementRecord[];
  totalCount: number;
}

export interface AdminProductRecord {
  id: string;
  code: string;
  type: string;
  title: string;
  description: string | null;
  price: number;
  currency: string;
  targetType: string | null;
  targetId: string | null;
  durationDays: number | null;
  active: boolean;
  createdAt: string;
  targetTitle?: string;
}

export interface AdminUserCommerceProfile {
  user: { id: string; email: string; name?: string };
  activeSubscription: AdminSubscriptionRecord | null;
  subscriptionHistory: AdminSubscriptionRecord[];
  lifetimePurchases: AdminEntitlementRecord[];
  entitlements: AdminEntitlementRecord[];
  orders: AdminOrderRecord[];
  payments: AdminPaymentRecord[];
  wallet?: {
    balance: number;
    currency: string;
  } | null;
}

export interface AdminGrantInput {
  userId: string;
  resourceType: "subscription" | "course" | "content_pack" | "content" | "wallet";
  resourceId?: string | null;
  durationDays?: number;
  amount?: number;
  reason?: string;
  idempotencyKey?: string;
}

export interface AdminStore {
  // Phase 1
  getDashboardStats(): Promise<DashboardStats>;
  listUsers(params: { page: number; pageSize: number; search?: string; role?: string; status?: string }): Promise<AdminUsersList>;
  listGenerationJobs(params: { page: number; pageSize: number; status?: string }): Promise<{ jobs: AdminGenerationJobRecord[]; totalCount: number }>;
  getDataIntegrityReport(): Promise<DataIntegrityReport>;

  // Phase 2
  listCourses(params: {
    page: number;
    pageSize: number;
    search?: string;
    scope?: "official" | "teacher" | "user" | "all";
  }): Promise<AdminCoursesList>;
  getCourseById(courseId: string): Promise<AdminCourseRecord | null>;
  listDocuments(params: { page: number; pageSize: number; search?: string; status?: string }): Promise<{ documents: AdminDocumentRecord[]; totalCount: number }>;
  getDocument(id: string): Promise<AdminDocumentRecord | null>;
  getSystemHealth(): Promise<AdminSystemHealth>;
  listLogs(params: { page: number; pageSize: number; level?: string }): Promise<{ logs: AdminLogRecord[]; totalCount: number }>;
  listAuditLogs(params: { page: number; pageSize: number; search?: string; action?: string; entityType?: string; adminEmail?: string; from?: string }): Promise<{ logs: AdminAuditRecord[]; totalCount: number }>;
  
  // Content Phase 2
  listLessons(params: { page: number; pageSize: number; search?: string }): Promise<{ lessons: AdminLessonRecord[]; totalCount: number }>;
  getLesson?(id: string): Promise<AdminLessonDetailRecord | null>;
  updateLessonContent?(id: string, contentMarkdown: string): Promise<void>;
  updateLesson?(id: string, updates: { reference?: string | null; title?: string; contentMarkdown?: string }): Promise<void>;
  listFlashcards(params: { page: number; pageSize: number; search?: string }): Promise<{ flashcards: AdminFlashcardRecord[]; totalCount: number }>;
  listExams(params: { page: number; pageSize: number; search?: string }): Promise<{ exams: AdminExamRecord[]; totalCount: number }>;
  getCourseHierarchy(courseId: string): Promise<AdminCourseHierarchy | null>;
  getGenerationJob(id: string): Promise<AdminGenerationDetail | null>;

  // Phase 3 Analytics
  getAnalytics(): Promise<AdminAnalytics>;
  getAiAnalytics(): Promise<AdminAiAnalytics>;

  // Phase 4: Mutations
  updateUserRole(adminId: string, targetUserId: string, newRole: string): Promise<void>;
  deleteUser(adminId: string, targetUserId: string): Promise<void>;
  updateCourseMetadata(adminId: string, courseId: string, payload: { name?: string; slug?: string; subject?: string; targetAcademicFields?: string[] }): Promise<void>;
  retryDocumentProcessing(adminId: string, documentId: string): Promise<void>;
  retryGenerationJob(adminId: string, jobId: string): Promise<void>;

  // Monetization & Commerce
  getCommerceStats(): Promise<AdminCommerceStats>;
  listCommerceOrders(params: { page: number; pageSize: number; search?: string; status?: string; from?: string; to?: string }): Promise<AdminOrdersList>;
  listCommercePayments(params: { page: number; pageSize: number; search?: string; gateway?: string; status?: string; from?: string; to?: string; category?: string; productType?: string }): Promise<AdminPaymentsList>;
  listCommerceSubscriptions(params: { page: number; pageSize: number; search?: string; status?: string }): Promise<AdminSubscriptionsList>;
  listCommerceEntitlements(params: { page: number; pageSize: number; search?: string; resourceType?: string; sourceType?: string; status?: string }): Promise<AdminEntitlementsList>;
  listCommerceProducts(): Promise<AdminProductRecord[]>;
  updateCommerceProduct(adminId: string, productId: string, payload: { active?: boolean; price?: number }): Promise<AdminProductRecord>;
  grantCommerceEntitlement(adminId: string, input: AdminGrantInput): Promise<AdminEntitlementRecord>;
  cancelCommerceSubscription(
    adminId: string,
    subscriptionId: string,
    reason?: string,
  ): Promise<{ success: boolean; subscription: AdminSubscriptionRecord; message?: string }>;
  revokeCommerceEntitlement(
    adminId: string,
    entitlementId: string,
    reason?: string,
  ): Promise<{ success: boolean; entitlement: AdminEntitlementRecord; message?: string }>;
  getCommercePayment(paymentId: string): Promise<AdminPaymentRecord | null>;
  approveCommercePayment(
    adminId: string,
    paymentId: string,
  ): Promise<{ success: boolean; payment: AdminPaymentRecord; message?: string }>;
  rejectCommercePayment(
    adminId: string,
    paymentId: string,
    reason: string,
  ): Promise<{ success: boolean; payment: AdminPaymentRecord; message?: string }>;
  listRejectedGeneratedContents(params: {
    page: number;
    pageSize: number;
    type?: string;
    courseId?: string;
    search?: string;
  }): Promise<{ items: AdminRejectedContentRecord[]; totalCount: number }>;
  getUserCommerceProfile(userId: string): Promise<AdminUserCommerceProfile>;
  getContentGenerationPricing(): Promise<ContentGenerationPricingConfig>;
  updateContentGenerationPricing(
    adminId: string,
    input: UpdateContentGenerationPricingInput,
  ): Promise<ContentGenerationPricingConfig>;
  getSubscriptionCreditBonuses(): Promise<SubscriptionCreditBonusesConfig>;
  updateSubscriptionCreditBonuses(
    adminId: string,
    input: Partial<SubscriptionCreditBonusesConfig>,
  ): Promise<SubscriptionCreditBonusesConfig>;

  // Promotions & Coupons Management
  listCommercePromotions(params: {
    page: number;
    pageSize: number;
    search?: string;
    status?: string;
    benefitType?: string;
  }): Promise<{ items: AdminPromotionListItem[]; totalCount: number }>;
  getCommercePromotion(id: string): Promise<AdminPromotionDetail | null>;
  createCommercePromotion(
    adminId: string,
    input: CreateAdminPromotionInput,
  ): Promise<AdminPromotionDetail>;
  updateCommercePromotion(
    adminId: string,
    id: string,
    patch: UpdateAdminPromotionInput,
  ): Promise<AdminPromotionDetail>;
  toggleCommercePromotionActive(
    adminId: string,
    id: string,
    active: boolean,
  ): Promise<AdminPromotionDetail>;
  deleteCommercePromotion(adminId: string, id: string): Promise<boolean>;
  bulkGenerateCommercePromotionCodes(
    adminId: string,
    id: string,
    input: { count: number; prefix?: string; length?: number; maxUses?: number },
  ): Promise<{ generatedCount: number; sampleCodes: string[] }>;
  listCommercePromotionRedemptions(
    id: string | undefined,
    params: { page: number; pageSize: number },
  ): Promise<{
    items: AdminPromotionRedemptionListItem[];
    totalCount: number;
    stats?: {
      totalCompleted: number;
      totalDiscountGranted: number;
      totalCashbackGranted: number;
    };
  }>;

  // Teacher Platform Management
  listTeachers(params: {
    page: number;
    pageSize: number;
    search?: string;
    status?: string;
  }): Promise<AdminTeachersList>;
  getTeacherOverview(teacherId: string): Promise<AdminTeacherOverview>;
  approveTeacher(adminId: string, teacherId: string): Promise<void>;
  rejectTeacher(adminId: string, teacherId: string, reason?: string): Promise<void>;
}

export interface AdminPromotionListItem {
  id: string;
  name: string;
  description: string | null;
  benefitType: string;
  benefitValue: number;
  maxDiscountAmount: number | null;
  minOrderAmount: number | null;
  totalUsageLimit: number | null;
  perUserUsageLimit: number | null;
  active: boolean;
  startsAt: string | null;
  endsAt: string | null;
  codesCount: number;
  primaryCode: string | null;
  totalRedemptions: number;
  totalDiscountGranted: number;
  totalCashbackGranted: number;
  createdAt: string;
}

export interface AdminPromotionDetail {
  id: string;
  name: string;
  description: string | null;
  benefitType: string;
  benefitValue: number;
  maxDiscountAmount: number | null;
  minOrderAmount: number | null;
  maxEligibleAmount?: number | null;
  perUserCashbackLimit?: number | null;
  totalCashbackBudget?: number | null;
  triggerType?: string;
  priority?: number;
  totalUsageLimit: number | null;
  perUserUsageLimit: number | null;
  active: boolean;
  startsAt: string | null;
  endsAt: string | null;
  codes: {
    id: string;
    code: string;
    maxUses: number | null;
    active: boolean;
    createdAt: string;
  }[];
  productRestrictions: {
    id: string;
    productId: string | null;
    productType: string | null;
  }[];
  userRestrictions: {
    id: string;
    userId: string;
    userName?: string;
    userEmail?: string;
  }[];
  stats: {
    totalRedemptions: number;
    completedRedemptions: number;
    pendingRedemptions: number;
    totalDiscountGranted: number;
    totalCashbackGranted: number;
    remainingUsage: number | null;
  };
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface CreateAdminPromotionInput {
  name: string;
  description?: string | null;
  benefitType: string;
  benefitValue: number;
  maxDiscountAmount?: number | null;
  minOrderAmount?: number | null;
  maxEligibleAmount?: number | null;
  perUserCashbackLimit?: number | null;
  totalCashbackBudget?: number | null;
  triggerType?: "coupon" | "auto";
  priority?: number;
  totalUsageLimit?: number | null;
  perUserUsageLimit?: number | null;
  active?: boolean;
  startsAt?: string | null;
  endsAt?: string | null;
  code?: string;
  productRestrictions?: { productId?: string; productType?: string }[];
  userRestrictions?: string[];
  metadata?: Record<string, unknown>;
}

export interface UpdateAdminPromotionInput {
  name?: string;
  description?: string | null;
  benefitType?: string;
  benefitValue?: number;
  maxDiscountAmount?: number | null;
  minOrderAmount?: number | null;
  maxEligibleAmount?: number | null;
  perUserCashbackLimit?: number | null;
  totalCashbackBudget?: number | null;
  triggerType?: "coupon" | "auto";
  priority?: number;
  totalUsageLimit?: number | null;
  perUserUsageLimit?: number | null;
  active?: boolean;
  startsAt?: string | null;
  endsAt?: string | null;
  productRestrictions?: { productId?: string; productType?: string }[];
  userRestrictions?: string[];
  metadata?: Record<string, unknown>;
}

export interface AdminPromotionRedemptionListItem {
  id: string;
  userId: string;
  userName?: string;
  userEmail?: string;
  orderId: string;
  orderNumber: string;
  code: string;
  benefitType: string;
  benefitValue: number;
  discountAmount: number;
  cashbackAmount: number;
  orderOriginalAmount: number;
  orderFinalAmount: number;
  status: string;
  redeemedAt: string;
  completedAt: string | null;
}

export interface AdminTeacherRecord {
  id: string;
  name: string;
  email: string;
  role: string;
  teacherStatus: "pending" | "approved" | "rejected";
  emailVerified: boolean;
  createdAt: string;
  lastActiveAt?: string;
  classroomsCount: number;
  examsCount: number;
  studentsCount: number;
  university?: string | null;
  faculty?: string | null;
  department?: string | null;
  phoneNumber?: string | null;
}

export interface AdminTeacherStats {
  totalTeachers: number;
  totalClassrooms: number;
  totalExams: number;
  totalStudents: number;
}

export interface AdminTeachersList {
  teachers: AdminTeacherRecord[];
  totalCount: number;
  stats: AdminTeacherStats;
}

export interface AdminTeacherClassroom {
  id: string;
  title: string;
  description: string | null;
  inviteCode: string;
  status: string;
  createdAt: string;
  courseId: string | null;
  courseTitle: string | null;
  membersCount: number;
  examsCount: number;
}

export interface AdminTeacherExam {
  id: string;
  classroomId: string;
  classroomTitle: string;
  title: string;
  status: string;
  durationMinutes: number | null;
  startsAt: string;
  endsAt: string;
  questionsCount: number;
  attemptsCount: number;
  averageScore: number | null;
}

export interface AdminTeacherActivity {
  attemptId: string;
  studentId: string;
  studentName: string;
  studentEmail: string;
  examId: string;
  examTitle: string;
  classroomTitle: string;
  status: string;
  score: number | null;
  maxScore: number | null;
  percentage: number | null;
  passed: boolean | null;
  startedAt: string;
  submittedAt: string | null;
}

export interface AdminTeacherOverview {
  teacher: AdminUserRecord;
  stats: {
    classroomsCount: number;
    examsCount: number;
    studentsCount: number;
    attemptsCount: number;
  };
  classrooms: AdminTeacherClassroom[];
  exams: AdminTeacherExam[];
  recentActivity: AdminTeacherActivity[];
}

export interface AdminRejectedContentRecord {
  id: string;
  organizationId: string;
  type: string;
  title: string;
  courseId: string;
  courseTitle?: string;
  documentId?: string;
  documentName?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  reviewReason?: string;
  model?: string;
  createdAt: string;
}

