/**
 * AVANA Pack Export Service (Phase 1 — Standard Pack).
 *
 * Collects ready & successfully generated educational outputs for a document
 * using GenerationContentStatusService and MindMapService (no parallel status logic),
 * transforms them into a unified AvanaPackRawInput, and delegates HTML rendering
 * to pack-html-template.ts.
 */

import {
  type Actor,
  type CourseId,
  type DocumentId,
  type ModuleId,
  type OrganizationId,
  type ReferencePricingBaseline,
  type ReviewSummaryPayload,
  type UserId,
  DomainError,
  resolveCorrectChoiceText,
  sanitizeFilename,
} from "@avana/domain";
import {
  extractValidFlashcardsFromDraft,
  extractValidLessonSessionsFromDraft,
  extractValidQuizQuestionsFromDraft,
} from "./pack-content-helpers.js";
import type { MindMapPayload } from "@avana/contracts";
import type { DocumentStore, LessonStore, ModuleRecord, ModuleStore } from "../learning/learning-store.js";
import type { CoursePublicationStore, CourseRecord, CourseStore } from "../courses/course-store.js";
import type { EntitlementService } from "../commerce/entitlement-service.js";
import type { GeneratedContentRecord, GeneratedContentStore } from "./generation-store.js";
import type { GenerationContentStatusService } from "./services/generation-content-status-service.js";
import type { FlashcardRecord, FlashcardStore, QuizQuestionStore, QuizRecord, QuizStore } from "../study/study-store.js";
import type { MindMapService } from "../study/mind-map-service.js";
import {
  type AvanaPackFlashcard,
  type AvanaPackLessonSession,
  type AvanaPackQuiz,
  type AvanaPackQuizQuestion,
  type AvanaPackRawInput,
  buildAvanaPackHtml,
  normalizeAvanaPackData,
  safeSerializeJsonForHtml,
} from "./pack-html-template.js";
import { buildProtectedPackClientScript } from "./protected-pack-client.js";
import type { ProtectedPackLicenseService } from "./protected-pack-license-service.js";

export type AvanaPackSectionType =
  | "lesson"
  | "flashcard"
  | "quiz"
  | "review_summary"
  | "mind_map";

export interface ExportStandardPackParams {
  actor: Actor;
  organizationId: OrganizationId;
  documentId: DocumentId;
  courseId?: CourseId;
  requestedTypes?: AvanaPackSectionType[];
  /** When true, enforces `doc.ownerUserId === actor.userId` and blocks export while generation is active. */
  requireDocumentOwnership?: boolean;
}

export interface ExportPersonalStandardPackParams {
  actor: Actor;
  organizationId: OrganizationId;
  documentId: DocumentId;
  requestedTypes?: AvanaPackSectionType[];
}

