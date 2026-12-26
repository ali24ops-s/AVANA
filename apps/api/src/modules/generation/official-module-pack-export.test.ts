import { describe, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import type {
  Actor,
  CourseId,
  DocumentId,
  FlashcardId,
  GeneratedContentId,
  LessonId,
  ModuleId,
  OrganizationId,
  QuizId,
  QuizQuestionId,
  UserId,
} from "@avana/domain";
import { PackExportService } from "./pack-export-service.js";
import type { GenerationContentStatusService } from "./services/generation-content-status-service.js";
import type { GeneratedContentRecord, GeneratedContentStore } from "./generation-store.js";
import type { DocumentRecord, DocumentStore, LessonRecord, LessonStore, ModuleRecord, ModuleStore } from "../learning/learning-store.js";
import type { CoursePublicationStore, CourseRecord, CourseStore } from "../courses/course-store.js";
import type { FlashcardRecord, FlashcardStore, QuizQuestionRecord, QuizQuestionStore, QuizRecord, QuizStore } from "../study/study-store.js";
import type { EntitlementService } from "../commerce/entitlement-service.js";

const SYSTEM_ORG_ID = "00000000-0000-4000-8000-000000000001" as OrganizationId;
const USER_ORG_ID = "00000000-0000-4000-8000-000000000002" as OrganizationId;
const COURSE_A_ID = "10000000-0000-4000-8000-000000000001" as CourseId;
const COURSE_B_ID = "10000000-0000-4000-8000-000000000002" as CourseId;
const DRAFT_COURSE_ID = "10000000-0000-4000-8000-000000000003" as CourseId;
const USER_COURSE_ID = "10000000-0000-4000-8000-000000000004" as CourseId;
const MOD_A1_ID = "20000000-0000-4000-8000-000000000001" as ModuleId;
const MOD_A2_ID = "20000000-0000-4000-8000-000000000002" as ModuleId;
const MOD_B1_ID = "20000000-0000-4000-8000-000000000003" as ModuleId;
const DOC_A1_ID = "30000000-0000-4000-8000-000000000001" as DocumentId;
const DOC_A2_ID = "30000000-0000-4000-8000-000000000002" as DocumentId;
const DOC_USER_ID = "30000000-0000-4000-8000-000000000003" as DocumentId;
const STUDENT_ID = "40000000-0000-4000-8000-000000000001" as UserId;
const OTHER_USER_ID = "40000000-0000-4000-8000-000000000002" as UserId;

const studentActor: Actor = {
  userId: STUDENT_ID,
  role: "student",
  globalRole: "student",
};

const otherStudentActor: Actor = {
  userId: OTHER_USER_ID,
  role: "student",
  globalRole: "student",
};

function extractEmbeddedPackData(html: string): Record<string, any> {
  const dom = new JSDOM(html);
  const el = dom.window.document.getElementById("avana-pack-data");
  expect(el).not.toBeNull();
  return JSON.parse(el!.textContent || "{}");
}

function buildFixture(options?: {
  accessReason?: "course_purchase" | "subscription" | "free" | "free_preview" | "locked";
  accessGranted?: boolean;
  moduleAccessGranted?: boolean;
  moduleAccessReason?: "course_purchase" | "content_pack_purchase" | "free_preview" | "locked";
  modA1DocumentId?: DocumentId | null;
  withPublicationSnapshot?: boolean;
}) {
  const accessGranted = options?.accessGranted ?? true;
  const accessReason = options?.accessReason ?? "course_purchase";
  const modA1DocId =
    options?.modA1DocumentId === undefined ? DOC_A1_ID : options.modA1DocumentId;

  const courses: CourseRecord[] = [
    {
      id: COURSE_A_ID,
      organizationId: SYSTEM_ORG_ID,
      name: "فارماکولوژی رسمی آوانا",
      subject: "فارماکولوژی",
      status: "published",
      isOfficial: true,
      examDate: null,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      deletedAt: null,
    },
    {
      id: COURSE_B_ID,
      organizationId: SYSTEM_ORG_ID,
      name: "آناتومی رسمی آوانا",
      subject: "آناتومی",
      status: "published",
      isOfficial: true,
      examDate: null,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      deletedAt: null,
    },
    {
      id: DRAFT_COURSE_ID,
      organizationId: SYSTEM_ORG_ID,
      name: "دوره رسمی منتشرنشده",
      subject: "پاتولوژی",
      status: "draft",
      isOfficial: true,
      examDate: null,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      deletedAt: null,
    },
    {
      id: USER_COURSE_ID,
      organizationId: USER_ORG_ID,
      name: "دوره شخصی کاربر",
      subject: "شیمی",
      status: "published",
      isOfficial: false,
      examDate: null,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      deletedAt: null,
    },
  ];

  const modules: ModuleRecord[] = [
    {
      id: MOD_A1_ID,
      courseId: COURSE_A_ID,
      documentId: modA1DocId,
      title: "فصل اول: اصول فارماکولوژی",
      description: "توضیح فصل اول",
      sortOrder: 0,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      deletedAt: null,
    },
    {
      id: MOD_A2_ID,
      courseId: COURSE_A_ID,
      documentId: DOC_A2_ID,
      title: "فصل دوم: فقط درسنامه",
      description: null,
      sortOrder: 1,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      deletedAt: null,
    },
    {
      id: MOD_B1_ID,
      courseId: COURSE_B_ID,
      documentId: null,
      title: "فصل اول آناتومی",
      description: null,
      sortOrder: 0,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      deletedAt: null,
    },
  ];

  const lessons: LessonRecord[] = [
    {
      id: "50000000-0000-4000-8000-000000000002" as LessonId,
      moduleId: MOD_A1_ID,
      title: "جلسه دوم: توزیع دارو",
      contentType: "markdown",
      contentMarkdown: "## توزیع\n\nمحتوای منتشرشده جلسه دوم.",
      sortOrder: 2,
      estimatedMinutes: 12,
      publicationStatus: "published",
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      deletedAt: null,
    },
    {
      id: "50000000-0000-4000-8000-000000000001" as LessonId,
      moduleId: MOD_A1_ID,
      title: "جلسه اول: جذب دارو",
      contentType: "markdown",
      contentMarkdown: "## جذب\n\nمحتوای منتشرشده جلسه اول.",
      sortOrder: 1,
      estimatedMinutes: 10,
      publicationStatus: "published",
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      deletedAt: null,
    },
    {
      id: "50000000-0000-4000-8000-000000000003" as LessonId,
      moduleId: MOD_A1_ID,
      title: "پیش‌نویس داخلی ادمین",
      contentType: "markdown",
      contentMarkdown: "SECRET_DRAFT_LESSON_CONTENT",
      sortOrder: 3,
      estimatedMinutes: 5,
      publicationStatus: "draft",
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      deletedAt: null,
    },
    {
      id: "50000000-0000-4000-8000-000000000004" as LessonId,
      moduleId: MOD_A2_ID,
      title: "درس فصل دوم",
      contentType: "markdown",
      contentMarkdown: "## فصل دوم\n\nاین فصل فقط درسنامه دارد.",
      sortOrder: 1,
      estimatedMinutes: 8,
      publicationStatus: "published",
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      deletedAt: null,
    },
    {
      id: "50000000-0000-4000-8000-000000000005" as LessonId,
      moduleId: MOD_B1_ID,
      title: "درس دوره آناتومی",
      contentType: "markdown",
      contentMarkdown: "OTHER_COURSE_LESSON_CONTENT",
      sortOrder: 1,
      estimatedMinutes: 6,
      publicationStatus: "published",
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      deletedAt: null,
    },
  ];

  const flashcards: FlashcardRecord[] = [
    {
      id: "60000000-0000-4000-8000-000000000001" as FlashcardId,
      organizationId: SYSTEM_ORG_ID,
      courseId: COURSE_A_ID,
      documentId: DOC_A1_ID,
      generatedContentId: null,
      lessonId: "50000000-0000-4000-8000-000000000001" as LessonId,
      question: "فراهمی زیستی چیست؟",
      answer: "درصدی از دارو که وارد گردش سیستمیک می‌شود.",
      explanation: "در تزریق وریدی ۱۰۰٪ است.",
      cardType: "definition",
      difficulty: "easy",
      dueAt: "2026-12-01T00:00:00.000Z",
      intervalDays: 0,
      easeFactor: 2.5,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      deletedAt: null,
    },
    {
      id: "60000000-0000-4000-8000-000000000002" as FlashcardId,
      organizationId: SYSTEM_ORG_ID,
      courseId: COURSE_A_ID,
      documentId: null,
      generatedContentId: null,
      lessonId: "50000000-0000-4000-8000-000000000002" as LessonId,
      question: "حجم توزیع چیست؟",
      answer: "نسبت مقدار دارو به غلظت پلاسمایی.",
      explanation: null,
      cardType: "definition",
      difficulty: "medium",
      dueAt: "2026-12-01T00:00:00.000Z",
      intervalDays: 0,
      easeFactor: 2.5,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      deletedAt: null,
    },
    {
      id: "60000000-0000-4000-8000-000000000003" as FlashcardId,
      organizationId: SYSTEM_ORG_ID,
      courseId: COURSE_A_ID,
      documentId: null,
      generatedContentId: null,
      lessonId: "50000000-0000-4000-8000-000000000003" as LessonId,
      question: "DRAFT_LESSON_FLASHCARD",
      answer: "SHOULD_NOT_LEAK",
      explanation: null,
      cardType: "definition",
      difficulty: "medium",
      dueAt: "2026-12-01T00:00:00.000Z",
      intervalDays: 0,
      easeFactor: 2.5,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      deletedAt: null,
    },
    {
      id: "60000000-0000-4000-8000-000000000004" as FlashcardId,
      organizationId: SYSTEM_ORG_ID,
      courseId: COURSE_B_ID,
      documentId: null,
      generatedContentId: null,
      lessonId: "50000000-0000-4000-8000-000000000005" as LessonId,
      question: "OTHER_COURSE_FLASHCARD",
      answer: "SHOULD_NOT_LEAK",
      explanation: null,
      cardType: "definition",
      difficulty: "easy",
      dueAt: "2026-12-01T00:00:00.000Z",
      intervalDays: 0,
      easeFactor: 2.5,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      deletedAt: null,
    },
  ];

  const quizzes: QuizRecord[] = [
    {
      id: "70000000-0000-4000-8000-000000000001" as QuizId,
      organizationId: SYSTEM_ORG_ID,
      courseId: COURSE_A_ID,
      moduleId: MOD_A1_ID,
      documentId: DOC_A1_ID,
      title: "آزمون منتشرشده فصل اول",
      status: "published",
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      deletedAt: null,
    },
    {
      id: "70000000-0000-4000-8000-000000000002" as QuizId,
      organizationId: SYSTEM_ORG_ID,
      courseId: COURSE_A_ID,
      moduleId: MOD_A1_ID,
      documentId: DOC_A1_ID,
      title: "آزمون پیش‌نویس",
      status: "draft",
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      deletedAt: null,
    },
    {
      id: "70000000-0000-4000-8000-000000000003" as QuizId,
      organizationId: SYSTEM_ORG_ID,
      courseId: COURSE_A_ID,
      moduleId: null,
      documentId: null,
      title: "آزمون جامع دوره",
      status: "published",
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      deletedAt: null,
    },
  ];

  const quizQuestionsByQuiz = new Map<string, QuizQuestionRecord[]>([
    [
      "70000000-0000-4000-8000-000000000001",
      [
        {
          id: "80000000-0000-4000-8000-000000000001" as QuizQuestionId,
          quizId: "70000000-0000-4000-8000-000000000001" as QuizId,
          generatedContentId: null,
          lessonId: "50000000-0000-4000-8000-000000000001" as LessonId,
          question: "کدام مسیر تجویز فراهمی زیستی ۱۰۰٪ دارد؟",
          questionType: "multiple_choice",
          difficulty: "easy",
          choices: ["وریدی", "خوراکی", "پوستی"],
          correctAnswer: "وریدی",
          explanation: "در تجویز IV اثر عبور اول وجود ندارد.",
          sortOrder: 1,
          createdAt: "2026-12-01T00:00:00.000Z",
          updatedAt: "2026-12-01T00:00:00.000Z",
          deletedAt: null,
        },
        {
          id: "80000000-0000-4000-8000-000000000002" as QuizQuestionId,
          quizId: "70000000-0000-4000-8000-000000000001" as QuizId,
          generatedContentId: null,
          lessonId: "50000000-0000-4000-8000-000000000003" as LessonId,
          question: "QUESTION_ON_DRAFT_LESSON",
          questionType: "true_false",
          difficulty: "easy",
          choices: ["صحیح", "غلط"],
          correctAnswer: true,
          explanation: null,
          sortOrder: 2,
          createdAt: "2026-12-01T00:00:00.000Z",
          updatedAt: "2026-12-01T00:00:00.000Z",
          deletedAt: null,
        },
      ],
    ],
    [
      "70000000-0000-4000-8000-000000000002",
      [
        {
          id: "80000000-0000-4000-8000-000000000003" as QuizQuestionId,
          quizId: "70000000-0000-4000-8000-000000000002" as QuizId,
          generatedContentId: null,
          lessonId: "50000000-0000-4000-8000-000000000001" as LessonId,
          question: "DRAFT_QUIZ_QUESTION_SECRET",
          questionType: "multiple_choice",
          difficulty: "easy",
          choices: ["A", "B"],
          correctAnswer: "A",
          explanation: null,
          sortOrder: 1,
          createdAt: "2026-12-01T00:00:00.000Z",
          updatedAt: "2026-12-01T00:00:00.000Z",
          deletedAt: null,
        },
      ],
    ],
    [
      "70000000-0000-4000-8000-000000000003",
      [
        {
          id: "80000000-0000-4000-8000-000000000004" as QuizQuestionId,
          quizId: "70000000-0000-4000-8000-000000000003" as QuizId,
          generatedContentId: null,
          lessonId: "50000000-0000-4000-8000-000000000002" as LessonId,
          question: "سؤال مربوط به جلسه دوم از آزمون جامع؟",
          questionType: "true_false",
          difficulty: "medium",
          choices: ["صحیح", "غلط"],
          correctAnswer: true,
          explanation: "توضیح سؤال جامع.",
          sortOrder: 1,
          createdAt: "2026-12-01T00:00:00.000Z",
          updatedAt: "2026-12-01T00:00:00.000Z",
          deletedAt: null,
        },
        {
          id: "80000000-0000-4000-8000-000000000005" as QuizQuestionId,
          quizId: "70000000-0000-4000-8000-000000000003" as QuizId,
          generatedContentId: null,
          lessonId: "50000000-0000-4000-8000-000000000004" as LessonId,
          question: "MODULE_2_QUESTION_SHOULD_NOT_LEAK",
          questionType: "true_false",
          difficulty: "medium",
          choices: ["صحیح", "غلط"],
          correctAnswer: false,
          explanation: null,
          sortOrder: 2,
          createdAt: "2026-12-01T00:00:00.000Z",
          updatedAt: "2026-12-01T00:00:00.000Z",
          deletedAt: null,
        },
      ],
    ],
  ]);

  const generatedContents: GeneratedContentRecord[] = [
    {
      id: "90000000-0000-4000-8000-000000000001" as GeneratedContentId,
      organizationId: SYSTEM_ORG_ID,
      documentId: DOC_A1_ID,
      courseId: COURSE_A_ID,
      type: "review_summary",
      status: "accepted",
      payload: {
        title: "خلاصه مرور رسمی فصل اول",
        estimatedReadingMinutes: 4,
        overview: "مرور فشرده جذب و توزیع دارو.",
        sections: [],
        finalTakeaways: ["فراهمی زیستی IV برابر ۱۰۰٪ است."],
      } as any,
      promptVersion: "v1",
      model: "test",
      tokenUsage: null,
      generationKey: null,
      acceptedAt: "2026-12-02T00:00:00.000Z",
      acceptedBy: OTHER_USER_ID,
      reviewedBy: null,
      reviewedAt: null,
      reviewReason: null,
      editedBy: null,
      editedAt: null,
      previousPayload: null,
      materializedLessonId: null,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-02T00:00:00.000Z",
      deletedAt: null,
    },
    {
      id: "90000000-0000-4000-8000-000000000002" as GeneratedContentId,
      organizationId: SYSTEM_ORG_ID,
      documentId: DOC_A1_ID,
      courseId: COURSE_A_ID,
      type: "review_summary",
      status: "draft",
      payload: {
        title: "DRAFT_SUMMARY_SECRET",
        estimatedReadingMinutes: 3,
        overview: "SECRET_DRAFT_SUMMARY_BODY",
        sections: [],
        finalTakeaways: [],
      } as any,
      promptVersion: "v1",
      model: "test",
      tokenUsage: null,
      generationKey: null,
      acceptedAt: null,
      acceptedBy: null,
      reviewedBy: null,
      reviewedAt: null,
      reviewReason: null,
      editedBy: null,
      editedAt: null,
      previousPayload: null,
      materializedLessonId: null,
      createdAt: "2026-12-05T00:00:00.000Z",
      updatedAt: "2026-12-05T00:00:00.000Z",
      deletedAt: null,
    },
    {
      id: "90000000-0000-4000-8000-000000000003" as GeneratedContentId,
      organizationId: SYSTEM_ORG_ID,
      documentId: DOC_A1_ID,
      courseId: COURSE_A_ID,
      type: "mind_map",
      status: "accepted",
      payload: {
        kind: "mind_map",
        version: 1,
        sourceType: "reference_document",
        sourceId: DOC_A1_ID,
        updatedAt: "2026-12-02T00:00:00.000Z",
        aiBase: {
          rootNodeId: "root",
          generatedAt: "2026-12-02T00:00:00.000Z",
          model: "test",
          nodes: {
            root: { id: "root", parentId: null, title: "اصول فارماکولوژی" },
            n1: { id: "n1", parentId: "root", title: "جذب و توزیع" },
          },
        },
        userModifications: { deletedNodeIds: [], customNodes: {}, overrides: {} },
        userNotes: {},
      } as any,
      promptVersion: "v1",
      model: "test",
      tokenUsage: null,
      generationKey: null,
      acceptedAt: "2026-12-02T00:00:00.000Z",
      acceptedBy: OTHER_USER_ID,
      reviewedBy: null,
      reviewedAt: null,
      reviewReason: null,
      editedBy: null,
      editedAt: null,
      previousPayload: null,
      materializedLessonId: null,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-02T00:00:00.000Z",
      deletedAt: null,
    },
    {
      id: "90000000-0000-4000-8000-000000000004" as GeneratedContentId,
      organizationId: SYSTEM_ORG_ID,
      documentId: DOC_A2_ID,
      courseId: COURSE_A_ID,
      type: "review_summary",
      status: "draft",
      payload: {
        title: "UNACCEPTED_MOD2_SUMMARY",
        estimatedReadingMinutes: 2,
        overview: "SHOULD_NOT_APPEAR",
        sections: [],
        finalTakeaways: [],
      } as any,
      promptVersion: "v1",
      model: "test",
      tokenUsage: null,
      generationKey: null,
      acceptedAt: null,
      acceptedBy: null,
      reviewedBy: null,
      reviewedAt: null,
      reviewReason: null,
      editedBy: null,
      editedAt: null,
      previousPayload: null,
      materializedLessonId: null,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      deletedAt: null,
    },
  ];

  const documents: DocumentRecord[] = [
    {
      id: DOC_A1_ID,
      organizationId: SYSTEM_ORG_ID,
      courseId: COURSE_A_ID,
      ownerUserId: OTHER_USER_ID,
      originalName: "ADMIN_PRIVATE_SOURCE_FILE.pdf",
      mimeType: "application/pdf",
      sizeBytes: 1024,
      sha256: "a".repeat(64),
      storageKey: "secret/admin.pdf",
      pageCount: 10,
      status: "ready",
      errorCode: null,
      retryCount: 0,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      deletedAt: null,
    },
    {
      id: DOC_USER_ID,
      organizationId: USER_ORG_ID,
      courseId: USER_COURSE_ID,
      ownerUserId: STUDENT_ID,
      originalName: "personal-notes.pdf",
      mimeType: "application/pdf",
      sizeBytes: 512,
      sha256: "b".repeat(64),
      storageKey: "user/notes.pdf",
      pageCount: 3,
      status: "ready",
      errorCode: null,
      retryCount: 0,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      deletedAt: null,
    },
  ];

  const courseStore = {
    findById: vi.fn(async (id: CourseId) => courses.find((c) => c.id === id)),
  } as unknown as CourseStore;

  const moduleStore = {
    listByCourse: vi.fn(async (courseId: CourseId) =>
      modules.filter((m) => m.courseId === courseId),
    ),
    findById: vi.fn(async (id: string) => modules.find((m) => m.id === id)),
    findByDocument: vi.fn(async (docId: DocumentId) =>
      modules.find((m) => m.documentId === docId),
    ),
  } as unknown as ModuleStore;

  const lessonStore = {
    listByModule: vi.fn(async (moduleId: ModuleId) =>
      lessons.filter((l) => l.moduleId === moduleId),
    ),
  } as unknown as LessonStore;

  const flashcardStore = {
    listByCourse: vi.fn(async (courseId: CourseId) =>
      flashcards.filter((f) => f.courseId === courseId),
    ),
  } as unknown as FlashcardStore;

  const quizStore = {
    listByCourse: vi.fn(async (courseId: CourseId) =>
      quizzes.filter((q) => q.courseId === courseId),
    ),
  } as unknown as QuizStore;

  const quizQuestionStore = {
    listByQuiz: vi.fn(async (quizId: QuizId) => quizQuestionsByQuiz.get(quizId) ?? []),
  } as unknown as QuizQuestionStore;

  const generatedContentStore = {
    listByDocument: vi.fn(async (docId: DocumentId, orgId: OrganizationId) =>
      generatedContents.filter(
        (c) => c.documentId === docId && c.organizationId === orgId,
      ),
    ),
  } as unknown as GeneratedContentStore;

  const documentStore = {
    findByIdForOrganization: vi.fn(async (docId: DocumentId, orgId: OrganizationId) =>
      documents.find((d) => d.id === docId && d.organizationId === orgId),
    ),
  } as unknown as DocumentStore;

  const contentStatusService = {
    getDocumentContentStatus: vi.fn(async () => ({
      document_id: DOC_USER_ID,
      course_id: USER_COURSE_ID,
      lesson: { generated: true, count: 1 },
      flashcards: { generated: false, count: 0 },
      exam: { generated: false, count: 0 },
      review_summary: { generated: false, count: 0 },
      mind_map: { generated: false, count: 0 },
      active_job_id: null,
      latest_job: { id: "job-1", status: "succeeded", type: "lesson", created_at: "2026-12-01T00:00:00.000Z" },
      progress: { status: "completed" },
    })),
  } as unknown as GenerationContentStatusService;

  const entitlementService = {
    createAccessSnapshot: vi.fn(async () => ({})),
    checkAccess: vi.fn(async (_actor: Actor, input: { resourceType: string }) => {
      if (input.resourceType === "module") {
        return {
          granted: options?.moduleAccessGranted ?? false,
          reason: options?.moduleAccessReason ?? "locked",
          expiresAt: null,
          availablePurchaseOptions: [],
        };
      }
      return {
        granted: accessGranted,
        reason: accessReason,
        expiresAt: null,
        availablePurchaseOptions: [],
      };
    }),
  } as unknown as EntitlementService;

  const coursePublicationStore = options?.withPublicationSnapshot
    ? ({
        findPublishedByCourse: vi.fn(async (cId: CourseId) =>
          cId === COURSE_A_ID
            ? {
                id: "pub-1",
                courseId: COURSE_A_ID,
                status: "published",
                deletedAt: null,
                snapshot: {
                  title: "نسخه منتشرشده فارماکولوژی",
                  chapters: [
                    {
                      id: MOD_A1_ID,
                      title: "فصل اول (اسنپ‌شات منتشرشده)",
                      documentId: DOC_A1_ID,
                      lessons: [
                        {
                          id: "50000000-0000-4000-8000-000000000001",
                          title: "جلسه اسنپ‌شات ۱",
                          contentMarkdown: "SNAPSHOT_LESSON_ONE",
                          sortOrder: 0,
                          estimatedMinutes: 15,
                        },
                      ],
                    },
                  ],
                },
              }
            : undefined,
        ),
      } as unknown as CoursePublicationStore)
    : undefined;

  const service = new PackExportService({
    contentStatusService,
    documentStore,
    generatedContentStore,
    courseStore,
    coursePublicationStore,
    moduleStore,
    lessonStore,
    flashcardStore,
    quizStore,
    quizQuestionStore,
    entitlementService,
    systemOrganizationId: SYSTEM_ORG_ID,
  });

  return { service, entitlementService, generatedContents };
}

describe("PackExportService - Official Course Module Standard Pack", () => {
  it("exports all published sessions, flashcards, published quizzes, accepted summary and mind map for an entitled student", async () => {
    const { service } = buildFixture();
    const res = await service.exportOfficialModuleStandardPack({
      actor: studentActor,
      courseId: COURSE_A_ID,
      moduleId: MOD_A1_ID,
    });

    expect(res.packId).toBe(`official-course-${COURSE_A_ID}-module-${MOD_A1_ID}`);
    expect(res.includedSections).toEqual([
      "lesson",
      "flashcard",
      "quiz",
      "review_summary",
      "mind_map",
    ]);

    const pack = extractEmbeddedPackData(res.html);
    expect(pack.availableSections).toEqual([
      "lesson",
      "flashcards",
      "quiz",
      "review_summary",
      "mind_map",
    ]);
    // Both published sessions ordered by sortOrder; draft session excluded
    expect(pack.lesson.sessions.map((s: any) => s.title)).toEqual([
      "جلسه اول: جذب دارو",
      "جلسه دوم: توزیع دارو",
    ]);
    // Flashcards strictly scoped to module published lessons / document
    expect(pack.flashcards).toHaveLength(2);
    // Quiz includes published module quiz question (excluding draft-lesson Q) + session-2 question from comprehensive quiz
    expect(pack.quiz.questions).toHaveLength(2);
    expect(pack.reviewSummary.title).toBe("خلاصه مرور رسمی فصل اول");
    expect(pack.mindMapHtml).toContain("اصول فارماکولوژی");

    // Zero leakage of drafts, other modules, other courses, or private admin filenames
    expect(res.html).not.toContain("SECRET_DRAFT_LESSON_CONTENT");
    expect(res.html).not.toContain("DRAFT_LESSON_FLASHCARD");
    expect(res.html).not.toContain("OTHER_COURSE_FLASHCARD");
    expect(res.html).not.toContain("DRAFT_QUIZ_QUESTION_SECRET");
    expect(res.html).not.toContain("QUESTION_ON_DRAFT_LESSON");
    expect(res.html).not.toContain("MODULE_2_QUESTION_SHOULD_NOT_LEAK");
    expect(res.html).not.toContain("SECRET_DRAFT_SUMMARY_BODY");
    expect(res.html).not.toContain("ADMIN_PRIVATE_SOURCE_FILE.pdf");
    // Offline standalone HTML check
    expect(res.html).toContain("<!DOCTYPE html>");
    expect(res.html).not.toMatch(/<script[^>]+src="https?:/i);
  });

  it("denies students without valid Entitlement access", async () => {
    const { service } = buildFixture({
      accessGranted: false,
      accessReason: "locked",
    });
    await expect(
      service.exportOfficialModuleStandardPack({
        actor: studentActor,
        courseId: COURSE_A_ID,
        moduleId: MOD_A1_ID,
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("denies students who only have free_preview access", async () => {
    const { service } = buildFixture({
      accessGranted: true,
      accessReason: "free_preview",
      moduleAccessGranted: true,
      moduleAccessReason: "free_preview",
    });
    await expect(
      service.exportOfficialModuleStandardPack({
        actor: studentActor,
        courseId: COURSE_A_ID,
        moduleId: MOD_A1_ID,
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("rejects cross-course module lookup, unpublished official courses, and non-official courses", async () => {
    const { service } = buildFixture();

    await expect(
      service.exportOfficialModuleStandardPack({
        actor: studentActor,
        courseId: COURSE_A_ID,
        moduleId: MOD_B1_ID,
      }),
    ).rejects.toMatchObject({ code: "not_found" });

    await expect(
      service.exportOfficialModuleStandardPack({
        actor: studentActor,
        courseId: DRAFT_COURSE_ID,
        moduleId: MOD_A1_ID,
      }),
    ).rejects.toMatchObject({ code: "not_found" });

    await expect(
      service.exportOfficialModuleStandardPack({
        actor: studentActor,
        courseId: USER_COURSE_ID,
        moduleId: MOD_A1_ID,
      }),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("omits missing or draft-only sections cleanly without failing export", async () => {
    const { service } = buildFixture();
    const status = await service.getOfficialModulePackStatus({
      actor: studentActor,
      courseId: COURSE_A_ID,
      moduleId: MOD_A2_ID,
    });
    expect(status.availableSections).toEqual(["lesson", "quiz"]);

    const res = await service.exportOfficialModuleStandardPack({
      actor: studentActor,
      courseId: COURSE_A_ID,
      moduleId: MOD_A2_ID,
    });
    expect(res.includedSections).toEqual(["lesson", "quiz"]);
    expect(res.html).not.toContain("UNACCEPTED_MOD2_SUMMARY");
    const pack = extractEmbeddedPackData(res.html);
    expect(pack.flashcards).toBeNull();
    expect(pack.quiz.questions).toHaveLength(1);
    expect(pack.reviewSummary).toBeNull();
    expect(pack.mindMapHtml).toBeNull();

    // Also verify selecting only a missing section fails cleanly with bad_request
    await expect(
      service.exportOfficialModuleStandardPack({
        actor: studentActor,
        courseId: COURSE_A_ID,
        moduleId: MOD_A2_ID,
        requestedTypes: ["flashcard", "review_summary", "mind_map"],
      }),
    ).rejects.toMatchObject({ code: "bad_request" });
  });

  it("works when module has no documentId (omits doc-bound summary/mind map cleanly)", async () => {
    const { service } = buildFixture({ modA1DocumentId: null });
    const res = await service.exportOfficialModuleStandardPack({
      actor: studentActor,
      courseId: COURSE_A_ID,
      moduleId: MOD_A1_ID,
    });
    expect(res.includedSections).toEqual(["lesson", "flashcard", "quiz"]);
    const pack = extractEmbeddedPackData(res.html);
    expect(pack.reviewSummary).toBeNull();
    expect(pack.mindMapHtml).toBeNull();
    expect(pack.lesson.sessions).toHaveLength(2);
  });

  it("prefers published course publication snapshot when present", async () => {
    const { service } = buildFixture({ withPublicationSnapshot: true });
    const res = await service.exportOfficialModuleStandardPack({
      actor: studentActor,
      courseId: COURSE_A_ID,
      moduleId: MOD_A1_ID,
    });
    const pack = extractEmbeddedPackData(res.html);
    expect(pack.lesson.sessions).toHaveLength(1);
    expect(pack.lesson.sessions[0].title).toBe("جلسه اسنپ‌شات ۱");
    expect(res.html).toContain("SNAPSHOT_LESSON_ONE");
  });

  it("preserves existing personal Standard Pack export path without regression", async () => {
    const { service } = buildFixture();
    // Add personal draft for lesson fallback in existing personal path
    const docContents: GeneratedContentRecord[] = [
      {
        id: "91000000-0000-4000-8000-000000000001" as GeneratedContentId,
        organizationId: USER_ORG_ID,
        documentId: DOC_USER_ID,
        courseId: USER_COURSE_ID,
        type: "lesson",
        status: "draft",
        payload: {
          title: "درسنامه شخصی",
          contentMarkdown: "## محتوای شخصی",
        } as any,
        promptVersion: "v1",
        model: "test",
        tokenUsage: null,
        generationKey: null,
        acceptedAt: null,
        acceptedBy: null,
        reviewedBy: null,
        reviewedAt: null,
        reviewReason: null,
        editedBy: null,
        editedAt: null,
        previousPayload: null,
        materializedLessonId: null,
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-01T00:00:00.000Z",
        deletedAt: null,
      },
    ];
    (service as any).deps.generatedContentStore.listByDocument = vi.fn(
      async (docId: DocumentId) =>
        docId === DOC_USER_ID ? docContents : [],
    );

    const personal = await service.exportPersonalStandardPack({
      actor: studentActor,
      organizationId: USER_ORG_ID,
      documentId: DOC_USER_ID,
    });
    expect(personal.includedSections).toEqual(["lesson"]);
    expect(personal.html).toContain("محتوای شخصی");

    // Ownership still enforced for personal export
    await expect(
      service.exportPersonalStandardPack({
        actor: otherStudentActor,
        organizationId: USER_ORG_ID,
        documentId: DOC_USER_ID,
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("excludes flashcards with draft or other-module lessonId even when documentId matches, while keeping doc-only and published-lesson cards", async () => {
    const { service } = buildFixture();
    const extraCards: FlashcardRecord[] = [
      {
        id: "60000000-0000-4000-8000-000000000010" as FlashcardId,
        organizationId: SYSTEM_ORG_ID,
        courseId: COURSE_A_ID,
        documentId: DOC_A1_ID,
        generatedContentId: null,
        lessonId: null,
        question: "DOC_ONLY_VALID_CARD",
        answer: "VALID_ANSWER",
        explanation: null,
        cardType: "definition",
        difficulty: "easy",
        dueAt: "2026-12-01T00:00:00.000Z",
        intervalDays: 0,
        easeFactor: 2.5,
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-01T00:00:00.000Z",
        deletedAt: null,
      },
      {
        id: "60000000-0000-4000-8000-000000000011" as FlashcardId,
        organizationId: SYSTEM_ORG_ID,
        courseId: COURSE_A_ID,
        documentId: DOC_A1_ID,
        generatedContentId: null,
        lessonId: "50000000-0000-4000-8000-000000000003" as LessonId, // draft lesson in same module
        question: "SAME_DOC_DRAFT_LESSON_CARD",
        answer: "MUST_NOT_LEAK",
        explanation: null,
        cardType: "definition",
        difficulty: "medium",
        dueAt: "2026-12-01T00:00:00.000Z",
        intervalDays: 0,
        easeFactor: 2.5,
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-01T00:00:00.000Z",
        deletedAt: null,
      },
      {
        id: "60000000-0000-4000-8000-000000000012" as FlashcardId,
        organizationId: SYSTEM_ORG_ID,
        courseId: COURSE_A_ID,
        documentId: DOC_A1_ID,
        generatedContentId: null,
        lessonId: "50000000-0000-4000-8000-000000000004" as LessonId, // lesson in module 2
        question: "SAME_DOC_OTHER_MODULE_LESSON_CARD",
        answer: "MUST_NOT_LEAK",
        explanation: null,
        cardType: "definition",
        difficulty: "medium",
        dueAt: "2026-12-01T00:00:00.000Z",
        intervalDays: 0,
        easeFactor: 2.5,
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-01T00:00:00.000Z",
        deletedAt: null,
      },
    ];
    const origListByCourse = (service as any).deps.flashcardStore.listByCourse;
    (service as any).deps.flashcardStore.listByCourse = vi.fn(
      async (courseId: CourseId, orgId: OrganizationId) => [
        ...(await origListByCourse(courseId, orgId)),
        ...extraCards.filter((c) => c.courseId === courseId),
      ],
    );

    const res = await service.exportOfficialModuleStandardPack({
      actor: studentActor,
      courseId: COURSE_A_ID,
      moduleId: MOD_A1_ID,
    });

    expect(res.html).toContain("DOC_ONLY_VALID_CARD");
    expect(res.html).toContain("فراهمی زیستی چیست؟");
    expect(res.html).toContain("حجم توزیع چیست؟");
    expect(res.html).not.toContain("SAME_DOC_DRAFT_LESSON_CARD");
    expect(res.html).not.toContain("SAME_DOC_OTHER_MODULE_LESSON_CARD");
    expect(res.html).not.toContain("DRAFT_LESSON_FLASHCARD");
  });

  it("validates module belongs to course before calling EntitlementService.checkAccess", async () => {
    const { service, entitlementService } = buildFixture();
    await expect(
      service.exportOfficialModuleStandardPack({
        actor: studentActor,
        courseId: COURSE_A_ID,
        moduleId: MOD_B1_ID,
      }),
    ).rejects.toMatchObject({ code: "not_found" });

    expect(entitlementService.checkAccess).not.toHaveBeenCalled();
  });

  it("uses snapshot documentId instead of diverged live module documentId for summary and mind map", async () => {
    const { service, generatedContents } = buildFixture({
      withPublicationSnapshot: true,
    });

    // Diverge live module's documentId to DOC_A2_ID and add accepted summary/mind_map on DOC_A2_ID
    (service as any).deps.moduleStore.findById = vi.fn(async (id: string) =>
      id === MOD_A1_ID
        ? {
            id: MOD_A1_ID,
            courseId: COURSE_A_ID,
            documentId: DOC_A2_ID,
            title: "Live Modified Module",
            description: null,
            sortOrder: 0,
            createdAt: "2026-12-01T00:00:00.000Z",
            updatedAt: "2026-12-10T00:00:00.000Z",
            deletedAt: null,
          }
        : undefined,
    );
    generatedContents.push({
      id: "90000000-0000-4000-8000-000000000099" as GeneratedContentId,
      organizationId: SYSTEM_ORG_ID,
      documentId: DOC_A2_ID,
      courseId: COURSE_A_ID,
      type: "review_summary",
      status: "accepted",
      payload: {
        title: "WRONG_LIVE_DOC_SUMMARY",
        estimatedReadingMinutes: 2,
        overview: "WRONG_LIVE_DOC_OVERVIEW",
        sections: [],
        finalTakeaways: [],
      } as any,
      promptVersion: "v1",
      model: "test",
      tokenUsage: null,
      generationKey: null,
      acceptedAt: "2026-12-10T00:00:00.000Z",
      acceptedBy: OTHER_USER_ID,
      reviewedBy: null,
      reviewedAt: null,
      reviewReason: null,
      editedBy: null,
      editedAt: null,
      previousPayload: null,
      materializedLessonId: null,
      createdAt: "2026-12-10T00:00:00.000Z",
      updatedAt: "2026-12-10T00:00:00.000Z",
      deletedAt: null,
    });

    const res = await service.exportOfficialModuleStandardPack({
      actor: studentActor,
      courseId: COURSE_A_ID,
      moduleId: MOD_A1_ID,
    });
    expect(res.html).toContain("خلاصه مرور رسمی فصل اول");
    expect(res.html).toContain("اصول فارماکولوژی");
    expect(res.html).not.toContain("WRONG_LIVE_DOC_SUMMARY");
    expect(res.html).not.toContain("WRONG_LIVE_DOC_OVERVIEW");
  });

  it("never falls back to liveMod.documentId when snapshot chapter documentId is explicitly null", async () => {
    const { service, generatedContents } = buildFixture();
    // Snapshot explicitly has documentId: null; live module has DOC_A2_ID with accepted summary/mind_map
    generatedContents.push({
      id: "90000000-0000-4000-8000-000000000097" as GeneratedContentId,
      organizationId: SYSTEM_ORG_ID,
      documentId: DOC_A2_ID,
      courseId: COURSE_A_ID,
      type: "review_summary",
      status: "accepted",
      payload: {
        title: "LIVE_DOC_SUMMARY_MUST_NOT_LEAK",
        estimatedReadingMinutes: 2,
        overview: "LIVE_DOC_OVERVIEW_MUST_NOT_LEAK",
        sections: [],
        finalTakeaways: [],
      } as any,
      promptVersion: "v1",
      model: "test",
      tokenUsage: null,
      generationKey: null,
      acceptedAt: "2026-12-10T00:00:00.000Z",
      acceptedBy: OTHER_USER_ID,
      reviewedBy: null,
      reviewedAt: null,
      reviewReason: null,
      editedBy: null,
      editedAt: null,
      previousPayload: null,
      materializedLessonId: null,
      createdAt: "2026-12-10T00:00:00.000Z",
      updatedAt: "2026-12-10T00:00:00.000Z",
      deletedAt: null,
    });
    (service as any).deps.moduleStore.findById = vi.fn(async (id: string) =>
      id === MOD_A1_ID
        ? {
            id: MOD_A1_ID,
            courseId: COURSE_A_ID,
            documentId: DOC_A2_ID,
            title: "Live Module",
            description: null,
            sortOrder: 0,
            createdAt: "2026-12-01T00:00:00.000Z",
            updatedAt: "2026-12-10T00:00:00.000Z",
            deletedAt: null,
          }
        : undefined,
    );
    (service as any).deps.coursePublicationStore = {
      findPublishedByCourse: vi.fn(async () => ({
        id: "pub-null-doc",
        courseId: COURSE_A_ID,
        status: "published",
        deletedAt: null,
        snapshot: {
          title: "Snapshot Null Doc",
          chapters: [
            {
              id: MOD_A1_ID,
              title: "فصل بدون سند در اسنپ‌شات",
              documentId: null,
              lessons: [
                {
                  id: "50000000-0000-4000-8000-000000000001",
                  title: "جلسه اول",
                  contentMarkdown: "SNAP_LESSON_BODY",
                  sortOrder: 0,
                  estimatedMinutes: 10,
                },
              ],
            },
          ],
        },
      })),
    } as unknown as CoursePublicationStore;

    const res = await service.exportOfficialModuleStandardPack({
      actor: studentActor,
      courseId: COURSE_A_ID,
      moduleId: MOD_A1_ID,
    });
    expect(res.includedSections).toEqual(["lesson", "flashcard", "quiz"]);
    expect(res.html).toContain("SNAP_LESSON_BODY");
    expect(res.html).not.toContain("LIVE_DOC_SUMMARY_MUST_NOT_LEAK");
    expect(res.html).not.toContain("خلاصه مرور رسمی فصل اول");
    expect((service as any).deps.moduleStore.findById).not.toHaveBeenCalled();
  });

  it("never falls back to liveMod.documentId when snapshot chapter omits documentId key entirely", async () => {
    const { service } = buildFixture();
    (service as any).deps.moduleStore.findById = vi.fn(async () => ({
      id: MOD_A1_ID,
      courseId: COURSE_A_ID,
      documentId: DOC_A1_ID,
      title: "Live Module With Doc",
      description: null,
      sortOrder: 0,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-10T00:00:00.000Z",
      deletedAt: null,
    }));
    (service as any).deps.coursePublicationStore = {
      findPublishedByCourse: vi.fn(async () => ({
        id: "pub-missing-doc-key",
        courseId: COURSE_A_ID,
        status: "published",
        deletedAt: null,
        snapshot: {
          title: "Legacy Snapshot Without Doc Key",
          chapters: [
            {
              id: MOD_A1_ID,
              title: "فصل اسنپ‌شات قدیمی",
              // documentId key intentionally omitted
              lessons: [
                {
                  id: "50000000-0000-4000-8000-000000000001",
                  title: "جلسه اول",
                  contentMarkdown: "LEGACY_SNAP_LESSON",
                  sortOrder: 0,
                  estimatedMinutes: 10,
                },
              ],
            },
          ],
        },
      })),
    } as unknown as CoursePublicationStore;

    const res = await service.exportOfficialModuleStandardPack({
      actor: studentActor,
      courseId: COURSE_A_ID,
      moduleId: MOD_A1_ID,
    });
    expect(res.includedSections).toEqual(["lesson", "flashcard", "quiz"]);
    expect(res.html).toContain("LEGACY_SNAP_LESSON");
    expect(res.html).not.toContain("خلاصه مرور رسمی فصل اول");
    expect(res.html).not.toContain("اصول فارماکولوژی");
    expect((service as any).deps.moduleStore.findById).not.toHaveBeenCalled();
  });
});
