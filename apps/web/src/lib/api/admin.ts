/**
 * Admin API Client.
 */

export type {
  AdminContentReportItem,
  ListAdminContentReportsResponse,
  ContentReportStatus,
  ContentReportCategory,
} from "@avana/contracts";
import {
  type CoursePricingBreakdown,
  type ContentGenerationPricingConfig,
  type UpdateContentGenerationPricingInput,
  type SubscriptionCreditBonusesConfig,
  buildPdfFilename,
} from "@avana/domain";
export type {
  ContentGenerationPricingConfig,
  UpdateContentGenerationPricingInput,
  SubscriptionCreditBonusesConfig,
};

export interface DashboardStats {
  totalUsers: number;
  newUsersToday: number;
  totalCourses: number;
  totalLessons: number;
  totalFlashcards: number;
  totalQuizzes: number;
  totalDocuments: number;
  generationSuccessRate: number;
  generationsToday: number;
}

export interface AdminUserRecord {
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
}

export interface AdminUsersList {
  users: AdminUserRecord[];
  totalCount: number;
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

export interface CourseCounts {
  modules: number;
  lessons: number;
  flashcards: number;
  quizzes: number;
  quizQuestions?: number;
}

export interface AdminCourseRecord {
  id: string;
  name: string;
  subject: string | null;
  description?: string | null;
  status?: string;
  isOfficial?: boolean;
  scope?: AdminCourseScope;
  organizationId?: string;
  createdAt: string;
  updatedAt?: string;
  creator?: AdminCourseActorInfo | null;
  owner?: AdminCourseActorInfo | null;
  teacher?: AdminCourseActorInfo | null;
  classroom?: AdminCourseClassroomInfo | null;
  hasContent?: boolean;
  needsReview?: boolean;
  counts: CourseCounts;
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

export interface AdminGenerationJobRecord {
  id: string;
  type: string;
  status: string;
  errorMessage: string | null;
  createdAt: string;
  completedAt: string | null;
  documentName?: string;
  userEmail?: string;
  userCost?: GenerationUserCost;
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
  startedAt?: string;
  durationMs?: number;
  retryCount?: number;
  errorType?: string;
  httpStatus?: number;
  payload?: unknown;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  user?: { id: string; email: string };
  organization?: { id: string; name: string };
  document?: { id: string; originalName: string; sizeBytes?: number; mimeType?: string };
  course?: { id: string; name?: string };
  sources?: AdminGenerationDetailSource[];
  fileFinancialSummary?: FileFinancialSummary;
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

export interface AdminRejectedContentsList {
  items: AdminRejectedContentRecord[];
  totalCount: number;
}

export interface DataIntegrityReport {
  lessonsWithoutModule: number;
  flashcardsWithoutLesson: number;
  quizzesWithoutLesson: number;
  documentsWithoutCourse: number;
  failedGenerations: number;
}

export interface ServiceHealthDetail {
  status: "healthy" | "degraded" | "warning" | "error" | "unhealthy" | "disabled" | "not_configured" | "unknown";
  latencyMs?: number | null;
  reason?: string | null;
  provider?: string;
  model?: string;
}

export interface AdminSystemHealth {
  database: "healthy" | "error" | "unhealthy";
  redis: "healthy" | "error" | "unhealthy" | "disabled" | "not_configured" | "unknown";
  ai: "healthy" | "warning" | "degraded" | "error" | "unhealthy" | "disabled" | "not_configured" | "unknown";
  lastCheck: string;
  services?: {
    database: ServiceHealthDetail;
    redis: ServiceHealthDetail;
    ai: ServiceHealthDetail;
  };
}

export interface AdminAuditRecord {
  id: string;
  adminEmail: string;
  action: string;
  entity: string;
  entityId: string;
  timestamp: string;
  metadata?: Record<string, unknown> | null;
}

export interface AdminAuditList {
  logs: AdminAuditRecord[];
  totalCount: number;
}

export type ApiRequestOptions = {
  headers?: Record<string, string>;
  params?: Record<string, string | number | boolean | undefined>;
  signal?: AbortSignal;
  body?: unknown;
};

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
  resourceType: "subscription" | "course" | "content_pack" | "wallet";
  resourceId?: string | null;
  durationDays?: number;
  amount?: number;
  reason?: string;
  idempotencyKey?: string;
}

export interface AdminUserDeviceRecord {
  id: string;
  deviceId: string;
  deviceType: "mobile" | "desktop";
  deviceName: string | null;
  userAgent: string | null;
  lastIp: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  registrationStatus: "active" | "revoked";
  revokedAt: string | null;
}

export interface AdminUserDevicesResponse {
  userId: string;
  email: string;
  name: string;
  subscriptionStatus: string;
  devices: AdminUserDeviceRecord[];
}

export interface AdminAuthAttemptRecord {
  id: string;
  userId: string | null;
  email: string;
  deviceType: "mobile" | "desktop";
  deviceId: string | null;
  userAgent: string | null;
  ip: string | null;
  result: string;
  details: string | null;
  createdAt: string;
}

export interface AdminUserAuthAttemptsResponse {
  userId: string;
  attempts: AdminAuthAttemptRecord[];
}

export interface AdminResetDevicesResponse {
  success: boolean;
  message: string;
  revokedDevicesCount: number;
}

export function createAdminApi(client: {
  get: <T>(path: string, options?: ApiRequestOptions) => Promise<T>;
  post: <T>(path: string, data?: unknown, options?: ApiRequestOptions) => Promise<T>;
  put: <T>(path: string, data?: unknown, options?: ApiRequestOptions) => Promise<T>;
  patch: <T>(path: string, data?: unknown, options?: ApiRequestOptions) => Promise<T>;
  delete: <T>(path: string, options?: ApiRequestOptions) => Promise<T>;
}) {
  return {
    async getDashboardStats(): Promise<DashboardStats> {
      return client.get<DashboardStats>("/v1/admin/dashboard");
    },

    async getSystemHealth(): Promise<AdminSystemHealth> {
      return client.get<AdminSystemHealth>("/v1/admin/system/health");
    },

    async listAuditLogs(
      paramsOrPage: number | {
        page?: number;
        pageSize?: number;
        search?: string;
        action?: string;
        entityType?: string;
        adminEmail?: string;
      } = 1,
      pageSize = 20,
      options?: { signal?: AbortSignal }
    ): Promise<AdminAuditList> {
      if (typeof paramsOrPage === "number") {
        return client.get<AdminAuditList>("/v1/admin/system/audit", {
          params: { page: paramsOrPage, pageSize },
          signal: options?.signal,
        });
      }
      return client.get<AdminAuditList>("/v1/admin/system/audit", {
        params: {
          page: paramsOrPage?.page ?? 1,
          pageSize: paramsOrPage?.pageSize ?? pageSize,
          search: paramsOrPage?.search || undefined,
          action: paramsOrPage?.action || undefined,
          entityType: paramsOrPage?.entityType || undefined,
          adminEmail: paramsOrPage?.adminEmail || undefined,
        },
        signal: options?.signal,
      });
    },
    
    async listUsers(page = 1, pageSize = 20, search?: string, role?: string, status?: string): Promise<AdminUsersList> {
      const searchParam = search ? `&search=${encodeURIComponent(search)}` : "";
      const roleParam = role ? `&role=${encodeURIComponent(role)}` : "";
      const statusParam = status ? `&status=${encodeURIComponent(status)}` : "";
      return client.get<AdminUsersList>(`/v1/admin/users?page=${page}&pageSize=${pageSize}${searchParam}${roleParam}${statusParam}`);
    },

    async listTeachers(page = 1, pageSize = 20, search?: string, status?: string): Promise<AdminTeachersList> {
      const searchParam = search ? `&search=${encodeURIComponent(search)}` : "";
      const statusParam = status ? `&status=${encodeURIComponent(status)}` : "";
      return client.get<AdminTeachersList>(`/v1/admin/teachers?page=${page}&pageSize=${pageSize}${searchParam}${statusParam}`);
    },

    async getTeacherOverview(teacherId: string): Promise<AdminTeacherOverview> {
      return client.get<AdminTeacherOverview>(`/v1/admin/teachers/${encodeURIComponent(teacherId)}`);
    },

    async approveTeacher(teacherId: string): Promise<{ success: boolean; teacherId: string; status: string }> {
      return client.post<{ success: boolean; teacherId: string; status: string }>(`/v1/admin/teachers/${encodeURIComponent(teacherId)}/approve`, {});
    },

    async rejectTeacher(teacherId: string, reason?: string): Promise<{ success: boolean; teacherId: string; status: string }> {
      return client.post<{ success: boolean; teacherId: string; status: string }>(`/v1/admin/teachers/${encodeURIComponent(teacherId)}/reject`, { reason });
    },

    async listCourses(
      page = 1,
      pageSize = 20,
      search?: string,
      scope?: AdminCourseScope | "all"
    ): Promise<AdminCoursesList> {
      const searchParam = search ? `&search=${encodeURIComponent(search)}` : "";
      const scopeParam = scope && scope !== "all" ? `&scope=${encodeURIComponent(scope)}` : "";
      return client.get<AdminCoursesList>(`/v1/admin/courses?page=${page}&pageSize=${pageSize}${searchParam}${scopeParam}`);
    },

    async getCourse(courseId: string): Promise<{ course: AdminCourseRecord }> {
      return client.get<{ course: AdminCourseRecord }>(`/v1/admin/courses/${encodeURIComponent(courseId)}`);
    },

    async getLessonDetails(
      lessonId: string,
      options?: { submissionId?: string; courseId?: string },
    ): Promise<AdminLessonDetail> {
      const queryParams = new URLSearchParams();
      if (options?.submissionId) queryParams.set("submissionId", options.submissionId);
      if (options?.courseId) queryParams.set("courseId", options.courseId);
      const qs = queryParams.toString() ? `?${queryParams.toString()}` : "";
      return client.get<AdminLessonDetail>(`/v1/admin/content/lessons/${encodeURIComponent(lessonId)}${qs}`);
    },

    async updateLesson(
      lessonId: string,
      updates: { reference?: string | null; title?: string; contentMarkdown?: string },
    ): Promise<AdminLessonDetail> {
      return client.patch<AdminLessonDetail>(
        `/v1/admin/content/lessons/${encodeURIComponent(lessonId)}`,
        updates,
      );
    },

    async downloadLessonPdf(
      lessonId: string,
      options?: { submissionId?: string; courseId?: string; fallbackName?: string },
    ): Promise<void> {
      const queryParams = new URLSearchParams();
      if (options?.submissionId) queryParams.set("submissionId", options.submissionId);
      if (options?.courseId) queryParams.set("courseId", options.courseId);
      const qs = queryParams.toString() ? `?${queryParams.toString()}` : "";
      const url = `${getApiBaseUrl()}/v1/admin/content/lessons/${encodeURIComponent(lessonId)}/pdf${qs}`;

      const requestId = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

      const res = await fetch(url, {
        method: "GET",
        credentials: "include",
        headers: {
          "x-request-id": requestId,
        },
      });

      if (!res.ok) {
        let errorMessage = "خطا در دریافت فایل PDF درسنامه";
        try {
          const contentType = res.headers.get("content-type") || "";
          if (contentType.includes("application/json")) {
            const errorData = await res.json();
            if (errorData?.message) {
              errorMessage = errorData.message;
            } else if (errorData?.error?.message) {
              errorMessage = errorData.error.message;
            }
          } else if (res.status === 404) {
            errorMessage = "درس مورد نظر جهت تولید PDF یافت نشد.";
          } else if (res.status === 400) {
            errorMessage = "محتوای درسنامه خالی است و امکان تولید PDF وجود ندارد.";
          } else if (res.status === 403) {
            errorMessage = "شما دسترسی لازم برای دانلود PDF این محتوا را ندارید.";
          }
        } catch {
          // fallback
        }
        throw new Error(errorMessage);
      }

      let filename = options?.fallbackName || buildPdfFilename("lesson", null, lessonId);
      const disposition = res.headers.get("content-disposition");
      if (disposition) {
        const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
        if (utf8Match?.[1]) {
          try {
            filename = decodeURIComponent(utf8Match[1].trim());
          } catch {
            // fallback
          }
        } else {
          const asciiMatch = disposition.match(/filename="?([^";]+)"?/i);
          if (asciiMatch?.[1]) {
            filename = asciiMatch[1].trim();
          }
        }
      }

      const blob = await res.blob();
      const objectUrl = window.URL.createObjectURL(blob);
      const a = window.document.createElement("a");
      a.href = objectUrl;
      a.download = filename;
      window.document.body.appendChild(a);
      a.click();
      window.document.body.removeChild(a);
      window.URL.revokeObjectURL(objectUrl);
    },

    async downloadChapterPdf(
      moduleId: string,
      options?: { submissionId?: string; courseId?: string; fallbackName?: string },
    ): Promise<void> {
      const queryParams = new URLSearchParams();
      if (options?.submissionId) queryParams.set("submissionId", options.submissionId);
      if (options?.courseId) queryParams.set("courseId", options.courseId);
      const qs = queryParams.toString() ? `?${queryParams.toString()}` : "";
      const url = `${getApiBaseUrl()}/v1/admin/content/modules/${encodeURIComponent(moduleId)}/pdf${qs}`;

      const requestId = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

      const res = await fetch(url, {
        method: "GET",
        credentials: "include",
        headers: {
          "x-request-id": requestId,
        },
      });

      if (!res.ok) {
        let errorMessage = "خطا در دریافت فایل PDF فصل";
        try {
          const contentType = res.headers.get("content-type") || "";
          if (contentType.includes("application/json")) {
            const errorData = await res.json();
            if (errorData?.message) {
              errorMessage = errorData.message;
            } else if (errorData?.error?.message) {
              errorMessage = errorData.error.message;
            }
          } else if (res.status === 404) {
            errorMessage = "فصل مورد نظر جهت تولید PDF یافت نشد.";
          } else if (res.status === 400) {
            errorMessage = "این فصل فاقد درسنامه با محتوای قابل‌نمایش است.";
          } else if (res.status === 403) {
            errorMessage = "شما دسترسی لازم برای دانلود PDF این محتوا را ندارید.";
          }
        } catch {
          // fallback
        }
        throw new Error(errorMessage);
      }

      let filename = options?.fallbackName || buildPdfFilename("chapter", null, moduleId);
      const disposition = res.headers.get("content-disposition");
      if (disposition) {
        const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
        if (utf8Match?.[1]) {
          try {
            filename = decodeURIComponent(utf8Match[1].trim());
          } catch {
            // fallback
          }
        } else {
          const asciiMatch = disposition.match(/filename="?([^";]+)"?/i);
          if (asciiMatch?.[1]) {
            filename = asciiMatch[1].trim();
          }
        }
      }

      const blob = await res.blob();
      const objectUrl = window.URL.createObjectURL(blob);
      const a = window.document.createElement("a");
      a.href = objectUrl;
      a.download = filename;
      window.document.body.appendChild(a);
      a.click();
      window.document.body.removeChild(a);
      window.URL.revokeObjectURL(objectUrl);
    },