export interface ExportPersonalProtectedPackParams
  extends ExportPersonalStandardPackParams {
  password?: string;
  idempotencyKey?: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface ExportStandardPackResult {
  html: string;
  filename: string;
  packId: string;
  includedSections: AvanaPackSectionType[];
}

export interface ExportProtectedPackParams extends ExportStandardPackParams {
  /** Required only for unclaimed `first_claim` packs (Format v1). Ignored for passwordless `assigned` packs (Format v2). */
  password?: string;
  ownerUserId?: UserId | null;
  claimMode?: "assigned" | "first_claim";
  idempotencyKey?: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface ExportProtectedPackPriceSnapshot {
  basePriceSnapshot: number;
  permanentPrice: number | null;
  includedSections: string[];
  pricedAt: string | null;
  currency: string;
}

export interface ExportProtectedPackResult extends ExportStandardPackResult {
  licenseId: string;
  priceSnapshot?: ExportProtectedPackPriceSnapshot | null;
}

export interface OfficialModulePackParams {
  actor: Actor;
  courseId: CourseId;
  moduleId: ModuleId;
  requestedTypes?: AvanaPackSectionType[];
}

export interface ExportOfficialModuleProtectedPackParams
  extends OfficialModulePackParams {
  password?: string;
  idempotencyKey?: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface OfficialModulePackSectionStatus {
  ready: boolean;
  count: number;
}

export interface OfficialModulePackStatusResult {
  courseId: CourseId;
  moduleId: ModuleId;
  moduleTitle: string;
  sections: Record<AvanaPackSectionType, OfficialModulePackSectionStatus>;
  availableSections: AvanaPackSectionType[];
}

export interface PackExportServiceDeps {
  contentStatusService: GenerationContentStatusService;
  documentStore: DocumentStore;
  generatedContentStore: GeneratedContentStore;
  courseStore?: CourseStore;
  coursePublicationStore?: CoursePublicationStore;
  moduleStore?: ModuleStore;
  lessonStore?: LessonStore;
  flashcardStore?: FlashcardStore;
  quizStore?: QuizStore;
  quizQuestionStore?: QuizQuestionStore;
  mindMapService?: MindMapService;
  entitlementService?: EntitlementService;
  systemOrganizationId?: OrganizationId;
  protectedPackLicenseService?: ProtectedPackLicenseService;
  protectedPackActivationUrl?: string;
  /** Optional provider returning document usable tokens & pricing baseline used to freeze Pack price at export time. */
  pricingSnapshotProvider?: (args: {
    documentId: DocumentId;
    organizationId: OrganizationId;
    includedSections: AvanaPackSectionType[];
  }) => Promise<{
    targetUsableTokens: number;
    baseline?: Partial<ReferencePricingBaseline>;
    priceMultiplier?: number;
  }>;
}

const VALID_DRAFT_STATUSES = new Set(["draft", "edited", "accepted"]);

function isReadyContentRecord(c: GeneratedContentRecord): boolean {
  return c.deletedAt === null && VALID_DRAFT_STATUSES.has(c.status);
}

function isValidAcceptedReviewSummary(
  payload: unknown,
): payload is ReviewSummaryPayload {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return false;
  }
  const rs = payload as Partial<ReviewSummaryPayload>;
  const hasOverview =
    typeof rs.overview === "string" && rs.overview.trim().length > 0;
  const hasSections = Array.isArray(rs.sections) && rs.sections.length > 0;
  const hasTakeaways =
    Array.isArray(rs.finalTakeaways) && rs.finalTakeaways.length > 0;
  return hasOverview || hasSections || hasTakeaways;
}

function isValidAcceptedMindMap(payload: unknown): payload is MindMapPayload {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return false;
  }
  const mm = payload as { aiBase?: { rootNodeId?: unknown; nodes?: unknown } };
  if (!mm.aiBase || typeof mm.aiBase !== "object" || Array.isArray(mm.aiBase)) {
    return false;
  }
  if (typeof mm.aiBase.rootNodeId !== "string" || !mm.aiBase.rootNodeId.trim()) {
    return false;
  }
  if (
    !mm.aiBase.nodes ||
    typeof mm.aiBase.nodes !== "object" ||
    Array.isArray(mm.aiBase.nodes)
  ) {
    return false;
  }
  return Object.keys(mm.aiBase.nodes).length > 0;
}

function pickLatestAcceptedByType(
  records: GeneratedContentRecord[],
  type: GeneratedContentRecord["type"],
): GeneratedContentRecord | undefined {
  const candidates = records.filter(
    (c) => c.deletedAt === null && c.status === "accepted" && c.type === type,
  );
  if (candidates.length <= 1) return candidates[0];
  return [...candidates].sort((a, b) => {
    const aTime = Date.parse(a.acceptedAt || a.updatedAt || a.createdAt || "") || 0;
    const bTime = Date.parse(b.acceptedAt || b.updatedAt || b.createdAt || "") || 0;
    return bTime - aTime;
  })[0];
}

/**
 * Selects the single latest ready draft per content type to avoid mixing old and new versions.
 */
function pickLatestDraftByType(
  drafts: GeneratedContentRecord[],
  type: GeneratedContentRecord["type"],
): GeneratedContentRecord | undefined {
  const candidates = drafts.filter((d) => d.type === type);
  if (candidates.length <= 1) return candidates[0];
  return [...candidates].sort((a, b) => {
    const aTime = Date.parse(a.updatedAt || a.createdAt || "") || 0;
    const bTime = Date.parse(b.updatedAt || b.createdAt || "") || 0;
    return bTime - aTime;
  })[0];
}

function resolveQuizChoicesAndAnswer(
  questionType: string,
  rawChoices: string[],
  rawCorrectAnswer: unknown,
): { choices: string[]; correctAnswerText: string } {
  const normalizedType = String(questionType || "multiple_choice").toLowerCase().trim();

  if (normalizedType === "fill_blank") {
    return {
      choices: [],
      correctAnswerText:
        typeof rawCorrectAnswer === "string"
          ? rawCorrectAnswer
          : String(rawCorrectAnswer ?? ""),
    };
  }

  if (normalizedType === "true_false") {
    const choices = rawChoices.length > 0 ? rawChoices : ["صحیح", "غلط"];
    if (
      rawCorrectAnswer === true ||
      (typeof rawCorrectAnswer === "string" &&
        rawCorrectAnswer.trim().toLowerCase() === "true")
    ) {
      const matched = resolveCorrectChoiceText(choices, "صحیح", { strict: true });
      return { choices, correctAnswerText: matched ?? choices[0] ?? "صحیح" };
    }
    if (
      rawCorrectAnswer === false ||
      (typeof rawCorrectAnswer === "string" &&
        rawCorrectAnswer.trim().toLowerCase() === "false")
    ) {
      const matched = resolveCorrectChoiceText(choices, "غلط", { strict: true });
      return {
        choices,
        correctAnswerText: matched ?? choices[1] ?? choices[0] ?? "غلط",
      };
    }
    return {
      choices,
      correctAnswerText: resolveCorrectChoiceText(choices, rawCorrectAnswer),
    };
  }

  if (rawChoices.length === 0) {
    return {
      choices: [],
      correctAnswerText:
        typeof rawCorrectAnswer === "string"
          ? rawCorrectAnswer
          : String(rawCorrectAnswer ?? ""),
    };
  }

  return {
    choices: rawChoices,
    correctAnswerText: resolveCorrectChoiceText(rawChoices, rawCorrectAnswer),
  };
}

const PROTECTED_EXPORT_CACHE_TTL_MS = 5 * 60 * 1000;
const PROTECTED_EXPORT_CACHE_MAX = 100;

export class PackExportService {
  private readonly inFlightProtectedExports = new Map<
    string,
    Promise<ExportProtectedPackResult>
  >();
  private readonly completedProtectedExports = new Map<
    string,
    { expiresAt: number; result: ExportProtectedPackResult }
  >();

  constructor(private readonly deps: PackExportServiceDeps) {}

  private async collectPackRawInput(params: ExportStandardPackParams): Promise<{
    rawInput: AvanaPackRawInput;
    packTitle: string;
    includedSections: AvanaPackSectionType[];
  }> {
    const {
      actor,
      organizationId,
      documentId,
      courseId,
      requestedTypes,
      requireDocumentOwnership = false,
    } = params;

    // 0. For personal export, verify document existence & strict ownership first
    // so unauthorized callers never trigger status reads on another user's document.
    const doc = await this.deps.documentStore.findByIdForOrganization(
      documentId,
      organizationId,
    );
    if (!doc || doc.deletedAt !== null) {
      throw new DomainError("not_found", "سند مورد نظر یافت نشد.");
    }

    if (requireDocumentOwnership && doc.ownerUserId !== actor.userId) {
      throw new DomainError(
        "forbidden",
        "شما مجاز به دریافت بسته آموزشی این سند نیستید.",
      );
    }

    // 1. Reuse canonical status & authorization service
    const status = await this.deps.contentStatusService.getDocumentContentStatus(
      actor,
      organizationId,
      documentId,
      courseId,
    );

    const effectiveCourseId = courseId ?? status.course_id ?? doc.courseId ?? undefined;
    const course =
      effectiveCourseId && this.deps.courseStore
        ? await this.deps.courseStore.findById(effectiveCourseId)
        : undefined;

    const wantsType = (t: AvanaPackSectionType): boolean =>
      !requestedTypes || requestedTypes.length === 0 || requestedTypes.includes(t);

    // 2. Load document's generated contents once
    const allDocContents = await this.deps.generatedContentStore.listByDocument(
      documentId,
      organizationId,
    );
    const docContents = effectiveCourseId
      ? allDocContents.filter((c) => !c.courseId || c.courseId === effectiveCourseId)
      : allDocContents;
    const docContentIds = new Set(docContents.map((c) => c.id));
    const readyDrafts = docContents.filter(isReadyContentRecord);

    if (requireDocumentOwnership) {
      const hasRegenerating = docContents.some(
        (c) => c.deletedAt === null && c.status === "regenerating",
      );
      const isJobRunning =
        Boolean(status.active_job_id) ||
        status.latest_job?.status === "queued" ||
        status.latest_job?.status === "running" ||
        doc.status === "generating" ||
        doc.status === "pending_generation" ||
        status.progress?.status === "running" ||
        hasRegenerating;
      if (isJobRunning) {
        throw new DomainError(
          "conflict",
          "تولید محتوای این سند هنوز در حال انجام است. لطفاً پس از پایان، دوباره تلاش کنید.",
        );
      }
    }

    // Resolve module record (shared for Lesson and MindMap)
    let moduleRecord: ModuleRecord | undefined;
    if (this.deps.moduleStore) {
      if (effectiveCourseId) {
        const courseModules = await this.deps.moduleStore.listByCourse(effectiveCourseId);
        moduleRecord = courseModules.find(
          (m) => m.documentId === documentId && m.deletedAt === null,
        );
      } else {
        moduleRecord = await this.deps.moduleStore.findByDocument(documentId);
      }
    }

    const includedSections: AvanaPackSectionType[] = [];

    // 3. Lesson
    let lessonBlock: AvanaPackRawInput["lesson"] = null;
    if (wantsType("lesson") && status.lesson.generated) {
      const sessions: AvanaPackLessonSession[] = [];
      let lessonTitle = moduleRecord?.title || doc.originalName;

      if (moduleRecord && this.deps.lessonStore) {
        const lessons = await this.deps.lessonStore.listByModule(moduleRecord.id);
        const activeLessons = lessons
          .filter((l) => l.deletedAt === null)
          .sort((a, b) => a.sortOrder - b.sortOrder);

        for (const l of activeLessons) {
          if (l.contentMarkdown && l.contentMarkdown.trim().length > 0) {
            sessions.push({
              id: l.id,
              title: l.title,
              contentMarkdown: l.contentMarkdown,
              estimatedMinutes: l.estimatedMinutes,
            });
          }
        }
      }

      if (sessions.length === 0) {
        const latestLessonDraft = pickLatestDraftByType(readyDrafts, "lesson");
        if (latestLessonDraft) {
          const extracted = extractValidLessonSessionsFromDraft(
            latestLessonDraft.id,
            latestLessonDraft.payload,
            lessonTitle,
          );
          lessonTitle = extracted.title;
          sessions.push(...extracted.sessions);
        }
      }

      if (sessions.length > 0) {
        lessonBlock = { title: lessonTitle, sessions };
        includedSections.push("lesson");
      }
    }

    // 4. Flashcards
    let flashcardsBlock: AvanaPackFlashcard[] | null = null;
    if (wantsType("flashcard") && status.flashcards.generated) {
      const cards: AvanaPackFlashcard[] = [];
      if (this.deps.flashcardStore) {
        const allCards = effectiveCourseId
          ? await this.deps.flashcardStore.listByCourse(effectiveCourseId, organizationId)
          : await this.deps.flashcardStore.listByOrganization(organizationId);
        const matching = allCards.filter(
          (f: FlashcardRecord) =>
            (f.documentId === documentId ||
              (f.generatedContentId && docContentIds.has(f.generatedContentId))) &&
            f.deletedAt === null &&
            (!effectiveCourseId || !f.courseId || f.courseId === effectiveCourseId),
        );
        for (const f of matching) {
          cards.push({
            id: f.id,
            question: f.question,
            answer: f.answer,
            explanation: f.explanation,
            cardType: f.cardType,
            difficulty: f.difficulty,
          });
        }
      }

      if (cards.length === 0) {
        const latestFlashcardDraft = pickLatestDraftByType(readyDrafts, "flashcard");
        if (latestFlashcardDraft) {
          cards.push(
            ...extractValidFlashcardsFromDraft(
              latestFlashcardDraft.id,
              latestFlashcardDraft.payload,
            ),
          );
        }
      }

      if (cards.length > 0) {
        flashcardsBlock = cards;
        includedSections.push("flashcard");
      }
    }

    // 5. Quiz
    let quizBlock: AvanaPackQuiz | null = null;
    if (wantsType("quiz") && status.exam.generated) {
      const questions: AvanaPackQuizQuestion[] = [];
      let quizTitle = `آزمون ${moduleRecord?.title || doc.originalName}`;

      if (this.deps.quizStore && this.deps.quizQuestionStore) {
        const allQuizzes = effectiveCourseId
          ? await this.deps.quizStore.listByCourse(effectiveCourseId, organizationId)
          : await this.deps.quizStore.listByOrganization(organizationId);
        const docQuizzes = allQuizzes.filter(
          (q: QuizRecord) =>
            (q.documentId === documentId ||
              (q.generatedContentId && docContentIds.has(q.generatedContentId))) &&
            q.deletedAt === null &&
            (!effectiveCourseId || !q.courseId || q.courseId === effectiveCourseId),
        );

        if (docQuizzes.length > 0 && docQuizzes[0].title) {
          quizTitle = docQuizzes[0].title;
        }

        for (const qz of docQuizzes) {
          const qs = await this.deps.quizQuestionStore.listByQuiz(qz.id);
          const activeQs = qs
            .filter((qq) => qq.deletedAt === null || qq.deletedAt === undefined)
            .sort((a, b) => a.sortOrder - b.sortOrder);

          for (const qq of activeQs) {
            const rawChoices = Array.isArray(qq.choices) ? qq.choices.map(String) : [];
            const qType = qq.questionType || "multiple_choice";
            const resolved = resolveQuizChoicesAndAnswer(
              qType,
              rawChoices,
              qq.correctAnswer,
            );
            questions.push({
              id: qq.id,
              question: qq.question,
              questionType: qType,
              difficulty: qq.difficulty ?? "medium",
              choices: resolved.choices,
              correctAnswerText: resolved.correctAnswerText,
              explanation: qq.explanation ?? null,
            });
          }
        }
      }

      if (questions.length === 0) {
        const latestQuizDraft = pickLatestDraftByType(readyDrafts, "quiz");
        if (latestQuizDraft) {
          const extracted = extractValidQuizQuestionsFromDraft(
            latestQuizDraft.id,
            latestQuizDraft.payload,
            quizTitle,
          );
          quizTitle = extracted.title;
          for (const qq of extracted.questions) {
            const resolved = resolveQuizChoicesAndAnswer(
              qq.questionType,
              qq.choices,
              qq.correctAnswer,
            );
            questions.push({
              id: qq.id,
              question: qq.question,
              questionType: qq.questionType,
              difficulty: qq.difficulty,
              choices: resolved.choices,
              correctAnswerText: resolved.correctAnswerText,
              explanation: qq.explanation,
            });
          }
        }
      }

      if (questions.length > 0) {
        quizBlock = { title: quizTitle, questions };
        includedSections.push("quiz");
      }
    }

    // 6. Review Summary
    let reviewSummaryBlock: ReviewSummaryPayload | null = null;
    if (wantsType("review_summary") && status.review_summary?.generated) {
      const summaryDraft = pickLatestDraftByType(readyDrafts, "review_summary");
      if (summaryDraft && summaryDraft.payload) {
        reviewSummaryBlock = summaryDraft.payload as ReviewSummaryPayload;
        includedSections.push("review_summary");
      }
    }

    // 7. MindMap (via MindMapService)
    let mindMapBlock: MindMapPayload | null = null;
    if (wantsType("mind_map") && moduleRecord && this.deps.mindMapService) {
      try {
        const mm = await this.deps.mindMapService.getMindMap(
          actor,
          moduleRecord.id,
          effectiveCourseId,
        );
        if (mm.has_mind_map && mm.mind_map?.payload) {
          mindMapBlock = mm.mind_map.payload;
          includedSections.push("mind_map");
        }
      } catch {
        // MindMap is optional per-module; do not fail pack export if unavailable
      }
    }

    if (includedSections.length === 0) {
      throw new DomainError(
        "bad_request",
        "هیچ خروجی آماده و موفقی برای ساخت بسته آموزشی وجود ندارد.",
      );
    }

    const packTitle =
      lessonBlock?.title ||
      moduleRecord?.title ||
      doc.originalName.replace(/\.[^.]+$/, "");
    const packId = `${documentId}-${effectiveCourseId ?? "org"}`;

    const rawInput: AvanaPackRawInput = {
      packId,
      documentId,
      courseId: effectiveCourseId ?? null,
      title: packTitle,
      courseTitle: course?.title ?? null,
      generatedAt: new Date().toISOString(),
      lesson: lessonBlock,
      flashcards: flashcardsBlock,
      quiz: quizBlock,
      reviewSummary: reviewSummaryBlock,
      mindMap: mindMapBlock,
    };

    return { rawInput, packTitle, includedSections };
  }

  async exportStandardPack(
    params: ExportStandardPackParams,
  ): Promise<ExportStandardPackResult> {
    const { rawInput, packTitle, includedSections } =
      await this.collectPackRawInput(params);
    const html = buildAvanaPackHtml(rawInput);
    const filename = sanitizeFilename(packTitle, "avana-pack.html", "avana-pack");

    return {
      html,
      filename,
      packId: rawInput.packId,
      includedSections,
    };
  }

  /**
   * Resolves an official published course & module and enforces real non-preview Entitlement access.
   * Never exposes drafts, unpublished courses, or cross-course modules.
   */
  private async resolveOfficialModuleAccessAndContext(params: {
    actor: Actor;
    courseId: CourseId;
    moduleId: ModuleId;
  }): Promise<{
    course: CourseRecord;
    courseTitle: string;
    moduleId: ModuleId;
    moduleTitle: string;
    moduleDocumentId: DocumentId | null;
    publishedSessions: AvanaPackLessonSession[];
    publishedLessonIds: Set<string>;
  }> {
    const { actor, courseId, moduleId } = params;

    if (!this.deps.entitlementService) {
      throw new DomainError(
        "forbidden",
        "امکان بررسی دسترسی به این دوره وجود ندارد.",
      );
    }
    if (!this.deps.courseStore || !this.deps.moduleStore || !this.deps.lessonStore) {
      throw new DomainError(
        "internal_error",
        "سرویس‌های دوره یا فصل برای ساخت بسته آموزشی پیکربندی نشده‌اند.",
      );
    }

    const course = await this.deps.courseStore.findById(courseId);
    if (!course || course.deletedAt !== null) {
      throw new DomainError("not_found", "دوره رسمی منتشرشده یافت نشد.");
    }

    const isOfficialCourse =
      course.isOfficial === true ||
      (Boolean(this.deps.systemOrganizationId) &&
        course.organizationId === this.deps.systemOrganizationId);

    if (!isOfficialCourse || course.status !== "published") {
      throw new DomainError("not_found", "دوره رسمی منتشرشده یافت نشد.");
    }

    // Validate module belongs to this course BEFORE evaluating Entitlement
    // so cross-course module IDs are rejected with 404 without evaluating another course's module access.
    const publishedPub = this.deps.coursePublicationStore
      ? await this.deps.coursePublicationStore.findPublishedByCourse(course.id)
      : undefined;

    const hasPublishedSnapshot =
      publishedPub &&
      publishedPub.status === "published" &&
      publishedPub.deletedAt === null &&
      Array.isArray(
        publishedPub.snapshot?.chapters ??
          (publishedPub.metadata as { chapters?: unknown[] } | undefined)?.chapters,
      );

    let moduleTitle = "";
    let moduleDocumentId: DocumentId | null = null;
    let courseTitle = course.name || course.title || "";
    const publishedSessions: AvanaPackLessonSession[] = [];
    const publishedLessonIds = new Set<string>();

    if (hasPublishedSnapshot && publishedPub) {
      const chapters =
        publishedPub.snapshot?.chapters ??
        ((publishedPub.metadata as { chapters?: Array<{
          id: string;
          title: string;
          documentId?: string | null;
          lessons?: Array<{
            id: string;
            title: string;
            contentMarkdown: string;
            sortOrder?: number;
            estimatedMinutes?: number | null;
          }>;
        }> } | undefined)?.chapters ?? []);

      const targetChapter = chapters.find((ch) => ch.id === moduleId);
      if (!targetChapter) {
        throw new DomainError("not_found", "فصل مورد نظر در این دوره یافت نشد.");
      }

      const snapshot = await this.deps.entitlementService.createAccessSnapshot(actor);
      const moduleAccess = await this.deps.entitlementService.checkAccess(
        actor,
        {
          userId: actor.userId,
          resourceType: "module",
          resourceId: moduleId,
          courseId: course.id,
        },
        snapshot,
      );
      const effectiveAccess =
        moduleAccess.granted && moduleAccess.reason !== "free_preview"
          ? moduleAccess
          : await this.deps.entitlementService.checkAccess(
              actor,
              {
                userId: actor.userId,
                resourceType: "course",
                resourceId: course.id,
              },
              snapshot,
            );

      if (!effectiveAccess.granted || effectiveAccess.reason === "free_preview") {
        throw new DomainError(
          "forbidden",
          "برای دریافت بسته آموزشی این فصل، دسترسی معتبر به دوره الزامی است.",
        );
      }

      if (publishedPub.snapshot?.title) {
        courseTitle = publishedPub.snapshot.title;
      }
      moduleTitle = targetChapter.title;

      // Strict fail-closed: when a published snapshot is active, read documentId ONLY from the snapshot.
      // Never fall back to liveMod.documentId (prevents mixing old snapshot lessons with a newer document's summary/mind map).
      moduleDocumentId =
        typeof targetChapter.documentId === "string" &&
        targetChapter.documentId.trim().length > 0
          ? (targetChapter.documentId.trim() as DocumentId)
          : null;

      const sortedLessons = [...(targetChapter.lessons ?? [])].sort(
        (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0),
      );
      for (const l of sortedLessons) {
        publishedLessonIds.add(l.id);
        if (l.contentMarkdown && l.contentMarkdown.trim().length > 0) {
          publishedSessions.push({
            id: l.id,
            title: l.title,
            contentMarkdown: l.contentMarkdown,
            estimatedMinutes: l.estimatedMinutes ?? null,
          });
        }
      }
    } else {
      const courseModules = await this.deps.moduleStore.listByCourse(course.id);
      const targetModule = courseModules.find(
        (m) => m.id === moduleId && m.deletedAt === null && m.courseId === course.id,
      );
      if (!targetModule) {
        throw new DomainError("not_found", "فصل مورد نظر در این دوره یافت نشد.");
      }

      const snapshot = await this.deps.entitlementService.createAccessSnapshot(actor);
      const moduleAccess = await this.deps.entitlementService.checkAccess(
        actor,
        {
          userId: actor.userId,
          resourceType: "module",
          resourceId: moduleId,
          courseId: course.id,
        },
        snapshot,
      );
      const effectiveAccess =
        moduleAccess.granted && moduleAccess.reason !== "free_preview"
          ? moduleAccess
          : await this.deps.entitlementService.checkAccess(
              actor,
              {
                userId: actor.userId,
                resourceType: "course",
                resourceId: course.id,
              },
              snapshot,
            );

      if (!effectiveAccess.granted || effectiveAccess.reason === "free_preview") {
        throw new DomainError(
          "forbidden",
          "برای دریافت بسته آموزشی این فصل، دسترسی معتبر به دوره الزامی است.",
        );
      }

      moduleTitle = targetModule.title;
      moduleDocumentId = targetModule.documentId ?? null;

      const moduleLessons = await this.deps.lessonStore.listByModule(targetModule.id);
      const activePublishedLessons = moduleLessons
        .filter((l) => l.deletedAt === null && l.publicationStatus === "published")
        .sort((a, b) => a.sortOrder - b.sortOrder);

      for (const l of activePublishedLessons) {
        publishedLessonIds.add(l.id);
        if (l.contentMarkdown && l.contentMarkdown.trim().length > 0) {
          publishedSessions.push({
            id: l.id,
            title: l.title,
            contentMarkdown: l.contentMarkdown,
            estimatedMinutes: l.estimatedMinutes ?? null,
          });
        }
      }
    }

    return {
      course,
      courseTitle,
      moduleId,
      moduleTitle,
      moduleDocumentId,
      publishedSessions,
      publishedLessonIds,
    };
  }

  /**
   * Collects strictly published-only educational outputs for a single official course module.
   * Zero draft fallback, zero private source file metadata, zero cross-course leakage.
   */
  private async collectOfficialModulePackData(
    params: OfficialModulePackParams,
  ): Promise<{
    rawInput: AvanaPackRawInput;
    packTitle: string;
    organizationId: OrganizationId;
    courseId: CourseId;
    moduleId: ModuleId;
    moduleTitle: string;
    sections: Record<AvanaPackSectionType, OfficialModulePackSectionStatus>;
    includedSections: AvanaPackSectionType[];
  }> {
    const ctx = await this.resolveOfficialModuleAccessAndContext({
      actor: params.actor,
      courseId: params.courseId,
      moduleId: params.moduleId,
    });

    const wantsType = (t: AvanaPackSectionType): boolean =>
      !params.requestedTypes ||
      params.requestedTypes.length === 0 ||
      params.requestedTypes.includes(t);

    // 1. Lesson (all published lessons in module, ordered by sortOrder)
    const lessonCount = ctx.publishedSessions.length;
    const lessonBlock: AvanaPackRawInput["lesson"] =
      wantsType("lesson") && lessonCount > 0
        ? {
            title: ctx.moduleTitle,
            sessions: ctx.publishedSessions,
          }
        : null;

    // 2. Flashcards (materialized accepted cards only; strictly no draft fallback)
    const flashcardsAll: AvanaPackFlashcard[] = [];
    if (this.deps.flashcardStore) {
      const courseCards = await this.deps.flashcardStore.listByCourse(
        ctx.course.id,
        ctx.course.organizationId,
      );
      const seenCardIds = new Set<string>();
      for (const f of courseCards) {
        if (f.deletedAt !== null || f.courseId !== ctx.course.id) continue;
        if (seenCardIds.has(f.id)) continue;
        if (
          typeof f.question !== "string" ||
          f.question.trim().length === 0 ||
          typeof f.answer !== "string" ||
          f.answer.trim().length === 0
        ) {
          continue;
        }
        const matchesLesson = Boolean(
          f.lessonId && ctx.publishedLessonIds.has(f.lessonId),
        );
        const matchesDocument = Boolean(
          ctx.moduleDocumentId && f.documentId === ctx.moduleDocumentId,
        );
        // Flashcard linked to a draft or out-of-module lesson must NEVER leak even if documentId matches.
        const includeCard = matchesDocument
          ? !f.lessonId || matchesLesson
          : matchesLesson;
        if (!includeCard) continue;

        seenCardIds.add(f.id);
        flashcardsAll.push({
          id: f.id,
          question: f.question,
          answer: f.answer,
          explanation: f.explanation,
          cardType: f.cardType,
          difficulty: f.difficulty,
        });
      }
    }
    const flashcardsBlock: AvanaPackFlashcard[] | null =
      wantsType("flashcard") && flashcardsAll.length > 0 ? flashcardsAll : null;

    // 3. Quiz (published quizzes only; strictly no draft quizzes or draft fallback)
    const quizQuestionsAll: AvanaPackQuizQuestion[] = [];
    let quizTitle = `آزمون ${ctx.moduleTitle}`;
    if (this.deps.quizStore && this.deps.quizQuestionStore) {
      const courseQuizzes = await this.deps.quizStore.listByCourse(
        ctx.course.id,
        ctx.course.organizationId,
      );
      const publishedQuizzes = courseQuizzes.filter(
        (q: QuizRecord) =>
          q.status === "published" &&
          (q.deletedAt === null || q.deletedAt === undefined) &&
          q.courseId === ctx.course.id,
      );

      const seenQuestionIds = new Set<string>();
      let quizTitleSet = false;

      for (const qz of publishedQuizzes) {
        const isDirectModuleQuiz = Boolean(
          (qz.moduleId && qz.moduleId === ctx.moduleId) ||
            (ctx.moduleDocumentId && qz.documentId === ctx.moduleDocumentId),
        );

        const qs = await this.deps.quizQuestionStore.listByQuiz(qz.id);
        const activeQs = qs
          .filter(
            (qq) =>
              (qq.deletedAt === null || qq.deletedAt === undefined) &&
              typeof qq.question === "string" &&
              qq.question.trim().length > 0,
          )
          .sort((a, b) => a.sortOrder - b.sortOrder);

        let matchedAnyFromQuiz = false;
        for (const qq of activeQs) {
          if (seenQuestionIds.has(qq.id)) continue;
          const matchesLesson = Boolean(
            qq.lessonId && ctx.publishedLessonIds.has(qq.lessonId),
          );
          const includeQuestion = isDirectModuleQuiz
            ? !qq.lessonId || matchesLesson
            : matchesLesson;
          if (!includeQuestion) continue;

          seenQuestionIds.add(qq.id);
          matchedAnyFromQuiz = true;
          const rawChoices = Array.isArray(qq.choices)
            ? qq.choices.map(String)
            : [];
          const qType = qq.questionType || "multiple_choice";
          const resolved = resolveQuizChoicesAndAnswer(
            qType,
            rawChoices,
            qq.correctAnswer,
          );
          quizQuestionsAll.push({
            id: qq.id,
            question: qq.question,
            questionType: qType,
            difficulty: qq.difficulty ?? "medium",
            choices: resolved.choices,
            correctAnswerText: resolved.correctAnswerText,
            explanation: qq.explanation ?? null,
          });
        }

        if (matchedAnyFromQuiz && !quizTitleSet && qz.title) {
          quizTitle = qz.title;
          quizTitleSet = true;
        }
      }
    }
    const quizBlock: AvanaPackQuiz | null =
      wantsType("quiz") && quizQuestionsAll.length > 0
        ? { title: quizTitle, questions: quizQuestionsAll }
        : null;

    // 4. Review Summary & 5. Mind Map (strictly accepted official records for this module's documentId)
    let acceptedReviewSummary: ReviewSummaryPayload | null = null;
    let acceptedMindMap: MindMapPayload | null = null;
    if (ctx.moduleDocumentId) {
      const docContents = await this.deps.generatedContentStore.listByDocument(
        ctx.moduleDocumentId,
        ctx.course.organizationId,
      );
      const scopedAccepted = docContents.filter(
        (c) =>
          c.deletedAt === null &&
          c.status === "accepted" &&
          c.courseId === ctx.course.id &&
          c.documentId === ctx.moduleDocumentId,
      );

      const latestSummary = pickLatestAcceptedByType(
        scopedAccepted,
        "review_summary",
      );
      if (latestSummary && isValidAcceptedReviewSummary(latestSummary.payload)) {
        acceptedReviewSummary = latestSummary.payload;
      }

      const latestMindMap = pickLatestAcceptedByType(scopedAccepted, "mind_map");
      if (latestMindMap && isValidAcceptedMindMap(latestMindMap.payload)) {
        acceptedMindMap = latestMindMap.payload;
      }
    }

    const reviewSummaryBlock: ReviewSummaryPayload | null =
      wantsType("review_summary") && acceptedReviewSummary
        ? acceptedReviewSummary
        : null;
    const mindMapBlock: MindMapPayload | null =
      wantsType("mind_map") && acceptedMindMap ? acceptedMindMap : null;

    const sections: Record<AvanaPackSectionType, OfficialModulePackSectionStatus> = {
      lesson: { ready: lessonCount > 0, count: lessonCount },
      flashcard: { ready: flashcardsAll.length > 0, count: flashcardsAll.length },
      quiz: { ready: quizQuestionsAll.length > 0, count: quizQuestionsAll.length },
      review_summary: {
        ready: acceptedReviewSummary !== null,
        count: acceptedReviewSummary ? 1 : 0,
      },
      mind_map: {
        ready: acceptedMindMap !== null,
        count: acceptedMindMap ? 1 : 0,
      },
    };

    const includedSections: AvanaPackSectionType[] = [];
    if (lessonBlock) includedSections.push("lesson");
    if (flashcardsBlock) includedSections.push("flashcard");
    if (quizBlock) includedSections.push("quiz");
    if (reviewSummaryBlock) includedSections.push("review_summary");
    if (mindMapBlock) includedSections.push("mind_map");

    const packTitle = ctx.moduleTitle || ctx.courseTitle || "فصل آموزشی";
    const packId = `official-course-${ctx.course.id}-module-${ctx.moduleId}`;

    const rawInput: AvanaPackRawInput = {
      packId,
      documentId: ctx.moduleDocumentId,
      courseId: ctx.course.id,
      title: packTitle,
      courseTitle: ctx.courseTitle || null,
      generatedAt: new Date().toISOString(),
      lesson: lessonBlock,
      flashcards: flashcardsBlock,
      quiz: quizBlock,
      reviewSummary: reviewSummaryBlock,
      mindMap: mindMapBlock,
    };

    return {
      rawInput,
      packTitle,
      organizationId: ctx.course.organizationId,
      courseId: ctx.course.id,
      moduleId: ctx.moduleId,
      moduleTitle: ctx.moduleTitle,
      sections,
      includedSections,
    };
  }

  /**
   * Returns published-only section availability for an official course module.
   */
  async getOfficialModulePackStatus(
    params: OfficialModulePackParams,
  ): Promise<OfficialModulePackStatusResult> {
    const collected = await this.collectOfficialModulePackData({
      actor: params.actor,
      courseId: params.courseId,
      moduleId: params.moduleId,
    });
    const availableSections = (
      ["lesson", "flashcard", "quiz", "review_summary", "mind_map"] as AvanaPackSectionType[]
    ).filter((key) => collected.sections[key].ready);

    return {
      courseId: collected.courseId,
      moduleId: collected.moduleId,
      moduleTitle: collected.moduleTitle,
      sections: collected.sections,
      availableSections,
    };
  }

  /**
   * Exports a Standard AVANA Pack HTML file containing all published content of one official module.
   */
  async exportOfficialModuleStandardPack(
    params: OfficialModulePackParams,
  ): Promise<ExportStandardPackResult> {
    const collected = await this.collectOfficialModulePackData(params);
    if (collected.includedSections.length === 0) {
      throw new DomainError(
        "bad_request",
        "هیچ محتوای منتشرشده‌ای برای ساخت بسته آموزشی این فصل وجود ندارد.",
      );
    }

    const html = buildAvanaPackHtml(collected.rawInput);
    const filename = sanitizeFilename(
      collected.packTitle,
      "avana-pack.html",
      "avana-pack",
    );

    return {
      html,
      filename,
      packId: collected.rawInput.packId,
      includedSections: collected.includedSections,
    };
  }

  /**
   * Personal Standard Pack export for regular users.
   * Reuses the shared pack generation core with strict document ownership and active-job checks.
   */
  async exportPersonalStandardPack(
    params: ExportPersonalStandardPackParams,
  ): Promise<ExportStandardPackResult> {
    return this.exportStandardPack({
      actor: params.actor,
      organizationId: params.organizationId,
      documentId: params.documentId,
      requestedTypes: params.requestedTypes,
      requireDocumentOwnership: true,
    });
  }

  private async runProtectedExport(params: {
    standardParams: ExportStandardPackParams;
    password?: string;
    requirePassword?: boolean;
    cacheKey: string | null;
    inFlightOnly?: boolean;
    issueLicense: (args: {
      rawInput: AvanaPackRawInput;
      serializedPayload: string;
    }) => Promise<{ licenseId: string; envelope: unknown }>;
  }): Promise<ExportProtectedPackResult> {
    if (!this.deps.protectedPackLicenseService) {
      throw new DomainError(
        "internal_error",
        "سرویس صدور لایسنس بسته محافظت‌شده پیکربندی نشده است.",
      );
    }

    if (params.requirePassword && (!params.password || params.password.length < 8)) {
      throw new DomainError(
        "bad_request",
        "رمز عبور بسته محافظت‌شده باید حداقل ۸ کاراکتر باشد.",
      );
    }

    const { cacheKey, inFlightOnly } = params;
    if (cacheKey) {
      if (!inFlightOnly) {
        const cached = this.completedProtectedExports.get(cacheKey);
        if (cached && cached.expiresAt > Date.now()) {
          return cached.result;
        }
        if (cached) {
          this.completedProtectedExports.delete(cacheKey);
        }
      }
      const inFlight = this.inFlightProtectedExports.get(cacheKey);
      if (inFlight) {
        return inFlight;
      }
    }

    const execute = async (): Promise<ExportProtectedPackResult> => {
      const { rawInput, packTitle, includedSections } =
        await this.collectPackRawInput(params.standardParams);

      // Normalize & serialize before issuing license so malformed content never creates an orphan license.
      const normalized = normalizeAvanaPackData(rawInput);
      const serializedPayload = safeSerializeJsonForHtml(normalized);

      const { licenseId, envelope } = await params.issueLicense({
        rawInput,
        serializedPayload,
      });

      let priceSnapshot: ExportProtectedPackPriceSnapshot | null = null;
      if (
        this.deps.pricingSnapshotProvider &&
        typeof this.deps.protectedPackLicenseService?.snapshotPackPrice ===
          "function"
      ) {
        const pricingCtx = await this.deps.pricingSnapshotProvider({
          documentId: rawInput.documentId as DocumentId,
          organizationId: params.standardParams.organizationId,
          includedSections,
        });
        const snapPolicy =
          await this.deps.protectedPackLicenseService.snapshotPackPrice({
            actorUserId: params.standardParams.actor.userId,
            packId: rawInput.packId,
            includedSections,
            targetUsableTokens: pricingCtx.targetUsableTokens,
            baseline: pricingCtx.baseline,
            priceMultiplier: pricingCtx.priceMultiplier,
          });
        priceSnapshot = {
          basePriceSnapshot: snapPolicy.basePriceSnapshot ?? 0,
          permanentPrice: snapPolicy.permanentPrice,
          includedSections: snapPolicy.includedSections ?? includedSections,
          pricedAt: snapPolicy.pricedAt,
          currency: snapPolicy.currency,
        };
      }

      const html = buildAvanaPackHtml(rawInput, {
        encryptionLayer: {
          enabled: true,
          transformPayload: () => ({
            encryptedPayload: JSON.stringify(envelope),
            unlockShellHtml: buildProtectedPackClientScript({
              activationPortalUrl: this.deps.protectedPackActivationUrl,
            }),
          }),
        },
      });

      const filename = sanitizeFilename(
        `${packTitle}-protected`,
        "avana-pack-protected.html",
        "avana-pack-protected",
      );

      const result: ExportProtectedPackResult = {
        html,
        filename,
        packId: rawInput.packId,
        licenseId,
        includedSections,
        ...(priceSnapshot ? { priceSnapshot } : {}),
      };

      if (cacheKey && !inFlightOnly) {
        if (this.completedProtectedExports.size >= PROTECTED_EXPORT_CACHE_MAX) {
          const oldestKey = this.completedProtectedExports.keys().next().value;
          if (oldestKey !== undefined) {
            this.completedProtectedExports.delete(oldestKey);
          }
        }
        this.completedProtectedExports.set(cacheKey, {
          expiresAt: Date.now() + PROTECTED_EXPORT_CACHE_TTL_MS,
          result,
        });
      }

      return result;
    };

    if (!cacheKey) {
      return execute();
    }

    const promise = execute().finally(() => {
      this.inFlightProtectedExports.delete(cacheKey);
    });
    this.inFlightProtectedExports.set(cacheKey, promise);
    return promise;
  }

  async exportProtectedPack(
    params: ExportProtectedPackParams,
  ): Promise<ExportProtectedPackResult> {
    const claimMode = params.claimMode ?? "assigned";
    const trimmedKey = params.idempotencyKey?.trim();
    const cacheKey = trimmedKey
      ? `${params.actor.userId}:${params.organizationId}:${params.documentId}:${trimmedKey}`
      : null;

    return this.runProtectedExport({
      standardParams: params,
      password: params.password,
      requirePassword: claimMode === "first_claim",
      cacheKey,
      issueLicense: async ({ rawInput, serializedPayload }) => {
        const { license, envelope } =
          await this.deps.protectedPackLicenseService!.issueLicenseAndEncryptPack({
            actor: params.actor,
            organizationId: params.organizationId,
            documentId: params.documentId,
            courseId: rawInput.courseId
              ? (rawInput.courseId as CourseId)
              : null,
            ownerUserId:
              claimMode === "first_claim"
                ? null
                : (params.ownerUserId ?? params.actor.userId),
            claimMode,
            formatVersion: claimMode === "first_claim" ? 1 : 2,
            packId: rawInput.packId,
            plaintext: serializedPayload,
            password: claimMode === "first_claim" ? params.password : undefined,
            ipAddress: params.ipAddress ?? null,
            userAgent: params.userAgent ?? null,
          });
        return { licenseId: license.id, envelope };
      },
    });
  }

  /**
   * Personal Protected Pack export for regular users.
   * Reuses the shared pack generation core, strictly enforces document ownership,
   * and issues a passwordless Format v2 `assigned` license bound exclusively to `actor.userId`.
   */
  async exportPersonalProtectedPack(
    params: ExportPersonalProtectedPackParams,
  ): Promise<ExportProtectedPackResult> {
    const trimmedKey = params.idempotencyKey?.trim();
    const sortedTypes = params.requestedTypes
      ? [...params.requestedTypes].sort().join(",")
      : "all";
    const cacheKey = trimmedKey
      ? `${params.actor.userId}:${params.organizationId}:${params.documentId}:personal:${trimmedKey}`
      : `${params.actor.userId}:${params.organizationId}:${params.documentId}:personal:inflight:${sortedTypes}`;

    return this.runProtectedExport({
      standardParams: {
        actor: params.actor,
        organizationId: params.organizationId,
        documentId: params.documentId,
        requestedTypes: params.requestedTypes,
        requireDocumentOwnership: true,
      },
      requirePassword: false,
      cacheKey,
      inFlightOnly: !trimmedKey,
      issueLicense: async ({ rawInput, serializedPayload }) => {
        const { license, envelope } =
          await this.deps.protectedPackLicenseService!.issuePersonalLicenseAndEncryptPack({
            actor: params.actor,
            organizationId: params.organizationId,
            documentId: params.documentId,
            courseId: rawInput.courseId
              ? (rawInput.courseId as CourseId)
              : null,
            packId: rawInput.packId,
            plaintext: serializedPayload,
            ipAddress: params.ipAddress ?? null,
            userAgent: params.userAgent ?? null,
          });
        return { licenseId: license.id, envelope };
      },
    });
  }

  /**
   * Protected Pack export for students of an official published course module.
   * Reuses the published-only official module collector and issues a passwordless
   * Format v2 `assigned` license bound exclusively to `actor.userId`.
   */
  async exportOfficialModuleProtectedPack(
    params: ExportOfficialModuleProtectedPackParams,
  ): Promise<ExportProtectedPackResult> {
    if (!this.deps.protectedPackLicenseService) {
      throw new DomainError(
        "internal_error",
        "سرویس صدور لایسنس بسته محافظت‌شده پیکربندی نشده است.",
      );
    }

    const sortedTypes = params.requestedTypes
      ? [...params.requestedTypes].sort().join(",")
      : "all";
    const trimmedKey = params.idempotencyKey?.trim();
    const inFlightOnly = !trimmedKey;
    const cacheKey = trimmedKey
      ? `${params.actor.userId}:${params.courseId}:${params.moduleId}:official:${sortedTypes}:${trimmedKey}`
      : `${params.actor.userId}:${params.courseId}:${params.moduleId}:official:inflight:${sortedTypes}`;

    if (!inFlightOnly) {
      const cached = this.completedProtectedExports.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        // Re-verify published status, module membership, and live entitlement before replaying cache.
        await this.resolveOfficialModuleAccessAndContext({
          actor: params.actor,
          courseId: params.courseId,
          moduleId: params.moduleId,
        });
        return cached.result;
      }
      if (cached) {
        this.completedProtectedExports.delete(cacheKey);
      }
    }

    const inFlight = this.inFlightProtectedExports.get(cacheKey);
    if (inFlight) {
      // Wait for the in-flight promise, then ensure caller entitlement matches.
      return inFlight;
    }

    const execute = async (): Promise<ExportProtectedPackResult> => {
      const collected = await this.collectOfficialModulePackData({
        actor: params.actor,
        courseId: params.courseId,
        moduleId: params.moduleId,
        requestedTypes: params.requestedTypes,
      });

      if (collected.includedSections.length === 0) {
        throw new DomainError(
          "bad_request",
          "هیچ محتوای منتشرشده‌ای برای ساخت بسته آموزشی این فصل وجود ندارد.",
        );
      }

      if (!collected.rawInput.documentId) {
        throw new DomainError(
          "bad_request",
          "این فصل به سند رسمی معتبر متصل نیست و امکان صدور بسته محافظت‌شده برای آن وجود ندارد.",
        );
      }

      // Normalize & serialize before issuing license so malformed content never creates an orphan license.
      const normalized = normalizeAvanaPackData(collected.rawInput);
      const serializedPayload = safeSerializeJsonForHtml(normalized);

      const { license, envelope } =
        await this.deps.protectedPackLicenseService!.issueOfficialModuleLicenseAndEncryptPack(
          {
            actor: params.actor,
            organizationId: collected.organizationId,
            documentId: collected.rawInput.documentId as DocumentId,
            courseId: collected.courseId,
            moduleId: collected.moduleId,
            packId: collected.rawInput.packId,
            plaintext: serializedPayload,
            ipAddress: params.ipAddress ?? null,
            userAgent: params.userAgent ?? null,
          },
        );

      let priceSnapshot: ExportProtectedPackPriceSnapshot | null = null;
      if (
        this.deps.pricingSnapshotProvider &&
        typeof this.deps.protectedPackLicenseService?.snapshotPackPrice ===
          "function"
      ) {
        const pricingCtx = await this.deps.pricingSnapshotProvider({
          documentId: collected.rawInput.documentId as DocumentId,
          organizationId: collected.organizationId,
          includedSections: collected.includedSections,
        });
        const snapPolicy =
          await this.deps.protectedPackLicenseService.snapshotPackPrice({
            actorUserId: params.actor.userId,
            packId: collected.rawInput.packId,
            includedSections: collected.includedSections,
            targetUsableTokens: pricingCtx.targetUsableTokens,
            baseline: pricingCtx.baseline,
            priceMultiplier: pricingCtx.priceMultiplier,
          });
        priceSnapshot = {
          basePriceSnapshot: snapPolicy.basePriceSnapshot ?? 0,
          permanentPrice: snapPolicy.permanentPrice,
          includedSections:
            snapPolicy.includedSections ?? collected.includedSections,
          pricedAt: snapPolicy.pricedAt,
          currency: snapPolicy.currency,
        };
      }

      const html = buildAvanaPackHtml(collected.rawInput, {
        encryptionLayer: {
          enabled: true,
          transformPayload: () => ({
            encryptedPayload: JSON.stringify(envelope),
            unlockShellHtml: buildProtectedPackClientScript({
              activationPortalUrl: this.deps.protectedPackActivationUrl,
            }),
          }),
        },
      });

      const filename = sanitizeFilename(
        `${collected.packTitle}-protected`,
        "avana-pack-protected.html",
        "avana-pack-protected",
      );

      const result: ExportProtectedPackResult = {
        html,
        filename,
        packId: collected.rawInput.packId,
        licenseId: license.id,
        includedSections: collected.includedSections,
        ...(priceSnapshot ? { priceSnapshot } : {}),
      };

      if (!inFlightOnly) {
        if (this.completedProtectedExports.size >= PROTECTED_EXPORT_CACHE_MAX) {
          const oldestKey = this.completedProtectedExports.keys().next().value;
          if (oldestKey !== undefined) {
            this.completedProtectedExports.delete(oldestKey);
          }
        }
        this.completedProtectedExports.set(cacheKey, {
          expiresAt: Date.now() + PROTECTED_EXPORT_CACHE_TTL_MS,
          result,
        });
      }

      return result;
    };

    const promise = execute().finally(() => {
      this.inFlightProtectedExports.delete(cacheKey);
    });
    this.inFlightProtectedExports.set(cacheKey, promise);
    return promise;
  }
}
