import { randomUUID } from "node:crypto";
import { describe, it, expect, beforeEach } from "vitest";
import { JSDOM } from "jsdom";
import type {
  CourseId,
  DocumentId,
  FlashcardId,
  GeneratedContentId,
  LessonId,
  ModuleId,
  OrganizationId,
  OrgMembershipId,
  QuizId,
  QuizQuestionId,
  UserId,
} from "@avana/domain";
import type { MindMapPayload } from "@avana/contracts";
import { generationRoutes } from "../modules/generation/generation-routes.js";
import {
  InMemoryGeneratedContentStore,
  InMemoryGeneratedContentCitationStore,
  InMemoryGenerationJobStore,
} from "../modules/generation/test/in-memory-stores.js";
import { MockModelGateway } from "../modules/generation/gateway/index.js";
import {
  InMemoryDocumentStore,
  InMemoryDocumentChunkStore,
  InMemoryModuleStore,
  InMemoryLessonStore,
} from "../modules/learning/test/in-memory-stores.js";
import {
  InMemoryFlashcardStore,
  InMemoryQuizStore,
  InMemoryQuizQuestionStore,
} from "../modules/study/test/in-memory-stores.js";
import {
  InMemorySessionStore,
  InMemoryUserStore,
} from "../modules/identity/test/in-memory-stores.js";
import { SessionService } from "../modules/identity/session-service.js";
import { InMemoryGenerationQueue } from "../modules/generation/generation-queue.js";
import { createApp } from "../server/createApp.js";
import { loadApiConfig } from "../config.js";
import { InMemoryOrganizationStore } from "../modules/organizations/test/in-memory-stores.js";
import { InMemoryCourseStore } from "../modules/courses/test/in-memory-stores.js";
import { InMemoryPersonalSummaryStore } from "../modules/study/personal-summary-store.js";
import type { MindMapService } from "../modules/study/mind-map-service.js";
import { buildAvanaPackHtml } from "../modules/generation/pack-html-template.js";