    async downloadReviewSummaryPdf(
      summaryId: string,
      options?: { courseId?: string; documentId?: string; fallbackName?: string },
    ): Promise<void> {
      const queryParams = new URLSearchParams();
      if (options?.courseId) queryParams.set("courseId", options.courseId);
      if (options?.documentId) queryParams.set("documentId", options.documentId);
      const qs = queryParams.toString() ? `?${queryParams.toString()}` : "";
      const url = `${getApiBaseUrl()}/v1/admin/content/review-summaries/${encodeURIComponent(summaryId)}/pdf${qs}`;

      const requestId = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

      const res = await fetch(url, {
        method: "GET",
        credentials: "include",
        headers: {
          "x-request-id": requestId,
        },
      });

      if (!res.ok) {
        let errorMessage = "خطا در دریافت فایل PDF خلاصه مرور";
        try {
          const contentType = res.headers.get("content-type") || "";
          if (contentType.includes("application/json")) {
            const errorData = await res.json();
            if (errorData?.message) {
              errorMessage = errorData.message;
            } else if (errorData?.error?.message) {
              errorMessage = errorData.error.message;
            }
          } else if (res.status === 404) {
            errorMessage = "خلاصه مرور مورد نظر جهت تولید PDF یافت نشد.";
          } else if (res.status === 400) {
            errorMessage = "محتوای خلاصه مرور خالی یا ناقص است.";
          } else if (res.status === 403) {
            errorMessage = "شما دسترسی لازم برای دانلود PDF این محتوا را ندارید.";
          }
        } catch {
          // fallback
        }
        throw new Error(errorMessage);
      }

      let filename = options?.fallbackName || buildPdfFilename("review_summary", null, summaryId);
      const disposition = res.headers.get("content-disposition");
      if (disposition) {
        const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
        if (utf8Match?.[1]) {
          try {
            filename = decodeURIComponent(utf8Match[1].trim());
          } catch {
            // fallback
          }
        } else {
          const asciiMatch = disposition.match(/filename="?([^";]+)"?/i);
          if (asciiMatch?.[1]) {
            filename = asciiMatch[1].trim();
          }
        }
      }

      const blob = await res.blob();
      const objectUrl = window.URL.createObjectURL(blob);
      const a = window.document.createElement("a");
      a.href = objectUrl;
      a.download = filename;
      window.document.body.appendChild(a);
      a.click();
      window.document.body.removeChild(a);
      window.URL.revokeObjectURL(objectUrl);
    },

    async listCourseSubmissions(params?: {
      page?: number;
      pageSize?: number;
      status?: string;
      search?: string;
      courseId?: string;
    }): Promise<{ items: AdminCourseSubmissionItem[]; totalCount: number }> {
      const queryParams = new URLSearchParams();
      if (params?.page) queryParams.set("page", params.page.toString());
      if (params?.pageSize) queryParams.set("pageSize", params.pageSize.toString());
      if (params?.status) queryParams.set("status", params.status);
      if (params?.search) queryParams.set("search", params.search);
      if (params?.courseId) queryParams.set("courseId", params.courseId);
      const qs = queryParams.toString() ? `?${queryParams.toString()}` : "";
      return client.get<{ items: AdminCourseSubmissionItem[]; totalCount: number }>(`/v1/admin/course-submissions${qs}`);
    },

    async approveCourseSubmission(
      id: string,
      data: ApproveCourseSubmissionPayload,
    ): Promise<{ success: boolean; publication: AdminCourseSubmissionItem }> {
      return client.post<{ success: boolean; publication: AdminCourseSubmissionItem }>(
        `/v1/admin/course-submissions/${encodeURIComponent(id)}/approve`,
        data,
      );
    },

    async rejectCourseSubmission(
      id: string,
      reason: string,
    ): Promise<{ success: boolean; publication: AdminCourseSubmissionItem }> {
      return client.post<{ success: boolean; publication: AdminCourseSubmissionItem }>(
        `/v1/admin/course-submissions/${encodeURIComponent(id)}/reject`,
        { reason },
      );
    },

    async requestCourseSubmissionChanges(
      id: string,
      notes: string,
    ): Promise<{ success: boolean; publication: AdminCourseSubmissionItem; reviewNotes: string }> {
      return client.post<{ success: boolean; publication: AdminCourseSubmissionItem; reviewNotes: string }>(
        `/v1/admin/course-submissions/${encodeURIComponent(id)}/request-changes`,
        { notes },
      );
    },

    async listGenerationJobs(page = 1, pageSize = 20, status?: string, search?: string): Promise<{ jobs: AdminGenerationJobRecord[]; totalCount: number }> {
      const statusParam = status ? `&status=${encodeURIComponent(status)}` : "";
      const searchParam = search ? `&search=${encodeURIComponent(search)}` : "";
      return client.get<{ jobs: AdminGenerationJobRecord[]; totalCount: number }>(`/v1/admin/generation?page=${page}&pageSize=${pageSize}${statusParam}${searchParam}`);
    },

    async listRejectedContents(params: {
      page?: number;
      pageSize?: number;
      type?: string;
      courseId?: string;
      search?: string;
    } = {}): Promise<AdminRejectedContentsList> {
      const page = params.page || 1;
      const pageSize = params.pageSize || 20;
      let queryStr = `page=${page}&pageSize=${pageSize}`;
      if (params.type && params.type !== "all") queryStr += `&type=${encodeURIComponent(params.type)}`;
      if (params.courseId) queryStr += `&courseId=${encodeURIComponent(params.courseId)}`;
      if (params.search) queryStr += `&search=${encodeURIComponent(params.search)}`;
      return client.get<AdminRejectedContentsList>(`/v1/admin/generation/rejected-contents?${queryStr}`);
    },

    async getDataIntegrityReport(): Promise<DataIntegrityReport> {
      return client.get<DataIntegrityReport>("/v1/admin/system/integrity");
    },

    async listContentReports(params: {
      page?: number;
      pageSize?: number;
      status?: string;
      category?: string;
      courseId?: string;
      lessonId?: string;
    } = {}) {
      const queryParts: string[] = [];
      if (params.page) queryParts.push(`page=${params.page}`);
      if (params.pageSize) queryParts.push(`pageSize=${params.pageSize}`);
      if (params.status) queryParts.push(`status=${encodeURIComponent(params.status)}`);
      if (params.category) queryParts.push(`category=${encodeURIComponent(params.category)}`);
      if (params.courseId) queryParts.push(`courseId=${encodeURIComponent(params.courseId)}`);
      if (params.lessonId) queryParts.push(`lessonId=${encodeURIComponent(params.lessonId)}`);
      const qs = queryParts.length > 0 ? `?${queryParts.join("&")}` : "";
      return client.get<import("@avana/contracts").ListAdminContentReportsResponse>(
        `/v1/admin/content-reports${qs}`,
      );
    },

    async getContentReport(id: string) {
      return client.get<import("@avana/contracts").AdminContentReportItem>(
        `/v1/admin/content-reports/${encodeURIComponent(id)}`,
      );
    },

    async updateContentReportStatus(
      id: string,
      status: import("@avana/contracts").ContentReportStatus,
    ) {
      return client.patch<import("@avana/contracts").AdminContentReportItem>(
        `/v1/admin/content-reports/${encodeURIComponent(id)}`,
        { status },
      );
    },
    