describe("AVANA Pack Export (Phase 1 — Standard Pack)", () => {
  let orgId: OrganizationId;
  let courseId: CourseId;
  let docId: DocumentId;
  let moduleId: ModuleId;
  let ownerUserId: UserId;
  let otherUserId: UserId;
  let ownerCookie: string;
  let otherCookie: string;

  let generatedContentStore: InMemoryGeneratedContentStore;
  let citationStore: InMemoryGeneratedContentCitationStore;
  let documentStore: InMemoryDocumentStore;
  let chunkStore: InMemoryDocumentChunkStore;
  let moduleStore: InMemoryModuleStore;
  let lessonStore: InMemoryLessonStore;
  let flashcardStore: InMemoryFlashcardStore;
  let quizStore: InMemoryQuizStore;
  let quizQuestionStore: InMemoryQuizQuestionStore;
  let generationJobStore: InMemoryGenerationJobStore;
  let orgStore: InMemoryOrganizationStore;
  let courseStore: InMemoryCourseStore;
  let sessionStore: InMemorySessionStore;
  let userStore: InMemoryUserStore;
  let gateway: MockModelGateway;
  let personalSummaryStore: InMemoryPersonalSummaryStore;
  let mockMindMapService: MindMapService;
  let hasMindMap: boolean;

  function makeSampleMindMapPayload(): MindMapPayload {
    return {
      kind: "mind_map",
      version: 1,
      sourceType: "lessons",
      sourceId: moduleId,
      updatedAt: "2026-12-14T10:00:00.000Z",
      aiBase: {
        rootNodeId: "node_root",
        generatedAt: "2026-12-14T10:00:00.000Z",
        model: "gemini-test",
        nodes: {
          node_root: {
            id: "node_root",
            parentId: null,
            title: "فارماکولوژی قلب",
            shortDescription: "مرور داروهای قلبی عروقی",
            sortOrder: 0,
          },
          node_child_1: {
            id: "node_child_1",
            parentId: "node_root",
            title: "بتابلوکرها",
            shortDescription: "کاهش ضربان قلب و فشار خون",
            examTips: ["پروپرانولول غیرانتخابی است"],
            sortOrder: 0,
          },
        },
      },
      userModifications: {
        deletedNodeIds: [],
        customNodes: {},
        overrides: {},
      },
      userNotes: {},
    };
  }

  async function buildTestApp() {
    const config = loadApiConfig({ NODE_ENV: "test" });
    const app = createApp({ config });
    const sessionService = new SessionService(sessionStore, config.session);
    await app.register(generationRoutes, {
      sessionService,
      userStore,
      documentStore,
      documentChunkStore: chunkStore,
      generatedContentStore,
      generatedContentCitationStore: citationStore,
      generationJobStore,
      queue: new InMemoryGenerationQueue(generationJobStore),
      gateway,
      organizationStore: orgStore,
      courseStore,
      moduleStore,
      lessonStore,
      flashcardStore,
      quizStore,
      quizQuestionStore,
      mindMapService: mockMindMapService,
      personalSummaryStore,
    });
    return app;
  }

  function extractPackJson(html: string) {
    const match = html.match(/<script type="application\/json" id="avana-pack-data">([\s\S]*?)<\/script>/);
    expect(match).not.toBeNull();
    return JSON.parse(match![1]);
  }

  beforeEach(async () => {
    orgId = randomUUID() as OrganizationId;
    courseId = randomUUID() as CourseId;
    docId = randomUUID() as DocumentId;
    moduleId = randomUUID() as ModuleId;
    ownerUserId = randomUUID() as UserId;
    otherUserId = randomUUID() as UserId;
    hasMindMap = true;

    generatedContentStore = new InMemoryGeneratedContentStore();
    citationStore = new InMemoryGeneratedContentCitationStore();
    documentStore = new InMemoryDocumentStore();
    chunkStore = new InMemoryDocumentChunkStore();
    moduleStore = new InMemoryModuleStore();
    lessonStore = new InMemoryLessonStore();
    flashcardStore = new InMemoryFlashcardStore();
    quizStore = new InMemoryQuizStore();
    quizQuestionStore = new InMemoryQuizQuestionStore();
    generationJobStore = new InMemoryGenerationJobStore();
    orgStore = new InMemoryOrganizationStore();
    courseStore = new InMemoryCourseStore(orgStore);
    sessionStore = new InMemorySessionStore();
    userStore = new InMemoryUserStore();
    gateway = new MockModelGateway();
    personalSummaryStore = new InMemoryPersonalSummaryStore();

    const now = new Date().toISOString();
    const ownerUser = await userStore.createUserWithPassword({
      email: "owner@avana.test",
      name: "Owner",
      passwordHash: "hash",
    });
    ownerUserId = ownerUser.id;

    const otherUser = await userStore.createUserWithPassword({
      email: "other@avana.test",
      name: "Other",
      passwordHash: "hash",
    });
    otherUserId = otherUser.id;

    await orgStore.createWithAdminMembership({
      organization: {
        id: orgId,
        name: "Test Org",
        slug: "test-org",
        status: "active",
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      membership: {
        id: randomUUID() as OrgMembershipId,
        organizationId: orgId,
        userId: ownerUserId,
        role: "student",
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      auditEvents: [],
    });
    await courseStore.syncUserCourses(ownerUserId, [courseId]);

    await courseStore.create({
      course: {
        id: courseId,
        organizationId: orgId,
        title: "فارماکولوژی بالینی",
        slug: "clinical-pharmacology",
        description: null,
        status: "published",
        visibility: "org",
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      membership: {
        id: `cm-${courseId}`,
        courseId,
        userId: ownerUserId,
        role: "instructor",
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      auditEvents: [],
    });
    await courseStore.syncUserCourses(ownerUserId, [courseId]);

    const config = loadApiConfig({ NODE_ENV: "test" });
    const sessionService = new SessionService(sessionStore, config.session);
    const ownerSession = await sessionService.createSession(ownerUserId);
    const otherSession = await sessionService.createSession(otherUserId);
    ownerCookie = `Bearer ${ownerSession.sessionToken}`;
    otherCookie = `Bearer ${otherSession.sessionToken}`;

    await documentStore.insert({
      id: docId,
      organizationId: orgId,
      courseId,
      ownerUserId,
      originalName: "فصل_سوم_قلب.pdf",
      mimeType: "application/pdf",
      sizeBytes: 1024,
      sha256: "abc",
      storageKey: "docs/test.pdf",
      pageCount: 10,
      status: "ready",
      errorCode: null,
      retryCount: 0,
      qualityScore: null,
      qualityLevel: null,
      qualityReport: null,
      qualityAnalyzedAt: null,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    await moduleStore.insert({
      id: moduleId,
      courseId,
      documentId: docId,
      title: "فارماکولوژی قلب",
      description: null,
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    mockMindMapService = {
      getMindMap: async () => ({
        has_mind_map: hasMindMap,
        mind_map: hasMindMap
          ? {
              id: randomUUID(),
              userId: ownerUserId,
              courseId,
              moduleId,
              version: 1,
              status: "completed",
              payload: makeSampleMindMapPayload(),
              costToman: 0,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            }
          : null,
        source_available: true,
        source_type: "lessons",
        is_paid: true,
        cost_toman: 0,
      }),
    } as unknown as MindMapService;
  });

  async function seedAllFiveOutputs() {
    const now = new Date().toISOString();
    await lessonStore.create({
      id: randomUUID() as LessonId,
      moduleId,
      title: "جلسه اول: بتابلوکرها",
      contentType: "markdown",
      contentMarkdown: "# مقدمه\n\nبتابلوکرها داروهای مهمی هستند.\n\n> [!tip] نکته کلیدی\n> پروپرانولول غیرانتخابی است.\n\n| دارو | نوع |\n| --- | --- |\n| پروپرانولول | غیرانتخابی |",
      sortOrder: 0,
      estimatedMinutes: 10,
      publicationStatus: "published",
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    await flashcardStore.create({
      id: randomUUID() as FlashcardId,
      organizationId: orgId,
      courseId,
      documentId: docId,
      generatedContentId: null,
      question: "مکانیزم آتنولول چیست؟",
      answer: "آنتاگونیست انتخابی گیرنده بتا-۱",
      explanation: "در دوزهای پایین انتخابی است.",
      cardType: "definition",
      difficulty: "medium",
      dueAt: now,
      intervalDays: 0,
      easeFactor: 2.5,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    const quizId = randomUUID() as QuizId;
    await quizStore.create({
      id: quizId,
      organizationId: orgId,
      courseId,
      documentId: docId,
      title: "آزمون فصل قلب",
      status: "published",
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    quizQuestionStore.insert({
      id: randomUUID() as QuizQuestionId,
      quizId,
      generatedContentId: null,
      question: "کدام دارو بتابلوکر غیرانتخابی است؟",
      questionType: "multiple_choice",
      difficulty: "medium",
      choices: ["آتنولول", "متوپرولول", "پروپرانولول", "بیزوپرولول"],
      correctAnswer: "پروپرانولول",
      explanation: "پروپرانولول هر دو گیرنده بتا-۱ و بتا-۲ را مهار می‌کند.",
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    await generatedContentStore.create({
      id: randomUUID() as GeneratedContentId,
      organizationId: orgId,
      documentId: docId,
      courseId,
      type: "review_summary",
      status: "accepted",
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      payload: {
        kind: "review_summary",
        title: "خلاصه مروری فارماکولوژی قلب",
        estimatedReadingMinutes: 4,
        overview: "مرور جامع داروهای کاهنده فشار خون.",
        sections: [
          {
            title: "بتابلوکرها",
            keyPoints: ["کاهش برون‌ده قلبی"],
            mechanisms: ["مهار گیرنده بتا آدرنرژیک"],
            comparisons: [
              {
                conceptA: "پروپرانولول",
                conceptB: "آتنولول",
                keyDifferences: "انتخابی بودن برای بتا-۱",
                axes: [{ criterion: "انتخابی‌بودن", valueA: "غیرانتخابی", valueB: "انتخابی بتا-۱" }],
              },
            ],
            examPoints: ["در آسم کنترااندیکه است"],
          },
        ],
        finalTakeaways: ["پروپرانولول در بیماران آسمی منع مصرف دارد."],
        citationChunkIds: ["chunk-1"],
      },
    });
  }

  it("1. exports standalone HTML pack with all 5 outputs when all succeed", async () => {
    await seedAllFiveOutputs();
    const app = await buildTestApp();

    const res = await app.inject({
      method: "POST",
      url: `/v1/organizations/${orgId}/courses/${courseId}/documents/${docId}/pack/export`,
      headers: { authorization: ownerCookie },
      payload: {},
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("text/html");
    expect(res.headers["content-disposition"]).toContain("attachment");
    expect(res.headers["x-avana-pack-sections"]).toBe(
      "lesson,flashcard,quiz,review_summary,mind_map",
    );

    const html = res.body;
    const pack = extractPackJson(html);
    expect(pack.availableSections).toEqual([
      "lesson",
      "flashcards",
      "quiz",
      "review_summary",
      "mind_map",
    ]);
    expect(pack.lesson.sessions).toHaveLength(1);
    expect(pack.flashcards).toHaveLength(1);
    expect(pack.quiz.questions).toHaveLength(1);
    expect(pack.quiz.questions[0].correctAnswerText).toBe("پروپرانولول");
    expect(pack.reviewSummary.sections[0].comparisons[0].conceptA).toBe("پروپرانولول");
    expect(pack.mindMapHtml).toContain("فارماکولوژی قلب");
  });

  it("2. exports pack with only lesson when only lesson is requested", async () => {
    await seedAllFiveOutputs();
    const app = await buildTestApp();

    const res = await app.inject({
      method: "POST",
      url: `/v1/organizations/${orgId}/courses/${courseId}/documents/${docId}/pack/export`,
      headers: { authorization: ownerCookie },
      payload: { types: ["lesson"] },
    });

    expect(res.statusCode).toBe(200);
    const pack = extractPackJson(res.body);
    expect(pack.availableSections).toEqual(["lesson"]);
    expect(pack.flashcards).toBeNull();
    expect(pack.quiz).toBeNull();
    expect(pack.reviewSummary).toBeNull();
    expect(pack.mindMapHtml).toBeNull();
  });

  it("3. exports pack with only flashcards and quiz when selected", async () => {
    await seedAllFiveOutputs();
    const app = await buildTestApp();

    const res = await app.inject({
      method: "POST",
      url: `/v1/organizations/${orgId}/courses/${courseId}/documents/${docId}/pack/export`,
      headers: { authorization: ownerCookie },
      payload: { types: ["flashcard", "quiz"] },
    });

    expect(res.statusCode).toBe(200);
    const pack = extractPackJson(res.body);
    expect(pack.availableSections).toEqual(["flashcards", "quiz"]);
    expect(pack.lesson).toBeNull();
    expect(pack.mindMapHtml).toBeNull();
  });

  it("4. exports cleanly without mindMap when user has no mindMap", async () => {
    hasMindMap = false;
    await seedAllFiveOutputs();
    const app = await buildTestApp();

    const res = await app.inject({
      method: "POST",
      url: `/v1/organizations/${orgId}/courses/${courseId}/documents/${docId}/pack/export`,
      headers: { authorization: ownerCookie },
      payload: {},
    });

    expect(res.statusCode).toBe(200);
    const pack = extractPackJson(res.body);
    expect(pack.availableSections).toEqual([
      "lesson",
      "flashcards",
      "quiz",
      "review_summary",
    ]);
    expect(pack.mindMapHtml).toBeNull();
  });

  it("5. excludes failed/rejected outputs and returns 400 when no valid output exists", async () => {
    hasMindMap = false;
    await generatedContentStore.create({
      id: randomUUID() as GeneratedContentId,
      organizationId: orgId,
      documentId: docId,
      courseId,
      type: "lesson",
      status: "rejected",
      payload: { kind: "lesson", title: "رد شده", contentMarkdown: "نباید بیاید", citationChunkIds: [] },
    });

    const app = await buildTestApp();
    const res = await app.inject({
      method: "POST",
      url: `/v1/organizations/${orgId}/courses/${courseId}/documents/${docId}/pack/export`,
      headers: { authorization: ownerCookie },
      payload: {},
    });

    expect(res.statusCode, res.body).toBe(400);
  });

  it("6. prevents unauthorized access (unauthenticated and cross-user)", async () => {
    await seedAllFiveOutputs();
    const app = await buildTestApp();

    const unauthRes = await app.inject({
      method: "POST",
      url: `/v1/organizations/${orgId}/courses/${courseId}/documents/${docId}/pack/export`,
      payload: {},
    });
    expect(unauthRes.statusCode).toBe(401);

    const otherRes = await app.inject({
      method: "POST",
      url: `/v1/organizations/${orgId}/courses/${courseId}/documents/${docId}/pack/export`,
      headers: { authorization: otherCookie },
      payload: {},
    });
    expect([403, 404]).toContain(otherRes.statusCode);
  });

  it("7 & 8. quiz hides correct answer before submission, grades accurately, and persists progress in localStorage", () => {
    const html = buildAvanaPackHtml({
      packId: "pack-quiz-progress-test",
      documentId: docId,
      courseId,
      title: "تست آفلاین",
      courseTitle: "دوره تست",
      generatedAt: "2026-12-14T10:00:00.000Z",
      quiz: {
        title: "آزمون",
        questions: [
          {
            id: "q1",
            question: "پایتخت ایران کدام است؟",
            questionType: "multiple_choice",
            choices: ["شیراز", "تهران"],
            correctAnswerText: "تهران",
            explanation: "تهران پایتخت است.",
          },
        ],
      },
    });

    const dom = new JSDOM(html, {
      runScripts: "dangerously",
      url: "https://offline.avana.local/pack.html",
    });
    const doc = dom.window.document;

    // Navigate to quiz tab (lands on setup screen)
    const quizBtn = doc.querySelector('[data-nav="quiz"]') as HTMLButtonElement;
    expect(quizBtn).not.toBeNull();
    quizBtn.click();

    // Before start/submission: correct answer & explanation must NOT be shown in DOM
    expect(doc.getElementById("packMain")?.textContent).not.toContain("پاسخ صحیح:");
    expect(doc.getElementById("packMain")?.textContent).not.toContain("تهران پایتخت است.");

    // Switch to end-of-quiz feedback mode and start quiz
    (doc.querySelector('[data-fmode="end"]') as HTMLButtonElement).click();
    (doc.getElementById("quizStartBtn") as HTMLButtonElement).click();

    // Before submission: correct answer & explanation must STILL NOT be shown in DOM
    expect(doc.getElementById("packMain")?.textContent).not.toContain("پاسخ صحیح:");
    expect(doc.getElementById("packMain")?.textContent).not.toContain("تهران پایتخت است.");

    // Select option & finish
    const choiceBtn = doc.querySelector('[data-choice="تهران"]') as HTMLButtonElement;
    expect(choiceBtn).not.toBeNull();
    choiceBtn.click();
    const finishBtn = doc.getElementById("quizFinishBtn") as HTMLButtonElement;
    expect(finishBtn).not.toBeNull();
    finishBtn.click();

    expect(doc.getElementById("packMain")?.textContent).toContain("نتیجه آزمون:");
    expect(doc.getElementById("packMain")?.textContent).toContain("پاسخ صحیح: تهران");

    const saved = dom.window.localStorage.getItem("avana_pack_progress_pack-quiz-progress-test");
    expect(saved).not.toBeNull();
    const parsed = JSON.parse(saved!);
    expect(parsed.quizResults.percent).toBe(100);
  });

  it("9, 10 & 11. produces valid RTL HTML5 with embedded Estedad font, zero external network dependencies, and XSS escaping", () => {
    const html = buildAvanaPackHtml({
      packId: "pack-security-test",
      documentId: docId,
      courseId,
      title: '<script>alert("xss")</script> درس قلب',
      courseTitle: "دوره",
      generatedAt: "2026-12-14T10:00:00.000Z",
      lesson: {
        title: "درس",
        sessions: [
          {
            id: "s1",
            title: "جلسه ۱",
            contentMarkdown: "# عنوان\n\nمتن با <script>alert(1)</script> و فرمول $E=mc^2$",
          },
        ],
      },
    });

    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).toContain('<html lang="fa" dir="rtl">');
    expect(html).toContain("font-family: 'Estedad'");
    expect(html).toContain("data:font/woff2;charset=utf-8;base64,");
    expect(html).not.toContain('<script>alert("xss")</script>');
    expect(html).not.toContain("<script>alert(1)</script>");

    // Zero external network dependencies
    expect(html).not.toMatch(/<script[^>]+src=["']https?:\/\//i);
    expect(html).not.toMatch(/<link[^>]+href=["']https?:\/\//i);
    expect(html).not.toMatch(/url\(["']?https?:\/\//i);
    expect(html).not.toMatch(/\bfetch\s*\(/i);
  });

  it("12. exports via organization-scoped route without courseId", async () => {
    await seedAllFiveOutputs();
    const app = await buildTestApp();

    const res = await app.inject({
      method: "POST",
      url: `/v1/organizations/${orgId}/documents/${docId}/pack/export`,
      headers: { authorization: ownerCookie },
      payload: { types: ["lesson", "quiz"] },
    });

    expect(res.statusCode).toBe(200);
    const pack = extractPackJson(res.body);
    expect(pack.availableSections).toEqual(["lesson", "quiz"]);
  });

  it("13. supports true_false (with and without choices) and fill_blank questions with accurate scoring in JSDOM", async () => {
    const now = new Date().toISOString();
    const quizId = randomUUID() as QuizId;
    await quizStore.create({
      id: quizId,
      organizationId: orgId,
      courseId,
      documentId: docId,
      title: "آزمون انواع سوال",
      status: "published",
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    // True/False WITHOUT choices and boolean correctAnswer
    quizQuestionStore.insert({
      id: "tf-no-choices" as QuizQuestionId,
      quizId,
      generatedContentId: null,
      question: "پروپرانولول یک بتابلوکر غیرانتخابی است.",
      questionType: "true_false",
      difficulty: "easy",
      choices: [],
      correctAnswer: true,
      explanation: "پروپرانولول هر دو گیرنده بتا-۱ و بتا-۲ را مهار می‌کند.",
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    // True/False WITH explicit choices
    quizQuestionStore.insert({
      id: "tf-with-choices" as QuizQuestionId,
      quizId,
      generatedContentId: null,
      question: "آتنولول فقط گیرنده بتا-۲ را مهار می‌کند.",
      questionType: "true_false",
      difficulty: "medium",
      choices: ["درست", "نادرست"],
      correctAnswer: "نادرست",
      explanation: "آتنولول انتخابی بتا-۱ است.",
      sortOrder: 1,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    // Fill blank
    quizQuestionStore.insert({
      id: "fb-1" as QuizQuestionId,
      quizId,
      generatedContentId: null,
      question: "نام داروی بتابلوکر انتخابی قلبی چیست؟",
      questionType: "fill_blank",
      difficulty: "medium",
      choices: null,
      correctAnswer: "آتنولول",
      explanation: "آتنولول انتخابی بتا-۱ است.",
      sortOrder: 2,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    const app = await buildTestApp();
    const res = await app.inject({
      method: "POST",
      url: `/v1/organizations/${orgId}/courses/${courseId}/documents/${docId}/pack/export`,
      headers: { authorization: ownerCookie },
      payload: { types: ["quiz"] },
    });

    expect(res.statusCode).toBe(200);
    const dom = new JSDOM(res.body, {
      runScripts: "dangerously",
      url: "https://offline.avana.local/pack.html",
    });
    const doc = dom.window.document;
    (doc.querySelector('[data-nav="quiz"]') as HTMLButtonElement).click();

    // Select end-of-quiz feedback mode and start the 3-question quiz
    (doc.querySelector('[data-fmode="end"]') as HTMLButtonElement).click();
    (doc.getElementById("quizStartBtn") as HTMLButtonElement).click();

    // Questions are shuffled in active mode; verify and answer all 3 regardless of order
    let sawTfNoChoices = false;
    let sawTfWithChoices = false;
    let sawFillBlank = false;

    for (let step = 0; step < 3; step += 1) {
      const choiceBtns = Array.from(
        doc.querySelectorAll("[data-choice]"),
      ) as HTMLButtonElement[];
      const fillInput = doc.getElementById("quizFillInput") as HTMLInputElement | null;

      if (fillInput) {
        sawFillBlank = true;
        fillInput.value = "آتنولول";
        fillInput.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      } else {
        const labels = choiceBtns.map((b) => b.getAttribute("data-choice"));
        if (labels.includes("صحیح") && labels.includes("غلط")) {
          // True/False without choices must render 2 option buttons (صحیح / غلط), NOT a text input
          expect(choiceBtns).toHaveLength(2);
          expect(labels).toEqual(["صحیح", "غلط"]);
          sawTfNoChoices = true;
          (doc.querySelector('[data-choice="صحیح"]') as HTMLButtonElement).click();
        } else if (labels.includes("درست") && labels.includes("نادرست")) {
          // True/False with custom choices preserves them
          expect(choiceBtns).toHaveLength(2);
          expect(labels).toEqual(["درست", "نادرست"]);
          sawTfWithChoices = true;
          (doc.querySelector('[data-choice="نادرست"]') as HTMLButtonElement).click();
        } else {
          throw new Error(`Unexpected quiz question choices: ${JSON.stringify(labels)}`);
        }
      }

      if (step < 2) {
        (doc.getElementById("quizNextBtn") as HTMLButtonElement).click();
      } else {
        (doc.getElementById("quizFinishBtn") as HTMLButtonElement).click();
      }
    }

    expect(sawTfNoChoices).toBe(true);
    expect(sawTfWithChoices).toBe(true);
    expect(sawFillBlank).toBe(true);

    const mainText = doc.getElementById("packMain")?.textContent || "";
    expect(mainText).toContain("۳ از ۳ (۱۰۰٪)");
    expect(mainText).toContain("پاسخ صحیح: صحیح");
    expect(mainText).toContain("پاسخ صحیح: نادرست");
    expect(mainText).toContain("پاسخ صحیح: آتنولول");
  });

  it("14. renders MindMap inside a sandboxed iframe with allow-scripts and without allow-same-origin", async () => {
    await seedAllFiveOutputs();
    const app = await buildTestApp();

    const res = await app.inject({
      method: "POST",
      url: `/v1/organizations/${orgId}/courses/${courseId}/documents/${docId}/pack/export`,
      headers: { authorization: ownerCookie },
      payload: { types: ["mind_map"] },
    });

    expect(res.statusCode).toBe(200);
    const dom = new JSDOM(res.body, {
      runScripts: "dangerously",
      url: "https://offline.avana.local/pack.html",
    });
    const doc = dom.window.document;
    (doc.querySelector('[data-nav="mind_map"]') as HTMLButtonElement).click();

    const iframe = doc.querySelector("iframe.mindmap-frame") as HTMLIFrameElement;
    expect(iframe).not.toBeNull();
    const sandboxAttr = iframe.getAttribute("sandbox") || "";
    expect(sandboxAttr).toContain("allow-scripts");
    expect(sandboxAttr).not.toContain("allow-same-origin");
    expect(iframe.srcdoc).toContain("فارماکولوژی قلب");
  });

  it("15. reports mind_map.generated in content-status only for valid completed MindMap belonging to the current user", async () => {
    const app = await buildTestApp();
    const statusUrl = `/v1/organizations/${orgId}/courses/${courseId}/documents/${docId}/content-status`;

    // 1. User without MindMap -> generated: false
    const noMmRes = await app.inject({
      method: "GET",
      url: statusUrl,
      headers: { authorization: ownerCookie },
    });
    expect(noMmRes.statusCode).toBe(200);
    expect(JSON.parse(noMmRes.body).mind_map).toEqual({ generated: false, count: 0 });

    // 2. MindMap belonging to another user -> generated: false for owner
    await personalSummaryStore.createPending({
      userId: otherUserId,
      courseId,
      moduleId,
      contentType: "mind_map",
      version: 1,
      inputSnapshot: {},
      highlightsCount: 0,
      notesCount: 0,
      costToman: 0,
      idempotencyKey: "mm-other-1",
    }).then((rec) =>
      personalSummaryStore.markCompleted(rec.id, makeSampleMindMapPayload() as unknown as Record<string, unknown>),
    );

    const otherMmRes = await app.inject({
      method: "GET",
      url: statusUrl,
      headers: { authorization: ownerCookie },
    });
    expect(otherMmRes.statusCode).toBe(200);
    expect(JSON.parse(otherMmRes.body).mind_map).toEqual({ generated: false, count: 0 });

    // 3. Failed or empty MindMap for owner -> generated: false
    const pendingRec = await personalSummaryStore.createPending({
      userId: ownerUserId,
      courseId,
      moduleId,
      contentType: "mind_map",
      version: 1,
      inputSnapshot: {},
      highlightsCount: 0,
      notesCount: 0,
      costToman: 0,
      idempotencyKey: "mm-owner-failed",
    });
    await personalSummaryStore.markFailed(pendingRec.id, "ai_error");

    const failedMmRes = await app.inject({
      method: "GET",
      url: statusUrl,
      headers: { authorization: ownerCookie },
    });
    expect(failedMmRes.statusCode).toBe(200);
    expect(JSON.parse(failedMmRes.body).mind_map).toEqual({ generated: false, count: 0 });

    // 4. Valid completed MindMap for owner -> generated: true
    const validRec = await personalSummaryStore.createPending({
      userId: ownerUserId,
      courseId,
      moduleId,
      contentType: "mind_map",
      version: 2,
      inputSnapshot: {},
      highlightsCount: 0,
      notesCount: 0,
      costToman: 0,
      idempotencyKey: "mm-owner-valid",
    });
    await personalSummaryStore.markCompleted(
      validRec.id,
      makeSampleMindMapPayload() as unknown as Record<string, unknown>,
    );

    const validMmRes = await app.inject({
      method: "GET",
      url: statusUrl,
      headers: { authorization: ownerCookie },
    });
    expect(validMmRes.statusCode).toBe(200);
    expect(JSON.parse(validMmRes.body).mind_map).toEqual({ generated: true, count: 1 });
  });

  it("16. treats empty lesson draft and quiz with zero questions as NOT generated in content-status", async () => {
    const now = new Date().toISOString();
    await generatedContentStore.create({
      id: randomUUID(),
      organizationId: orgId,
      courseId,
      documentId: docId,
      type: "lesson",
      status: "draft",
      payload: {
        title: "درس خالی",
        contentMarkdown: "   ",
      },
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    await quizStore.create({
      id: randomUUID() as QuizId,
      organizationId: orgId,
      courseId,
      documentId: docId,
      title: "آزمون بدون سوال",
      status: "published",
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    const app = await buildTestApp();
    const statusRes = await app.inject({
      method: "GET",
      url: `/v1/organizations/${orgId}/courses/${courseId}/documents/${docId}/content-status`,
      headers: { authorization: ownerCookie },
    });
    expect(statusRes.statusCode).toBe(200);
    const body = JSON.parse(statusRes.body);
    expect(body.lesson).toEqual({ generated: false, count: 0, accepted: false });
    expect(body.exam).toEqual({ generated: false, count: 0, accepted: false });

    const exportRes = await app.inject({
      method: "POST",
      url: `/v1/organizations/${orgId}/courses/${courseId}/documents/${docId}/pack/export`,
      headers: { authorization: ownerCookie },
      payload: { types: ["lesson", "quiz"] },
    });
    expect(exportRes.statusCode).toBe(400);
  });

  it("17. verifies student access, cross-organization isolation, and org-scoped route without courseId", async () => {
    await seedAllFiveOutputs();
    const now = new Date().toISOString();
    const otherOrgId = randomUUID() as OrganizationId;
    await orgStore.createWithAdminMembership({
      organization: {
        id: otherOrgId,
        name: "Other Org",
        slug: `other-${otherOrgId.slice(0, 6)}`,
        status: "active",
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      membership: {
        id: randomUUID() as OrgMembershipId,
        organizationId: otherOrgId,
        userId: otherUserId,
        role: "organization_admin",
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      auditEvents: [],
    });

    const app = await buildTestApp();

    // Student member (ownerUserId has role "student" in orgId) CAN export already-generated pack without courseId
    const studentRes = await app.inject({
      method: "POST",
      url: `/v1/organizations/${orgId}/documents/${docId}/pack/export`,
      headers: { authorization: ownerCookie },
      payload: { types: ["lesson"] },
    });
    expect(studentRes.statusCode).toBe(200);

    // Cross-org access: admin of otherOrgId trying to export docId from orgId via otherOrgId
    const crossOrgRes = await app.inject({
      method: "POST",
      url: `/v1/organizations/${otherOrgId}/documents/${docId}/pack/export`,
      headers: { authorization: otherCookie },
      payload: { types: ["lesson"] },
    });
    expect(crossOrgRes.statusCode).toBe(404);

    // Non-member trying org-scoped route without courseId
    const nonMemberRes = await app.inject({
      method: "POST",
      url: `/v1/organizations/${orgId}/documents/${docId}/pack/export`,
      headers: { authorization: otherCookie },
      payload: { types: ["lesson"] },
    });
    expect([403, 404]).toContain(nonMemberRes.statusCode);
  });
});