    // Phase 4 Mutations
    async updateUserRole(userId: string, role: string): Promise<{ success: boolean }> {
      return client.patch<{ success: boolean }>(`/v1/admin/users/${userId}/role`, { role });
    },
    async deleteUser(userId: string): Promise<{ success: boolean; message?: string }> {
      return client.delete<{ success: boolean; message?: string }>(`/v1/admin/users/${userId}`);
    },
    async getUserDevices(userId: string): Promise<AdminUserDevicesResponse> {
      return client.get<AdminUserDevicesResponse>(`/v1/admin/users/${userId}/devices`);
    },
    async getUserAuthAttempts(userId: string): Promise<AdminUserAuthAttemptsResponse> {
      return client.get<AdminUserAuthAttemptsResponse>(`/v1/admin/users/${userId}/auth-attempts`);
    },
    async resetUserDevices(userId: string): Promise<AdminResetDevicesResponse> {
      return client.post<AdminResetDevicesResponse>(`/v1/admin/users/${userId}/reset-devices`, {});
    },
    async updateCourseMetadata(
      courseId: string,
      payload: {
        name?: string;
        slug?: string;
        subject?: string;
        target_academic_fields?: string[];
        targetAcademicFields?: string[];
      },
    ): Promise<{ success: boolean }> {
      return client.patch<{ success: boolean }>(`/v1/admin/courses/${courseId}`, payload);
    },
    async retryDocument(documentId: string): Promise<{ success: boolean }> {
      return client.post<{ success: boolean }>(`/v1/admin/documents/${documentId}/retry`);
    },
    async retryGenerationJob(jobId: string): Promise<{ success: boolean }> {
      return client.post<{ success: boolean }>(`/v1/admin/generation/${jobId}/retry`);
    },
    async deleteDocument(documentId: string): Promise<void> {
      return client.delete(`/v1/admin/documents/${documentId}`);
    },
    getDownloadUrl(documentId: string): string {
      return `${getApiBaseUrl()}/v1/admin/documents/${documentId}/download`;
    },
    async downloadDocument(documentId: string, fallbackName?: string): Promise<void> {
      const url = `${getApiBaseUrl()}/v1/admin/documents/${encodeURIComponent(documentId)}/download`;
      const requestId = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

      const res = await fetch(url, {
        method: "GET",
        credentials: "include",
        headers: {
          "x-request-id": requestId,
        },
      });

      if (!res.ok) {
        let errorMessage = "خطا در دانلود فایل";
        try {
          const contentType = res.headers.get("content-type") || "";
          if (contentType.includes("application/json")) {
            const errorData = await res.json();
            if (errorData?.message) {
              errorMessage = errorData.message;
            } else if (errorData?.error?.message) {
              errorMessage = errorData.error.message;
            }
          } else if (res.status === 404) {
            errorMessage = "فایل مورد نظر در سرور ذخیره‌سازی یافت نشد.";
          } else if (res.status === 403) {
            errorMessage = "شما دسترسی لازم برای دانلود این فایل را ندارید.";
          }
        } catch {
          if (res.status === 404) {
            errorMessage = "فایل مورد نظر در سرور ذخیره‌سازی یافت نشد.";
          } else if (res.status === 403) {
            errorMessage = "شما دسترسی لازم برای دانلود این فایل را ندارید.";
          }
        }
        throw new Error(errorMessage);
      }

      // Parse filename from Content-Disposition if present
      let filename = fallbackName || `document-${documentId}`;
      const disposition = res.headers.get("content-disposition");
      if (disposition) {
        const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
        if (utf8Match?.[1]) {
          try {
            filename = decodeURIComponent(utf8Match[1].trim());
          } catch {
            // fallback
          }
        } else {
          const asciiMatch = disposition.match(/filename="?([^";]+)"?/i);
          if (asciiMatch?.[1]) {
            filename = asciiMatch[1].trim();
          }
        }
      }

      const blob = await res.blob();
      const objectUrl = window.URL.createObjectURL(blob);
      const a = window.document.createElement("a");
      a.href = objectUrl;
      a.download = filename;
      window.document.body.appendChild(a);
      a.click();
      window.document.body.removeChild(a);
      window.URL.revokeObjectURL(objectUrl);
    },
    async getPrompts(): Promise<{ prompts: AdminPromptRecord[] }> {
      return client.get<{ prompts: AdminPromptRecord[] }>("/v1/admin/prompts");
    },

    // -------------------------------------------------------------------------
    // Monetization & Commerce
    // -------------------------------------------------------------------------
    async getCommerceStats(): Promise<AdminCommerceStats> {
      return client.get<AdminCommerceStats>("/v1/admin/commerce/stats");
    },

    async listCommerceOrders(params: {
      page?: number;
      pageSize?: number;
      search?: string;
      status?: string;
      from?: string;
      to?: string;
    } = {}): Promise<AdminOrdersList> {
      const page = params.page || 1;
      const pageSize = params.pageSize || 20;
      let queryStr = `page=${page}&pageSize=${pageSize}`;
      if (params.search) queryStr += `&search=${encodeURIComponent(params.search)}`;
      if (params.status && params.status !== "all") queryStr += `&status=${encodeURIComponent(params.status)}`;
      if (params.from) queryStr += `&from=${encodeURIComponent(params.from)}`;
      if (params.to) queryStr += `&to=${encodeURIComponent(params.to)}`;
      return client.get<AdminOrdersList>(`/v1/admin/commerce/orders?${queryStr}`);
    },

    async listCommercePayments(params: {
      page?: number;
      pageSize?: number;
      search?: string;
      gateway?: string;
      status?: string;
      from?: string;
      to?: string;
      category?: string;
      productType?: string;
    } = {}): Promise<AdminPaymentsList> {
      const page = params.page || 1;
      const pageSize = params.pageSize || 20;
      let queryStr = `page=${page}&pageSize=${pageSize}`;
      if (params.search) queryStr += `&search=${encodeURIComponent(params.search)}`;
      if (params.gateway && params.gateway !== "all") queryStr += `&gateway=${encodeURIComponent(params.gateway)}`;
      if (params.status && params.status !== "all") queryStr += `&status=${encodeURIComponent(params.status)}`;
      if (params.from) queryStr += `&from=${encodeURIComponent(params.from)}`;
      if (params.to) queryStr += `&to=${encodeURIComponent(params.to)}`;
      if (params.category) queryStr += `&category=${encodeURIComponent(params.category)}`;
      if (params.productType && params.productType !== "all") queryStr += `&productType=${encodeURIComponent(params.productType)}`;
      return client.get<AdminPaymentsList>(`/v1/admin/commerce/payments?${queryStr}`);
    },

    async listCommerceSubscriptions(params: {
      page?: number;
      pageSize?: number;
      search?: string;
      status?: string;
    } = {}): Promise<AdminSubscriptionsList> {
      const page = params.page || 1;
      const pageSize = params.pageSize || 20;
      let queryStr = `page=${page}&pageSize=${pageSize}`;
      if (params.search) queryStr += `&search=${encodeURIComponent(params.search)}`;
      if (params.status && params.status !== "all") queryStr += `&status=${encodeURIComponent(params.status)}`;
      return client.get<AdminSubscriptionsList>(`/v1/admin/commerce/subscriptions?${queryStr}`);
    },

    async listCommerceEntitlements(params: {
      page?: number;
      pageSize?: number;
      search?: string;
      resourceType?: string;
      sourceType?: string;
      status?: string;
    } = {}): Promise<AdminEntitlementsList> {
      const page = params.page || 1;
      const pageSize = params.pageSize || 20;
      let queryStr = `page=${page}&pageSize=${pageSize}`;
      if (params.search) queryStr += `&search=${encodeURIComponent(params.search)}`;
      if (params.resourceType && params.resourceType !== "all") queryStr += `&resourceType=${encodeURIComponent(params.resourceType)}`;
      if (params.sourceType && params.sourceType !== "all") queryStr += `&sourceType=${encodeURIComponent(params.sourceType)}`;
      if (params.status && params.status !== "all") queryStr += `&status=${encodeURIComponent(params.status)}`;
      return client.get<AdminEntitlementsList>(`/v1/admin/commerce/entitlements?${queryStr}`);
    },

    async listCommerceProducts(): Promise<{ products: AdminProductRecord[] }> {
      return client.get<{ products: AdminProductRecord[] }>("/v1/admin/commerce/products");
    },

    async createSpecialExamProduct(payload: {
      code?: string;
      title: string;
      description?: string;
      questionCount: number;
      difficulty?: string;
      scope?: any;
      blueprint?: any[];
      active?: boolean;
      publicationStatus?: "draft" | "published" | "archived";
    }): Promise<{ success: boolean; product: AdminProductRecord }> {
      return client.post<{ success: boolean; product: AdminProductRecord }>(
        "/v1/admin/commerce/special-exams",
        payload,
      );
    },

    async validateSpecialExamPool(payload: {
      questionCount: number;
      difficulty?: string;
      scope?: any;
      blueprint?: any[];
    }): Promise<{
      success: boolean;
      isValid: boolean;
      totalRequired: number;
      totalAvailable: number;
      items: Array<{ name: string; required: number; available: number; isSufficient: boolean }>;
      errors: string[];
    }> {
      return client.post<{
        success: boolean;
        isValid: boolean;
        totalRequired: number;
        totalAvailable: number;
        items: Array<{ name: string; required: number; available: number; isSufficient: boolean }>;
        errors: string[];
      }>("/v1/admin/commerce/special-exams/validate-pool", payload);
    },

    async listSpecialExams(): Promise<{ products: any[] }> {
      return client.get<{ products: any[] }>("/v1/admin/commerce/special-exams");
    },

    async updateCommerceProduct(
      productId: string,
      payload: { active?: boolean; price?: number }
    ): Promise<{ success: boolean; product: AdminProductRecord }> {
      return client.patch<{ success: boolean; product: AdminProductRecord }>(
        `/v1/admin/commerce/products/${productId}`,
        payload
      );
    },

    async grantCommerceEntitlement(
      input: AdminGrantInput
    ): Promise<{ success: boolean; entitlement: any }> {
      return client.post<{ success: boolean; entitlement: any }>(
        "/v1/admin/commerce/grants",
        input
      );
    },

    async getUserWallet(
      userId: string
    ): Promise<{ balance: number; currency: string; formatted_balance: string }> {
      return client.get<{ balance: number; currency: string; formatted_balance: string }>(
        `/v1/admin/users/${userId}/wallet`
      );
    },

    async cancelCommerceSubscription(
      subscriptionId: string,
      reason?: string
    ): Promise<{ success: boolean; subscription: AdminSubscriptionRecord; message?: string }> {
      return client.post<{ success: boolean; subscription: AdminSubscriptionRecord; message?: string }>(
        `/v1/admin/commerce/subscriptions/${subscriptionId}/cancel`,
        { reason }
      );
    },

    async revokeCommerceEntitlement(
      entitlementId: string,
      reason?: string
    ): Promise<{ success: boolean; entitlement: AdminEntitlementRecord; message?: string }> {
      return client.post<{ success: boolean; entitlement: AdminEntitlementRecord; message?: string }>(
        `/v1/admin/commerce/entitlements/${entitlementId}/revoke`,
        { reason }
      );
    },

    async approveCommercePayment(
      paymentId: string,
    ): Promise<{ success: boolean; payment: AdminPaymentRecord; message?: string }> {
      return client.post<{ success: boolean; payment: AdminPaymentRecord; message?: string }>(
        `/v1/admin/commerce/payments/${paymentId}/approve`,
      );
    },

    async rejectCommercePayment(
      paymentId: string,
      reason: string,
    ): Promise<{ success: boolean; payment: AdminPaymentRecord; message?: string }> {
      return client.post<{ success: boolean; payment: AdminPaymentRecord; message?: string }>(
        `/v1/admin/commerce/payments/${paymentId}/reject`,
        { reason },
      );
    },

    async getUserCommerceProfile(userId: string): Promise<AdminUserCommerceProfile> {
      return client.get<AdminUserCommerceProfile>(`/v1/admin/users/${userId}/commerce`);
    },

    async getContentGenerationPricing(): Promise<ContentGenerationPricingConfig> {
      return client.get<ContentGenerationPricingConfig>("/v1/admin/commerce/content-pricing");
    },

    async updateContentGenerationPricing(
      payload: UpdateContentGenerationPricingInput
    ): Promise<{ success: boolean; pricing: ContentGenerationPricingConfig }> {
      return client.put<{ success: boolean; pricing: ContentGenerationPricingConfig }>(
        "/v1/admin/commerce/content-pricing",
        payload
      );
    },

    async getSubscriptionCreditBonuses(): Promise<SubscriptionCreditBonusesConfig> {
      return client.get<SubscriptionCreditBonusesConfig>("/v1/admin/commerce/subscription-bonuses");
    },

    async updateSubscriptionCreditBonuses(
      payload: Partial<SubscriptionCreditBonusesConfig>
    ): Promise<{ success: boolean; bonuses: SubscriptionCreditBonusesConfig }> {
      return client.put<{ success: boolean; bonuses: SubscriptionCreditBonusesConfig }>(
        "/v1/admin/commerce/subscription-bonuses",
        payload
      );
    },

    // -------------------------------------------------------------------------
    // Commerce Promotions / Discounts
    // -------------------------------------------------------------------------
    async listCommercePromotions(params?: {
      page?: number;
      pageSize?: number;
      search?: string;
      active?: boolean;
      benefitType?: string;
    }): Promise<{ items: AdminPromotionListItem[]; promotions: AdminPromotionListItem[]; totalCount: number }> {
      const searchParams = new URLSearchParams();
      if (params?.page) searchParams.set("page", String(params.page));
      if (params?.pageSize) searchParams.set("pageSize", String(params.pageSize));
      if (params?.search) searchParams.set("search", params.search);
      if (params?.active !== undefined) searchParams.set("active", String(params.active));
      if (params?.benefitType) searchParams.set("benefitType", params.benefitType);
      const res = await client.get<{ items: AdminPromotionListItem[]; totalCount: number }>(
        `/v1/admin/commerce/promotions?${searchParams.toString()}`,
      );
      return {
        items: res.items || [],
        promotions: res.items || [],
        totalCount: res.totalCount || (res.items || []).length,
      };
    },

    async getCommercePromotion(id: string): Promise<AdminPromotionDetail> {
      const res = await client.get<any>(
        `/v1/admin/commerce/promotions/${encodeURIComponent(id)}`,
      );
      return normalizeAdminPromotionDetail(res);
    },

    async createCommercePromotion(
      input: CreateAdminPromotionInput,
    ): Promise<AdminPromotionDetail> {
      const res = await client.post<any>(
        "/v1/admin/commerce/promotions",
        input,
      );
      return normalizeAdminPromotionDetail(res);
    },

    async updateCommercePromotion(
      id: string,
      input: UpdateAdminPromotionInput,
    ): Promise<AdminPromotionDetail> {
      const res = await client.patch<any>(
        `/v1/admin/commerce/promotions/${encodeURIComponent(id)}`,
        input,
      );
      return normalizeAdminPromotionDetail(res);
    },

    async toggleCommercePromotionActive(
      id: string,
      active: boolean,
    ): Promise<AdminPromotionDetail> {
      const res = await client.patch<any>(
        `/v1/admin/commerce/promotions/${encodeURIComponent(id)}/toggle-active`,
        { active },
      );
      return normalizeAdminPromotionDetail(res);
    },

    async deleteCommercePromotion(id: string): Promise<{ success: boolean }> {
      return client.delete<{ success: boolean }>(
        `/v1/admin/commerce/promotions/${encodeURIComponent(id)}`,
      );
    },

    async bulkGenerateCommercePromotionCodes(
      id: string,
      params: { count: number; prefix?: string; length?: number; codeLength?: number; maxUses?: number | null },
    ): Promise<{ codes: string[]; count: number }> {
      return client.post<{ codes: string[]; count: number }>(
        `/v1/admin/commerce/promotions/${encodeURIComponent(id)}/generate-codes`,
        {
          count: params.count,
          prefix: params.prefix,
          length: params.length || params.codeLength,
          maxUses: params.maxUses ?? undefined,
        },
      );
    },

    async listCommercePromotionRedemptions(
      idOrParams?: string | { promotionId?: string; id?: string; page?: number; pageSize?: number; limit?: number },
      params?: { page?: number; pageSize?: number; limit?: number },
    ): Promise<{
      items: AdminPromotionRedemptionListItem[];
      redemptions: AdminPromotionRedemptionListItem[];
      totalCount: number;
      stats?: {
        totalCompleted: number;
        totalDiscountGranted: number;
        totalCashbackGranted: number;
      };
    }> {
      let promoId: string | undefined;
      let p = params;
      if (typeof idOrParams === "string") {
        promoId = idOrParams;
      } else if (typeof idOrParams === "object" && idOrParams !== null) {
        promoId = idOrParams.promotionId || idOrParams.id;
        p = idOrParams;
      }
      const searchParams = new URLSearchParams();
      if (p?.page) searchParams.set("page", String(p.page));
      if (p?.pageSize || p?.limit) searchParams.set("pageSize", String(p?.pageSize || p?.limit));

      const url = promoId
        ? `/v1/admin/commerce/promotions/${encodeURIComponent(promoId)}/redemptions?${searchParams.toString()}`
        : `/v1/admin/commerce/promotions/redemptions?${searchParams.toString()}`;

      const res = await client.get<{
        items: AdminPromotionRedemptionListItem[];
        totalCount: number;
        stats?: {
          totalCompleted: number;
          totalDiscountGranted: number;
          totalCashbackGranted: number;
        };
      }>(url);
      return {
        items: res.items || [],
        redemptions: res.items || [],
        totalCount: res.totalCount || (res.items || []).length,
        stats: res.stats,
      };
    },

    // -------------------------------------------------------------------------
    // Official Content Studio
    // -------------------------------------------------------------------------
    // -------------------------------------------------------------------------
    // Official Content Studio
    // -------------------------------------------------------------------------
    officialContentStudio: {
      async listOfficialCourses(): Promise<{ courses: OfficialCourse[] }> {
        return client.get<{ courses: OfficialCourse[] }>("/v1/admin/content-studio/courses");
      },

      async createOfficialCourse(data: {
        name: string;
        subject?: string;
        targetAcademicFields?: string[];
        target_academic_fields?: string[];
        description?: string;
        examDate?: string;
      }): Promise<{ success: boolean; course: OfficialCourse }> {
        return client.post<{ success: boolean; course: OfficialCourse }>(
          "/v1/admin/content-studio/courses",
          data,
        );
      },

      async triggerOfficialGeneration(
        courseId: string,
        data: {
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
        },
      ): Promise<{ generationRunId: string; status: string }> {
        return client.post<{ generationRunId: string; status: string }>(
          `/v1/admin/content-studio/courses/${courseId}/generate`,
          data,
        );
      },

      async getOfficialReviewWorkspace(
        courseId: string,
      ): Promise<OfficialReviewWorkspace> {
        return client.get<OfficialReviewWorkspace>(
          `/v1/admin/content-studio/courses/${courseId}/review`,
        );
      },

      async approveOfficialCourse(courseId: string): Promise<{
        approved: boolean;
        materialized: {
          modules: number;
          lessons: number;
          flashcards: number;
          quizzes: number;
          questions: number;
        };
      }> {
        return client.post(
          `/v1/admin/content-studio/courses/${courseId}/approve`,
        );
      },

      async setOfficialCoursePricing(
        courseId: string,
        data: { price: number; title?: string; description?: string },
      ): Promise<{ success: boolean; product: OfficialCourseProduct }> {
        return client.post(
          `/v1/admin/content-studio/courses/${courseId}/pricing`,
          data,
        );
      },

      async getOfficialCoursePricingSuggestion(
        courseId: string,
      ): Promise<CoursePricingSuggestionResponse> {
        return client.get<CoursePricingSuggestionResponse>(
          `/v1/admin/content-studio/courses/${courseId}/pricing-suggestion`,
        );
      },

      async setLessonPricing(
        lessonId: string,
        data: { price: number; title?: string; description?: string; active?: boolean },
      ): Promise<{ success: boolean; product: unknown }> {
        return client.post(
          `/v1/admin/content-studio/lessons/${lessonId}/pricing`,
          data,
        );
      },

      async validateOfficialCourseConsistency(
        courseId: string,
      ): Promise<ConsistencyValidationReport> {
        return client.get<ConsistencyValidationReport>(
          `/v1/admin/content-studio/courses/${courseId}/validate`,
        );
      },

      async publishOfficialCourse(
        courseId: string,
      ): Promise<{ success: boolean; courseStatus: string; productActive: boolean }> {
        return client.post(
          `/v1/admin/content-studio/courses/${courseId}/publish`,
        );
      },

      async archiveOfficialCourse(
        courseId: string,
      ): Promise<{ success: boolean; courseStatus: string }> {
        return client.post(
          `/v1/admin/content-studio/courses/${courseId}/archive`,
        );
      },

      async unpublishOfficialCourse(
        courseId: string,
      ): Promise<{ success: boolean; course: unknown }> {
        return client.post(
          `/v1/admin/content-studio/courses/${courseId}/unpublish`,
        );
      },

      async unarchiveOfficialCourse(
        courseId: string,
      ): Promise<{ success: boolean; course: unknown }> {
        return client.post(
          `/v1/admin/content-studio/courses/${courseId}/unarchive`,
        );
      },

      async deleteOfficialCourse(
        courseId: string,
        options: DeleteOfficialCourseOptions,
      ): Promise<DeleteOfficialCourseResult> {
        return client.delete<DeleteOfficialCourseResult>(
          `/v1/admin/content-studio/courses/${courseId}`,
          { body: options },
        );
      },

      async purgeGeneratedContent(
        courseId: string,
        documentId: string,
      ): Promise<PurgeGeneratedContentResult> {
        return client.delete<PurgeGeneratedContentResult>(
          `/v1/admin/courses/${courseId}/documents/${documentId}/generated-content`,
        );
      },
    },

    async listOfficialCourses(): Promise<{ courses: OfficialCourse[] }> {
      return client.get<{ courses: OfficialCourse[] }>("/v1/admin/content-studio/courses");
    },

    async createOfficialCourse(data: {
      name: string;
      subject?: string;
      targetAcademicFields?: string[];
      target_academic_fields?: string[];
      description?: string;
      examDate?: string;
    }): Promise<{ success: boolean; course: OfficialCourse }> {
      return client.post<{ success: boolean; course: OfficialCourse }>(
        "/v1/admin/content-studio/courses",
        data,
      );
    },

    async triggerOfficialGeneration(
      courseId: string,
      data: {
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
      },
    ): Promise<{ generationRunId: string; status: string }> {
      return client.post<{ generationRunId: string; status: string }>(
        `/v1/admin/content-studio/courses/${courseId}/generate`,
        data,
      );
    },

    async getOfficialReviewWorkspace(
      courseId: string,
    ): Promise<OfficialReviewWorkspace> {
      return client.get<OfficialReviewWorkspace>(
        `/v1/admin/content-studio/courses/${courseId}/review`,
      );
    },

    async approveOfficialCourse(courseId: string): Promise<{
      approved: boolean;
      materialized: {
        modules: number;
        lessons: number;
        flashcards: number;
        quizzes: number;
        questions: number;
      };
    }> {
      return client.post(
        `/v1/admin/content-studio/courses/${courseId}/approve`,
      );
    },

    async setOfficialCoursePricing(
      courseId: string,
      data: { price: number; title?: string; description?: string },
    ): Promise<{ success: boolean; product: OfficialCourseProduct }> {
      return client.post(
        `/v1/admin/content-studio/courses/${courseId}/pricing`,
        data,
      );
    },

    async getOfficialCoursePricingSuggestion(
      courseId: string,
    ): Promise<CoursePricingSuggestionResponse> {
      return client.get<CoursePricingSuggestionResponse>(
        `/v1/admin/content-studio/courses/${courseId}/pricing-suggestion`,
      );
    },

    async setLessonPricing(
      lessonId: string,
      data: { price: number; title?: string; description?: string; active?: boolean },
    ): Promise<{ success: boolean; product: any }> {
      return client.post(
        `/v1/admin/content-studio/lessons/${lessonId}/pricing`,
        data,
      );
    },

    async validateOfficialCourseConsistency(
      courseId: string,
    ): Promise<ConsistencyValidationReport> {
      return client.get<ConsistencyValidationReport>(
        `/v1/admin/content-studio/courses/${courseId}/validate`,
      );
    },

    async publishOfficialCourse(
      courseId: string,
    ): Promise<{ success: boolean; courseStatus: string; productActive: boolean }> {
      return client.post(
        `/v1/admin/content-studio/courses/${courseId}/publish`,
      );
    },

    async archiveOfficialCourse(
      courseId: string,
    ): Promise<{ success: boolean; courseStatus: string }> {
      return client.post(
        `/v1/admin/content-studio/courses/${courseId}/archive`,
      );
    },

    async unpublishOfficialCourse(
      courseId: string,
    ): Promise<{ success: boolean; course: any }> {
      return client.post(
        `/v1/admin/content-studio/courses/${courseId}/unpublish`,
      );
    },

    async unarchiveOfficialCourse(
      courseId: string,
    ): Promise<{ success: boolean; course: any }> {
      return client.post(
        `/v1/admin/content-studio/courses/${courseId}/unarchive`,
      );
    },

    async deleteOfficialCourse(
      courseId: string,
      options: DeleteOfficialCourseOptions,
    ): Promise<DeleteOfficialCourseResult> {
      return client.delete<DeleteOfficialCourseResult>(
        `/v1/admin/content-studio/courses/${courseId}`,
        { body: options },
      );
    },

    async purgeGeneratedContent(
      courseId: string,
      documentId: string,
    ): Promise<PurgeGeneratedContentResult> {
      return client.delete<PurgeGeneratedContentResult>(
        `/v1/admin/courses/${courseId}/documents/${documentId}/generated-content`,
      );
    },

    async getCourseDrafts(courseId: string): Promise<{ session: CourseDraftSession; changes: CourseDraftChange[] }> {
      return client.get<{ session: CourseDraftSession; changes: CourseDraftChange[] }>(
        `/v1/admin/content-studio/courses/${courseId}/drafts`,
      );
    },

    async publishCourseDraft(courseId: string, sessionId?: string): Promise<{ release: CourseRelease; course: OfficialCourse }> {
      return client.post<{ release: CourseRelease; course: OfficialCourse }>(
        `/v1/admin/content-studio/courses/${courseId}/publish-draft`,
        sessionId ? { sessionId } : undefined,
      );
    },

    async discardCourseDraft(courseId: string, sessionId?: string): Promise<{ success: boolean; sessionId: string }> {
      return client.post<{ success: boolean; sessionId: string }>(
        `/v1/admin/content-studio/courses/${courseId}/drafts/discard`,
        sessionId ? { sessionId } : undefined,
      );
    },

    async validateCourseDraft(courseId: string, sessionId?: string): Promise<{ valid: boolean; errors: string[]; warnings: string[] }> {
      return client.get<{ valid: boolean; errors: string[]; warnings: string[] }>(
        `/v1/admin/content-studio/courses/${courseId}/drafts/validate${sessionId ? `?sessionId=${sessionId}` : ""}`,
      );
    },

    async getCoursePreview(courseId: string, sessionId?: string): Promise<any> {
      return client.get<any>(
        `/v1/admin/content-studio/courses/${courseId}/preview${sessionId ? `?sessionId=${sessionId}` : ""}`,
      );
    },

    async listCourseReleases(courseId: string): Promise<{ releases: CourseRelease[] }> {
      return client.get<{ releases: CourseRelease[] }>(
        `/v1/admin/content-studio/courses/${courseId}/releases`,
      );
    },

    async rollbackCourseRelease(courseId: string, targetVersion: number, reason?: string): Promise<{ release: CourseRelease; course: OfficialCourse }> {
      return client.post<{ release: CourseRelease; course: OfficialCourse }>(
        `/v1/admin/content-studio/courses/${courseId}/rollback`,
        { targetVersion, reason },
      );
    },

    async getCourseHierarchy(
      courseId: string,
    ): Promise<AdminCourseHierarchy> {
      return client.get<AdminCourseHierarchy>(
        `/v1/admin/content/courses/${courseId}/hierarchy`,
      );
    },

    async createSubCourseGroup(
      courseId: string,
      data: { title: string },
    ): Promise<{ success: boolean; group: AdminCourseHierarchyGroup }> {
      return client.post(`/v1/admin/content/courses/${courseId}/groups`, data);
    },

    async updateSubCourseGroup(
      courseId: string,
      groupId: string,
      data: { title?: string; sortOrder?: number },
    ): Promise<{ success: boolean; group: AdminCourseHierarchyGroup }> {
      return client.patch(`/v1/admin/content/courses/${courseId}/groups/${groupId}`, data);
    },

    async deleteSubCourseGroup(
      courseId: string,
      groupId: string,
    ): Promise<{ success: boolean }> {
      return client.delete(`/v1/admin/content/courses/${courseId}/groups/${groupId}`);
    },

    async reorderSubCourseGroups(
      courseId: string,
      groupIds: string[],
    ): Promise<{ success: boolean }> {
      if (client.put) {
        return client.put(`/v1/admin/content/courses/${courseId}/groups/reorder`, { groupIds });
      }
      return client.post(`/v1/admin/content/courses/${courseId}/groups/reorder`, { groupIds });
    },

    async reorderCourseModules(
      courseId: string,
      items: Array<{ id: string; sortOrder: number; subCourseGroupId?: string | null }>,
    ): Promise<{ success: boolean }> {
      if (client.put) {
        return client.put(`/v1/admin/content/courses/${courseId}/modules/reorder`, { items });
      }
      return client.post(`/v1/admin/content/courses/${courseId}/modules/reorder`, { items });
    },

    async listQuestionPatterns(options?: { status?: "active"; category?: string } | "active"): Promise<{ patterns: AdminQuestionPatternSummary[] }> {
      const status = typeof options === "string" ? options : options?.status;
      const category = typeof options === "object" ? options?.category : undefined;
      const params = new URLSearchParams();
      if (status) params.set("status", status);
      if (category) params.set("category", category);
      const qs = params.toString() ? `?${params.toString()}` : "";
      return client.get<{ patterns: AdminQuestionPatternSummary[] }>(`/v1/admin/question-patterns${qs}`);
    },

    async getQuestionPattern(id: string): Promise<{ pattern: AdminQuestionPatternDetail }> {
      return client.get<{ pattern: AdminQuestionPatternDetail }>(`/v1/admin/question-patterns/${encodeURIComponent(id)}`);
    },

    async createQuestionPattern(data: {
      title: string;
      description?: string | null;
      category?: "exam" | "analytical" | "supplementary";
      cognitiveLevel?: string;
      skills?: string[];
      systemInstructions: string;
      isActive?: boolean;
    }): Promise<{ success: boolean; pattern: AdminQuestionPatternDetail }> {
      return client.post<{ success: boolean; pattern: AdminQuestionPatternDetail }>("/v1/admin/question-patterns", data);
    },

    async updateQuestionPattern(
      id: string,
      data: {
        title?: string;
        description?: string | null;
        category?: "exam" | "analytical" | "supplementary";
        cognitiveLevel?: string;
        skills?: string[];
        systemInstructions?: string;
        isActive?: boolean;
      },
    ): Promise<{ success: boolean; pattern: AdminQuestionPatternDetail }> {
      return client.patch<{ success: boolean; pattern: AdminQuestionPatternDetail }>(`/v1/admin/question-patterns/${encodeURIComponent(id)}`, data);
    },

    async extractQuestionPattern(data: {
      samples: Array<string | { question: string; choices?: string[]; correctAnswer?: unknown; explanation?: string }>;
    }): Promise<{ success: boolean } & import("@avana/domain").QuestionPatternExtractionResult> {
      return client.post<{ success: boolean } & import("@avana/domain").QuestionPatternExtractionResult>(
        "/v1/admin/question-patterns/extract",
        data,
      );
    },

    async deleteQuestionPattern(id: string): Promise<{ success: boolean }> {
      return client.delete<{ success: boolean }>(`/v1/admin/question-patterns/${encodeURIComponent(id)}`);
    },

    async addQuestionPatternExample(
      patternId: string,
      data: {
        sourceQuizQuestionId?: string | null;
        question?: string;
        choices?: string[];
        correctAnswer?: unknown;
        explanation?: string | null;
        clinicalContext?: string | null;
        sortOrder?: number;
      },
    ): Promise<{ success: boolean; example: AdminQuestionPatternExample }> {
      return client.post<{ success: boolean; example: AdminQuestionPatternExample }>(`/v1/admin/question-patterns/${encodeURIComponent(patternId)}/examples`, data);
    },

    async deleteQuestionPatternExample(patternId: string, exampleId: string): Promise<{ success: boolean }> {
      return client.delete<{ success: boolean }>(`/v1/admin/question-patterns/${encodeURIComponent(patternId)}/examples/${encodeURIComponent(exampleId)}`);
    },
  };
}

export interface AdminQuestionPatternSummary {
  id: string;
  title: string;
  description: string | null;
  category?: "exam" | "analytical" | "supplementary";
  cognitiveLevel: string;
  skills: string[];
  systemInstructions: string;
  version: number;
  isActive: boolean;
  examplesCount: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface AdminQuestionPatternExample {
  id: string;
  patternId: string;
  sourceQuizQuestionId: string | null;
  question: string;
  choices: string[];
  correctAnswer: unknown;
  explanation: string | null;
  clinicalContext: string | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface AdminQuestionPatternDetail extends AdminQuestionPatternSummary {
  examples: AdminQuestionPatternExample[];
}

export interface DeleteOfficialCourseOptions {
  confirmationName: string;
  deleteSourceDocuments?: boolean;
}

export interface DeleteOfficialCourseResult {
  success: boolean;
  deletedCourseId: string;
  courseName: string;
  deletedDocumentsCount: number;
  deletedProduct: boolean;
}

export interface PurgeGeneratedContentResult {
  success: boolean;
  documentId: string;
  documentStatus: string;
  deletedSummary: {
    lessonsCount: number;
    quizzesCount: number;
    flashcardsCount: number;
    generatedContentsCount: number;
  };
}

export interface OfficialCourseProduct {
  id: string;
  code: string;
  price: number;
  currency: string;
  active: boolean;
}

export interface CoursePricingSuggestionResponse extends CoursePricingBreakdown {
  success: boolean;
  currentProduct: OfficialCourseProduct | null;
}

export interface CourseDraftSession {
  id: string;
  courseId: string;
  baseCourseVersion: number;
  source: string;
  status: string;
  title: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface CourseDraftChange {
  id: string;
  draftSessionId: string;
  courseId: string;
  entityType: string;
  entityId: string;
  action: string;
  parentId: string | null;
  sortOrder: number | null;
  payload: Record<string, any>;
  createdAt: string;
  updatedAt: string;
}

export interface CourseRelease {
  id: string;
  courseId: string;
  versionNumber: number;
  baseVersion: number;
  draftSessionId: string | null;
  changesSummary: Record<string, any>;
  manifest: any[];
  publishedBy: string;
  publishedAt: string;
}

export interface OfficialCourse {
  id: string;
  slug?: string | null;
  organizationId?: string;
  name: string;
  description: string | null;
  subject: string | null;
  targetAcademicFields?: string[];
  status: "draft" | "generating" | "review" | "approved" | "published" | "archived";
  isOfficial: boolean;
  version?: number;
  moduleCount: number;
  lessonCount: number;
  flashcardCount: number;
  quizQuestionCount: number;
  hasPurchaseHistory?: boolean;
  product: OfficialCourseProduct | null;
  createdAt: string;
  updatedAt: string;
}

export interface OfficialReviewDraft {
  id: string;
  documentId: string;
  contentType: "lesson" | "flashcard" | "quiz" | "review_summary" | string;
  status: string;
  itemCount: number;
  hasMappingErrors: boolean;
  unresolvedItems: number;
  payload?: unknown;
  createdAt?: string;
}

export interface OfficialReviewWorkspace {
  course: OfficialCourse;
  draftContents: OfficialReviewDraft[];
  unresolvedLessonMappings: number;
  readyForApproval: boolean;
}

export interface ConsistencyValidationReport {
  valid: boolean;
  courseStatus: string;
  moduleCount: number;
  lessonCount: number;
  flashcardCount: number;
  quizCount: number;
  quizQuestionCount: number;
  unresolvedLessonMappings: number;
  productLinked: boolean;
  productPrice: number;
  productActive: boolean;
  errors: string[];
}

export interface AdminCourseHierarchyGroup {
  id: string;
  courseId: string;
  title: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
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

export interface AdminCourseHierarchyModule {
  id: string;
  title: string;
  sortOrder?: number;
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

export interface AdminPromptRecord {
  id: string;
  name: string;
  description: string;
  category: string;
  provider: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  variables: string[];
  sourceFile: string;
  sourceLocation: string;
  status: "active" | "inactive";
}

import { createApiClient, getApiBaseUrl, ensureCsrfToken, generateUUID } from "./client.js";
const rawClient = createApiClient({ baseUrl: getApiBaseUrl() });

export const api = {
  get: <T>(path: string, options?: ApiRequestOptions) => rawClient.get<T>(`/v1${path}`, options),
  post: <T>(path: string, data?: unknown, options?: ApiRequestOptions) => rawClient.post<T>(`/v1${path}`, data, options),
  patch: <T>(path: string, data?: unknown, options?: ApiRequestOptions) => rawClient.patch<T>(`/v1${path}`, data, options),
  delete: <T>(path: string, options?: ApiRequestOptions) => rawClient.delete<T>(`/v1${path}`, options),
};

// ---------------------------------------------------------------------------
// Content Export & Import API Contracts
// ---------------------------------------------------------------------------

export interface AdminExportScope {
  courses?: boolean;
  modules?: boolean;
  lessons?: boolean;
  documents?: boolean;
  generatedContent?: boolean;
  flashcards?: boolean;
  quizzes?: boolean;
  questions?: boolean;
  files?: boolean;
}

export interface AdminExportOptions {
  courseId?: string;
  moduleIds?: string[];
  lessonIds?: string[];
  scope?: AdminExportScope;
  signal?: AbortSignal;
}

export interface AdminImportCountBreakdown {
  new: number;
  existing: number;
  updated: number;
  conflict: number;
}

export interface AdminImportPreviewSummary {
  courses: AdminImportCountBreakdown;
  modules: AdminImportCountBreakdown;
  lessons: AdminImportCountBreakdown;
  documents: AdminImportCountBreakdown;
  generatedContents: AdminImportCountBreakdown;
  flashcards: AdminImportCountBreakdown;
  quizzes: AdminImportCountBreakdown;
  questions: AdminImportCountBreakdown;
  files: { new: number; existing: number };
  totalConflicts: number;
}

export interface AdminImportConflict {
  entityType: string;
  exportId: string;
  titleOrName: string;
  reason: string;
}

export interface AdminImportPlan {
  planId: string;
  packageChecksum: string;
  actorId: string;
  organizationId: string;
  formatVersion: number;
  source: string;
  exportedAt: string;
  summary: AdminImportPreviewSummary;
  conflicts: AdminImportConflict[];
  expiresAt: number;
}

export interface AdminImportExecutionResult {
  batchId: string;
  success: boolean;
  counts: {
    created: number;
    skipped: number;
    conflicts: number;
  };
  summary: AdminImportPreviewSummary;
  durationMs: number;
}

export function sanitizeDownloadedZipFilename(name: string): string {
  let cleaned = name.replace(/[/\\:*?"<>|\x00-\x1f\x7f]/g, "").trim();
  if (!cleaned || cleaned === "." || cleaned === "..") {
    return "";
  }
  if (!cleaned.toLowerCase().endsWith(".zip")) {
    cleaned += ".zip";
  }
  return cleaned;
}

export function extractContentDispositionFilename(
  disposition: string | null | undefined,
  fallbackName: string,
): string {
  if (!disposition) return fallbackName;

  // Priority 1: RFC 5987 / RFC 6266 filename*=UTF-8''...
  const utf8Match = disposition.match(/filename\*=(?:UTF-8|utf-8)''([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      const decoded = decodeURIComponent(utf8Match[1].trim());
      const clean = sanitizeDownloadedZipFilename(decoded);
      if (clean) return clean;
    } catch {
      // Decode error, fallback to standard filename
    }
  }

  // Priority 2: Standard filename="quoted" or filename=unquoted
  const match = disposition.match(/filename="([^"]+)"/i) || disposition.match(/filename=([^;]+)/i);
  if (match?.[1]) {
    const raw = match[1].trim();
    let decoded = raw;
    try {
      if (raw.includes("%")) {
        decoded = decodeURIComponent(raw);
      }
    } catch {
      decoded = raw;
    }
    const clean = sanitizeDownloadedZipFilename(decoded);
    if (clean) return clean;
  }

  return fallbackName;
}

function sanitizeUserFacingErrorMessage(msg: string): string {
  if (msg.includes("at ") && (msg.includes(".ts:") || msg.includes(".js:"))) {
    return "خطای داخلی در پردازش درخواست خروجی محتوا.";
  }
  return msg.trim();
}

export async function parseExportErrorMessage(res: Response, fallbackMessage: string): Promise<string> {
  try {
    const contentType = res.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      const json = await res.json();
      if (json && typeof json === "object") {
        const errorProp = (json as Record<string, unknown>).error;
        if (errorProp && typeof errorProp === "object" && typeof (errorProp as Record<string, unknown>).message === "string") {
          return sanitizeUserFacingErrorMessage((errorProp as Record<string, unknown>).message as string);
        }
        if (typeof (json as Record<string, unknown>).message === "string") {
          return sanitizeUserFacingErrorMessage((json as Record<string, unknown>).message as string);
        }
      }
    } else {
      const text = await res.text();
      if (text && text.trim()) {
        try {
          const parsed = JSON.parse(text);
          if (parsed && typeof parsed === "object") {
            const errorProp = (parsed as Record<string, unknown>).error;
            if (errorProp && typeof errorProp === "object" && typeof (errorProp as Record<string, unknown>).message === "string") {
              return sanitizeUserFacingErrorMessage((errorProp as Record<string, unknown>).message as string);
            }
            if (typeof (parsed as Record<string, unknown>).message === "string") {
              return sanitizeUserFacingErrorMessage((parsed as Record<string, unknown>).message as string);
            }
          }
        } catch {
          const trimmed = text.trim();
          if (trimmed.length < 200 && !trimmed.startsWith("<!DOCTYPE") && !trimmed.startsWith("<html")) {
            return sanitizeUserFacingErrorMessage(trimmed);
          }
        }
      }
    }
  } catch {
    // Stream read error or body consumed
  }

  if (res.status === 403) {
    return "شما دسترسی لازم برای دریافت بسته خروجی این دوره را ندارید.";
  }
  if (res.status === 404) {
    return "دوره یا محتوای مورد نظر جهت خروجی یافت نشد.";
  }
  if (res.status === 503) {
    return "سرویس خروجی محتوا در حال حاضر در دسترس نیست.";
  }
  if (res.statusText && res.statusText.trim()) {
    return res.statusText;
  }

  return fallbackMessage;
}

export async function downloadContentExport(options: AdminExportOptions): Promise<void> {
  const baseUrl = getApiBaseUrl();
  const activeCsrfToken = await ensureCsrfToken(baseUrl, options.signal);

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "x-request-id": generateUUID(),
  };
  if (activeCsrfToken) {
    headers["x-csrf-token"] = activeCsrfToken;
  }

  const { signal, ...payloadOptions } = options;

  let res: Response;
  try {
    res = await fetch(`${baseUrl}/v1/admin/content/export`, {
      method: "POST",
      headers,
      credentials: "include",
      body: JSON.stringify(payloadOptions),
      signal,
    });
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new Error("درخواست لغو شد یا مهلت زمانی آن به پایان رسید.");
    }
    throw new Error("خطا در برقراری ارتباط با سرور. لطفاً اتصال اینترنت خود را بررسی کنید.");
  }

  if (!res.ok) {
    const errorMsg = await parseExportErrorMessage(res, "خطا در دریافت فایل خروجی");
    throw new Error(errorMsg);
  }

  const defaultFilename = `avana-content-export-${Date.now()}.zip`;
  const filename = extractContentDispositionFilename(
    res.headers.get("content-disposition"),
    defaultFilename,
  );

  const blob = await res.blob();
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  window.URL.revokeObjectURL(url);
  document.body.removeChild(a);
}

export async function validateContentImport(file: File): Promise<AdminImportPlan> {
  const formData = new FormData();
  formData.append("file", file);

  const data = await rawClient.postFormData<{ plan: AdminImportPlan }>(
    "/v1/admin/content/import/validate",
    formData,
  );
  return data.plan;
}

export async function executeContentImport(
  planId: string,
  packageChecksum?: string,
  onConflict: "skip" | "error" = "skip",
): Promise<AdminImportExecutionResult> {
  return rawClient.post<AdminImportExecutionResult>(
    "/v1/admin/content/import",
    { planId, packageChecksum, onConflict },
  );
}

// ---------------------------------------------------------------------------
// Promotions / Discount Codes API
// ---------------------------------------------------------------------------

export type AdminPromotionRecord = AdminPromotionListItem;
export type AdminPromotionRedemptionRecord = AdminPromotionRedemptionListItem;

export interface AdminPromotionListItem {
  id: string;
  name: string;
  description: string | null;
  benefitType: "percentage_discount" | "fixed_discount" | "percentage_cashback" | "fixed_cashback";
  benefitValue: number;
  maxDiscountAmount: number | null;
  minOrderAmount: number | null;
  maxEligibleAmount?: number | null;
  perUserCashbackLimit?: number | null;
  totalCashbackBudget?: number | null;
  triggerType?: "coupon" | "auto";
  priority?: number;
  isWalletTopupCashback?: boolean;
  productTypes?: string[];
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
  benefitType: "percentage_discount" | "fixed_discount" | "percentage_cashback" | "fixed_cashback";
  benefitValue: number;
  maxDiscountAmount: number | null;
  minOrderAmount: number | null;
  maxEligibleAmount?: number | null;
  perUserCashbackLimit?: number | null;
  totalCashbackBudget?: number | null;
  triggerType?: "coupon" | "auto";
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

export function normalizeAdminPromotionDetail(raw: any): AdminPromotionDetail {
  if (!raw) return raw;
  const p = raw.promotion || raw;
  return {
    id: p.id,
    name: p.name,
    description: p.description ?? null,
    benefitType: p.benefitType,
    benefitValue: p.benefitValue,
    maxDiscountAmount: p.maxDiscountAmount ?? null,
    minOrderAmount: p.minOrderAmount ?? null,
    totalUsageLimit: p.totalUsageLimit ?? null,
    perUserUsageLimit: p.perUserUsageLimit ?? null,
    active: Boolean(p.active),
    startsAt: p.startsAt ?? null,
    endsAt: p.endsAt ?? null,
    codes: raw.codes || p.codes || [],
    productRestrictions: raw.productRestrictions || p.productRestrictions || [],
    userRestrictions: raw.userRestrictions || p.userRestrictions || [],
    stats: raw.stats || p.stats || {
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

export async function getAdminPromotions(params?: {
  page?: number;
  pageSize?: number;
  search?: string;
  active?: boolean;
  benefitType?: string;
}): Promise<{ items: AdminPromotionListItem[]; totalCount: number }> {
  const baseUrl = getApiBaseUrl();
  const searchParams = new URLSearchParams();
  if (params?.page) searchParams.set("page", String(params.page));
  if (params?.pageSize) searchParams.set("pageSize", String(params.pageSize));
  if (params?.search) searchParams.set("search", params.search);
  if (params?.active !== undefined) searchParams.set("active", String(params.active));
  if (params?.benefitType) searchParams.set("benefitType", params.benefitType);

  const res = await fetch(`${baseUrl}/v1/admin/commerce/promotions?${searchParams.toString()}`, {
    credentials: "include",
  });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.message || "خطا در دریافت لیست پروموشن‌ها");
  }
  return res.json();
}

export async function getAdminPromotion(id: string): Promise<AdminPromotionDetail> {
  const baseUrl = getApiBaseUrl();
  const res = await fetch(`${baseUrl}/v1/admin/commerce/promotions/${encodeURIComponent(id)}`, {
    credentials: "include",
  });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.message || "خطا در دریافت اطلاعات پروموشن");
  }
  const data = await res.json();
  return normalizeAdminPromotionDetail(data);
}

export async function createAdminPromotion(
  input: CreateAdminPromotionInput,
): Promise<AdminPromotionDetail> {
  const baseUrl = getApiBaseUrl();
  const res = await fetch(`${baseUrl}/v1/admin/commerce/promotions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.message || "خطا در ایجاد پروموشن");
  }
  const data = await res.json();
  return normalizeAdminPromotionDetail(data);
}

export async function updateAdminPromotion(
  id: string,
  input: UpdateAdminPromotionInput,
): Promise<AdminPromotionDetail> {
  const baseUrl = getApiBaseUrl();
  const res = await fetch(`${baseUrl}/v1/admin/commerce/promotions/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.message || "خطا در ویرایش پروموشن");
  }
  const data = await res.json();
  return normalizeAdminPromotionDetail(data);
}

export async function toggleAdminPromotionActive(
  id: string,
  active: boolean,
): Promise<AdminPromotionDetail> {
  const baseUrl = getApiBaseUrl();
  const res = await fetch(`${baseUrl}/v1/admin/commerce/promotions/${encodeURIComponent(id)}/toggle-active`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ active }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.message || "خطا در تغییر وضعیت پروموشن");
  }
  const data = await res.json();
  return normalizeAdminPromotionDetail(data);
}

export async function deleteAdminPromotion(id: string): Promise<{ success: boolean }> {
  const baseUrl = getApiBaseUrl();
  const res = await fetch(`${baseUrl}/v1/admin/commerce/promotions/${encodeURIComponent(id)}`, {
    method: "DELETE",
    credentials: "include",
  });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.message || "خطا در حذف پروموشن");
  }
  return res.json();
}

export async function bulkGenerateAdminPromotionCodes(
  id: string,
  params: { count: number; prefix?: string; length?: number; maxUses?: number },
): Promise<{ codes: string[]; count: number }> {
  const baseUrl = getApiBaseUrl();
  const res = await fetch(`${baseUrl}/v1/admin/commerce/promotions/${encodeURIComponent(id)}/generate-codes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.message || "خطا در تولید گروهی کدها");
  }
  return res.json();
}

export async function getAdminPromotionRedemptions(
  id?: string,
  params?: { page?: number; pageSize?: number },
): Promise<{
  items: AdminPromotionRedemptionListItem[];
  totalCount: number;
  stats?: {
    totalCompleted: number;
    totalDiscountGranted: number;
    totalCashbackGranted: number;
  };
}> {
  const baseUrl = getApiBaseUrl();
  const searchParams = new URLSearchParams();
  if (params?.page) searchParams.set("page", String(params.page));
  if (params?.pageSize) searchParams.set("pageSize", String(params.pageSize));

  const path = id
    ? `${baseUrl}/v1/admin/commerce/promotions/${encodeURIComponent(id)}/redemptions?${searchParams.toString()}`
    : `${baseUrl}/v1/admin/commerce/promotions/redemptions?${searchParams.toString()}`;

  const res = await fetch(path, { credentials: "include" });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.message || "خطا در دریافت لیست استفاده‌ها");
  }
  return res.json();
}

// ---------------------------------------------------------------------------
// Content Repair API
// ---------------------------------------------------------------------------

export interface ContentRepairPreviewParams {
  content?: string;
  lessonId?: string;
  generatedContentId?: string;
  organizationId?: string;
  reportId?: string;
  appliedRuleIds?: string[];
  appliedBlockIndices?: number[];
}

export interface ContentRepairApplyParams {
  content?: string;
  lessonId?: string;
  generatedContentId?: string;
  organizationId?: string;
  reportId?: string;
  originalHash: string;
  appliedRuleIds?: string[];
  appliedBlockIndices?: number[];
}

export async function previewContentRepair(params: ContentRepairPreviewParams) {
  return api.post<import("@avana/domain").RepairPreviewResult>("/admin/content-repair/preview", params);
}

export async function applyContentRepair(params: ContentRepairApplyParams) {
  return api.post<import("@avana/domain").ApplyRepairResult>("/admin/content-repair/apply", params);
}

export async function getContentRepairAudit(params?: { batchSize?: number; maxLessons?: number; search?: string }) {
  return api.get<import("@avana/domain").ContentCorruptionAuditReport>("/admin/content-repair/audit", {
    params: {
      batchSize: params?.batchSize,
      maxLessons: params?.maxLessons,
      search: params?.search,
    },
  });
}

// ---------------------------------------------------------------------------
// Lesson Details & Course Submissions
// ---------------------------------------------------------------------------

export interface AdminLessonDetail {
  id: string;
  title: string;
  courseName?: string;
  moduleTitle?: string;
  moduleId?: string;
  publicationStatus?: string;
  contentMarkdown: string;
  reference?: string | null;
  generatedContentId?: string | null;
  createdAt: string;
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

export async function updateLessonDetails(
  lessonId: string,
  updates: { reference?: string | null; title?: string; contentMarkdown?: string },
): Promise<AdminLessonDetail> {
  return api.patch<AdminLessonDetail>(
    `/admin/content/lessons/${encodeURIComponent(lessonId)}`,
    updates,
  );
}

export interface ApproveCourseSubmissionPayload {
  accessType: "free" | "paid";
  price?: number;
  priceTomans?: number;
  reviewNotes?: string;
}

export interface AdminCourseSubmissionItem {
  id: string;
  courseId: string;
  version: number;
  title: string;
  description?: string | null;
  subject?: string | null;
  status:
    | "pending_review"
    | "changes_requested"
    | "approved"
    | "rejected"
    | "published"
    | "unpublished"
    | "superseded"
    | "cancelled"
    | "draft";
  creator: {
    id: string;
    name: string;
    email?: string;
    avatarUrl?: string;
  };
  accessType?: "free" | "paid";
  pricing?: {
    is_free: boolean;
    price: number;
    currency: string;
    product_id: string | null;
  };
  product?: {
    id: string;
    priceAmount?: number;
    price?: number;
    priceCurrency?: string;
    currency?: string;
  } | null;
  isUpdate?: boolean;
  baseVersion?: number | null;
  diffSummary?: any;
  rejectionReason?: string | null;
  createdAt: string;
  submittedAt?: string;
  reviewNotes?: string;
}

export async function getLessonDetails(
  lessonId: string,
  options?: { submissionId?: string; courseId?: string },
): Promise<AdminLessonDetail> {
  const queryParams = new URLSearchParams();
  if (options?.submissionId) queryParams.set("submissionId", options.submissionId);
  if (options?.courseId) queryParams.set("courseId", options.courseId);
  const qs = queryParams.toString() ? `?${queryParams.toString()}` : "";
  return api.get<AdminLessonDetail>(`/admin/content/lessons/${encodeURIComponent(lessonId)}${qs}`);
}

export async function downloadLessonPdf(
  lessonId: string,
  options?: { submissionId?: string; courseId?: string; fallbackName?: string },
): Promise<void> {
  return createAdminApi(rawClient).downloadLessonPdf(lessonId, options);
}

export async function downloadChapterPdf(
  moduleId: string,
  options?: { submissionId?: string; courseId?: string; fallbackName?: string },
): Promise<void> {
  return createAdminApi(rawClient).downloadChapterPdf(moduleId, options);
}

export async function downloadReviewSummaryPdf(
  summaryId: string,
  options?: { courseId?: string; documentId?: string; fallbackName?: string },
): Promise<void> {
  return createAdminApi(rawClient).downloadReviewSummaryPdf(summaryId, options);
}

export async function listCourseSubmissions(params?: {
  page?: number;
  pageSize?: number;
  status?: string;
  search?: string;
  courseId?: string;
}): Promise<{ items: AdminCourseSubmissionItem[]; totalCount: number }> {
  const queryParams = new URLSearchParams();
  if (params?.page) queryParams.set("page", params.page.toString());
  if (params?.pageSize) queryParams.set("pageSize", params.pageSize.toString());
  if (params?.status) queryParams.set("status", params.status);
  if (params?.search) queryParams.set("search", params.search);
  if (params?.courseId) queryParams.set("courseId", params.courseId);
  const qs = queryParams.toString() ? `?${queryParams.toString()}` : "";
  return api.get<{ items: AdminCourseSubmissionItem[]; totalCount: number }>(`/admin/course-submissions${qs}`);
}

export async function getCourseSubmission(id: string): Promise<{
  publication: AdminCourseSubmissionItem & {
    snapshot?: {
      title: string;
      description?: string | null;
      subject?: string | null;
      chapters: Array<{
        id: string;
        title: string;
        description?: string | null;
        sortOrder: number;
        lessons: Array<{
          id: string;
          title: string;
          contentMarkdown: string;
          sortOrder: number;
        }>;
      }>;
    };
  };
  basePublication?: any;
}> {
  return api.get(`/admin/course-submissions/${encodeURIComponent(id)}`);
}

export async function approveCourseSubmission(
  id: string,
  data: ApproveCourseSubmissionPayload,
): Promise<{ success: boolean; publication: AdminCourseSubmissionItem }> {
  return api.post(`/admin/course-submissions/${encodeURIComponent(id)}/approve`, data);
}

export async function rejectCourseSubmission(
  id: string,
  reason: string,
): Promise<{ success: boolean; publication: AdminCourseSubmissionItem }> {
  return api.post(`/admin/course-submissions/${encodeURIComponent(id)}/reject`, { reason });
}

export async function requestCourseSubmissionChanges(
  id: string,
  notes: string,
): Promise<{ success: boolean; publication: AdminCourseSubmissionItem; reviewNotes: string }> {
  return api.post(`/admin/course-submissions/${encodeURIComponent(id)}/request-changes`, { notes });
}

// ---------------------------------------------------------------------------
// CRM & Customer Club API (Phase 1)
// ---------------------------------------------------------------------------

export type {
  CrmTagItem,
  CreateCrmTagInput,
  UpdateCrmTagInput,
  CrmCustomerNoteItem,
  CreateCrmCustomerNoteInput,
  UpdateCrmCustomerNoteInput,
  CrmCustomerListItem,
  ListCrmCustomersParams,
  ListCrmCustomersResponse,
  CrmCustomerIdentitySummary,
  CrmCustomerFinancialSummary,
  CrmCustomerEducationalSummary,
  CrmCustomer360Profile,
} from "@avana/domain";

export async function listCrmCustomers(
  params?: import("@avana/domain").ListCrmCustomersParams,
): Promise<import("@avana/domain").ListCrmCustomersResponse> {
  const query = new URLSearchParams();
  if (params?.page) query.set("page", String(params.page));
  if (params?.pageSize) query.set("pageSize", String(params.pageSize));
  if (params?.search) query.set("search", params.search);
  if (params?.verifiedStatus && params.verifiedStatus !== "all") {
    query.set("verifiedStatus", params.verifiedStatus);
  }
  if (params?.hasPurchases && params.hasPurchases !== "all") {
    query.set("hasPurchases", params.hasPurchases);
  }
  if (params?.minSpent !== undefined) query.set("minSpent", String(params.minSpent));
  if (params?.maxSpent !== undefined) query.set("maxSpent", String(params.maxSpent));
  if (params?.createdAfter) query.set("createdAfter", params.createdAfter);
  if (params?.createdBefore) query.set("createdBefore", params.createdBefore);
  if (params?.tagId) query.set("tagId", params.tagId);
  if (params?.sortBy) query.set("sortBy", params.sortBy);
  if (params?.sortOrder) query.set("sortOrder", params.sortOrder);

  const qs = query.toString() ? `?${query.toString()}` : "";
  return api.get<import("@avana/domain").ListCrmCustomersResponse>(`/admin/crm/customers${qs}`);
}

export async function getCrmCustomer360(
  userId: string,
): Promise<{ profile: import("@avana/domain").CrmCustomer360Profile }> {
  return api.get<{ profile: import("@avana/domain").CrmCustomer360Profile }>(
    `/admin/crm/customers/${encodeURIComponent(userId)}/360`,
  );
}

export async function listCrmTags(): Promise<{ tags: import("@avana/domain").CrmTagItem[] }> {
  return api.get<{ tags: import("@avana/domain").CrmTagItem[] }>("/admin/crm/tags");
}

export async function createCrmTag(
  data: import("@avana/domain").CreateCrmTagInput,
): Promise<{ tag: import("@avana/domain").CrmTagItem }> {
  return api.post<{ tag: import("@avana/domain").CrmTagItem }>("/admin/crm/tags", data);
}

export async function updateCrmTag(
  tagId: string,
  data: import("@avana/domain").UpdateCrmTagInput,
): Promise<{ tag: import("@avana/domain").CrmTagItem }> {
  return api.patch<{ tag: import("@avana/domain").CrmTagItem }>(
    `/admin/crm/tags/${encodeURIComponent(tagId)}`,
    data,
  );
}

export async function deleteCrmTag(tagId: string): Promise<{ ok: boolean }> {
  return api.delete<{ ok: boolean }>(`/admin/crm/tags/${encodeURIComponent(tagId)}`);
}

export async function assignCrmCustomerTag(
  userId: string,
  tagId: string,
): Promise<{ ok: boolean }> {
  return api.post<{ ok: boolean }>(
    `/admin/crm/customers/${encodeURIComponent(userId)}/tags`,
    { tagId },
  );
}

export async function removeCrmCustomerTag(
  userId: string,
  tagId: string,
): Promise<{ ok: boolean }> {
  return api.delete<{ ok: boolean }>(
    `/admin/crm/customers/${encodeURIComponent(userId)}/tags/${encodeURIComponent(tagId)}`,
  );
}

export async function listCrmCustomerNotes(
  userId: string,
): Promise<{ notes: import("@avana/domain").CrmCustomerNoteItem[] }> {
  return api.get<{ notes: import("@avana/domain").CrmCustomerNoteItem[] }>(
    `/admin/crm/customers/${encodeURIComponent(userId)}/notes`,
  );
}

export async function createCrmCustomerNote(
  userId: string,
  data: import("@avana/domain").CreateCrmCustomerNoteInput,
): Promise<{ note: import("@avana/domain").CrmCustomerNoteItem }> {
  return api.post<{ note: import("@avana/domain").CrmCustomerNoteItem }>(
    `/admin/crm/customers/${encodeURIComponent(userId)}/notes`,
    data,
  );
}

export async function updateCrmCustomerNote(
  userId: string,
  noteId: string,
  data: import("@avana/domain").UpdateCrmCustomerNoteInput,
): Promise<{ note: import("@avana/domain").CrmCustomerNoteItem }> {
  return api.patch<{ note: import("@avana/domain").CrmCustomerNoteItem }>(
    `/admin/crm/customers/${encodeURIComponent(userId)}/notes/${encodeURIComponent(noteId)}`,
    data,
  );
}

export async function deleteCrmCustomerNote(
  userId: string,
  noteId: string,
): Promise<{ ok: boolean }> {
  return api.delete<{ ok: boolean }>(
    `/admin/crm/customers/${encodeURIComponent(userId)}/notes/${encodeURIComponent(noteId)}`,
  );
}

// ---------------------------------------------------------------------------
// CRM Dynamic Segmentation (Phase 2)
// ---------------------------------------------------------------------------

export async function listCrmSegments(
  params?: import("@avana/domain").ListCrmSegmentsParams,
): Promise<import("@avana/domain").ListCrmSegmentsResponse> {
  const query = new URLSearchParams();
  if (params?.page) query.set("page", String(params.page));
  if (params?.pageSize) query.set("pageSize", String(params.pageSize));
  if (params?.search) query.set("search", params.search);
  if (params?.isActive !== undefined) query.set("isActive", String(params.isActive));

  const qs = query.toString() ? `?${query.toString()}` : "";
  return api.get<import("@avana/domain").ListCrmSegmentsResponse>(`/admin/crm/segments${qs}`);
}

export async function getCrmSegment(
  segmentId: string,
): Promise<{ segment: import("@avana/domain").CrmSegmentItem }> {
  return api.get<{ segment: import("@avana/domain").CrmSegmentItem }>(
    `/admin/crm/segments/${encodeURIComponent(segmentId)}`,
  );
}

export async function createCrmSegment(
  data: import("@avana/domain").CreateCrmSegmentInput,
): Promise<{ segment: import("@avana/domain").CrmSegmentItem }> {
  return api.post<{ segment: import("@avana/domain").CrmSegmentItem }>("/admin/crm/segments", data);
}

export async function updateCrmSegment(
  segmentId: string,
  data: import("@avana/domain").UpdateCrmSegmentInput,
): Promise<{ segment: import("@avana/domain").CrmSegmentItem }> {
  return api.patch<{ segment: import("@avana/domain").CrmSegmentItem }>(
    `/admin/crm/segments/${encodeURIComponent(segmentId)}`,
    data,
  );
}

export async function deleteCrmSegment(segmentId: string): Promise<{ ok: boolean }> {
  return api.delete<{ ok: boolean }>(`/admin/crm/segments/${encodeURIComponent(segmentId)}`);
}

export async function previewCrmSegmentCount(
  filterRules: import("@avana/domain").SegmentFilterRule[],
  matchOperator?: import("@avana/domain").SegmentMatchOperator,
): Promise<{ count: number }> {
  return api.post<{ count: number }>("/admin/crm/segments/preview-count", {
    filterRules,
    matchOperator,
  });
}

export async function getCrmSegmentMembers(
  segmentId: string,
  params?: Omit<import("@avana/domain").GetSegmentMembersParams, "segmentId">,
): Promise<import("@avana/domain").ListCrmCustomersResponse> {
  const query = new URLSearchParams();
  if (params?.page) query.set("page", String(params.page));
  if (params?.pageSize) query.set("pageSize", String(params.pageSize));
  if (params?.sortBy) query.set("sortBy", params.sortBy);
  if (params?.sortOrder) query.set("sortOrder", params.sortOrder);

  const qs = query.toString() ? `?${query.toString()}` : "";
  return api.get<import("@avana/domain").ListCrmCustomersResponse>(
    `/admin/crm/segments/${encodeURIComponent(segmentId)}/members${qs}`,
  );
}

// ---------------------------------------------------------------------------
// CRM Customer Campaign Management (Phase 3)
// ---------------------------------------------------------------------------

export type {
  CrmCampaignItem,
  CrmCampaignExecutionItem,
  CrmCampaignRecipientItem,
  CampaignStatus,
  CampaignChannel,
  CampaignExecutionStatus,
  CampaignRecipientStatus,
  CreateCrmCampaignInput,
  UpdateCrmCampaignInput,
  ListCrmCampaignsParams,
  ListCrmCampaignsResponse,
  ListCrmCampaignExecutionsResponse,
  ListCrmCampaignRecipientsParams,
  ListCrmCampaignRecipientsResponse,
} from "@avana/domain";

export async function listCrmCampaigns(
  params?: import("@avana/domain").ListCrmCampaignsParams,
): Promise<import("@avana/domain").ListCrmCampaignsResponse> {
  const query = new URLSearchParams();
  if (params?.page) query.set("page", String(params.page));
  if (params?.pageSize) query.set("pageSize", String(params.pageSize));
  if (params?.status) query.set("status", params.status);
  if (params?.channel) query.set("channel", params.channel);
  if (params?.targetSegmentId) query.set("targetSegmentId", params.targetSegmentId);
  if (params?.search) query.set("search", params.search);

  const qs = query.toString() ? `?${query.toString()}` : "";
  return api.get<import("@avana/domain").ListCrmCampaignsResponse>(`/admin/crm/campaigns${qs}`);
}

export async function getCrmCampaign(
  campaignId: string,
): Promise<{ campaign: import("@avana/domain").CrmCampaignItem }> {
  return api.get<{ campaign: import("@avana/domain").CrmCampaignItem }>(
    `/admin/crm/campaigns/${encodeURIComponent(campaignId)}`,
  );
}

export async function createCrmCampaign(
  data: import("@avana/domain").CreateCrmCampaignInput,
): Promise<{ campaign: import("@avana/domain").CrmCampaignItem }> {
  return api.post<{ campaign: import("@avana/domain").CrmCampaignItem }>("/admin/crm/campaigns", data);
}

export async function updateCrmCampaign(
  campaignId: string,
  data: import("@avana/domain").UpdateCrmCampaignInput,
): Promise<{ campaign: import("@avana/domain").CrmCampaignItem }> {
  return api.patch<{ campaign: import("@avana/domain").CrmCampaignItem }>(
    `/admin/crm/campaigns/${encodeURIComponent(campaignId)}`,
    data,
  );
}

export async function deleteCrmCampaign(campaignId: string): Promise<{ ok: boolean }> {
  return api.delete<{ ok: boolean }>(`/admin/crm/campaigns/${encodeURIComponent(campaignId)}`);
}

export async function executeCrmCampaign(
  campaignId: string,
): Promise<{ ok: boolean; execution: import("@avana/domain").CrmCampaignExecutionItem; recipientCount: number }> {
  return api.post<{
    ok: boolean;
    execution: import("@avana/domain").CrmCampaignExecutionItem;
    recipientCount: number;
  }>(`/admin/crm/campaigns/${encodeURIComponent(campaignId)}/execute`);
}

export async function pauseCrmCampaign(
  campaignId: string,
): Promise<{ ok: boolean; campaign: import("@avana/domain").CrmCampaignItem }> {
  return api.post<{ ok: boolean; campaign: import("@avana/domain").CrmCampaignItem }>(
    `/admin/crm/campaigns/${encodeURIComponent(campaignId)}/pause`,
  );
}

export async function resumeCrmCampaign(
  campaignId: string,
): Promise<{ ok: boolean; campaign: import("@avana/domain").CrmCampaignItem }> {
  return api.post<{ ok: boolean; campaign: import("@avana/domain").CrmCampaignItem }>(
    `/admin/crm/campaigns/${encodeURIComponent(campaignId)}/resume`,
  );
}

export async function cancelCrmCampaign(
  campaignId: string,
): Promise<{ ok: boolean; campaign: import("@avana/domain").CrmCampaignItem }> {
  return api.post<{ ok: boolean; campaign: import("@avana/domain").CrmCampaignItem }>(
    `/admin/crm/campaigns/${encodeURIComponent(campaignId)}/cancel`,
  );
}

export async function listCrmCampaignExecutions(
  campaignId: string,
): Promise<import("@avana/domain").ListCrmCampaignExecutionsResponse> {
  return api.get<import("@avana/domain").ListCrmCampaignExecutionsResponse>(
    `/admin/crm/campaigns/${encodeURIComponent(campaignId)}/executions`,
  );
}

export async function listCrmCampaignRecipients(
  campaignId: string,
  params?: import("@avana/domain").ListCrmCampaignRecipientsParams,
): Promise<import("@avana/domain").ListCrmCampaignRecipientsResponse> {
  const query = new URLSearchParams();
  if (params?.page) query.set("page", String(params.page));
  if (params?.pageSize) query.set("pageSize", String(params.pageSize));
  if (params?.status) query.set("status", params.status);
  if (params?.executionId) query.set("executionId", params.executionId);

  const qs = query.toString() ? `?${query.toString()}` : "";
  return api.get<import("@avana/domain").ListCrmCampaignRecipientsResponse>(
    `/admin/crm/campaigns/${encodeURIComponent(campaignId)}/recipients${qs}`,
  );
}
