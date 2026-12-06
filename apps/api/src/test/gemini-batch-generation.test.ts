import { describe, it, expect } from "vitest";
import {
  asDocumentId,
  asOrganizationId,
  asUserId,
  type Actor,
} from "@avana/domain";
import { GenerationService } from "../modules/generation/generation-service.js";
import {
  InMemoryGeneratedContentStore,
  InMemoryGeneratedContentCitationStore,
  InMemoryGenerationChunkStore,
  InMemoryGenerationJobStore,
} from "../modules/generation/test/in-memory-stores.js";
import {
  InMemoryDocumentStore,
  InMemoryDocumentChunkStore,
} from "../modules/learning/test/in-memory-stores.js";
import { adaptToGeminiJsonSchema } from "../modules/generation/gateway/gemini.js";
import type {
  ModelGateway,
  CompletionRequest,
  CompletionResult,
} from "../modules/generation/gateway/types.js";

const ORG_ID = asOrganizationId("00000000-0000-4000-8000-000000000001");
const USER_ID = asUserId("00000000-0000-4000-8000-000000000002");
const DOC_ID = asDocumentId("00000000-0000-4000-8000-000000000003");
const ADMIN_ACTOR: Actor = { userId: USER_ID, globalRole: "admin", organizationId: ORG_ID };

function buildPlanningResponse(chunkIds: string[]) {
  return JSON.stringify({
    kind: "content_plan",
    moduleTitle: "فارماکولوژی قلب و عروق",
    sourceTopics: [
      { id: "t1", title: "بتابلاکرها", description: "مکانیسم و کاربردها", category: "pharmacology", relevantChunkIds: [chunkIds[0]] },
      { id: "t2", title: "مهارکننده‌های ACE", description: "اثر بر سیستم رنین-آنژیوتانسین", category: "pharmacology", relevantChunkIds: [chunkIds[1]] },
      { id: "t3", title: "مسدودکننده‌های کانال کلسیم", description: "دی‌هیدروپیریدین‌ها", category: "pharmacology", relevantChunkIds: [chunkIds[2]] },
    ],
    sessions: [
      {
        index: 0,
        title: "جلسه ۱: بتابلاکرها",
        description: "پروپرانولول و متوپرولول",
        coreConcepts: [{ id: "c1", name: "پروپرانولول", category: "drug", description: "بتابلاکر غیرانتخابی", sourceChunkIds: [chunkIds[0]] }],
        relevantChunkIds: [chunkIds[0]],
        targetFlashcardCount: 2,
        targetQuizCount: 2,
      },
      {
        index: 1,
        title: "جلسه ۲: مهارکننده‌های ACE",
        description: "انالاپریل و کاپتوپریل",
        coreConcepts: [{ id: "c2", name: "انالاپریل", category: "drug", description: "مهار آنزیم مبدل آنژیوتانسین", sourceChunkIds: [chunkIds[1]] }],
        relevantChunkIds: [chunkIds[1]],
        targetFlashcardCount: 2,
        targetQuizCount: 2,
      },
      {
        index: 2,
        title: "جلسه ۳: مسدودکننده‌های کانال کلسیم",
        description: "آملودیپین و وراپامیل",
        coreConcepts: [{ id: "c3", name: "آملودیپین", category: "drug", description: "مهار کانال کلسیم نوع L", sourceChunkIds: [chunkIds[2]] }],
        relevantChunkIds: [chunkIds[2]],
        targetFlashcardCount: 2,
        targetQuizCount: 2,
      },
    ],
    highYieldFacts: [
      { id: "f1", fact: "مهارکننده‌های ACE در بارداری منع مصرف مطلق دارند.", category: "safety", sessionIndex: 1 },
    ],
    citationChunkIds: chunkIds,
  });
}

function makeLessonMarkdown(idx: number, title: string) {
  return `# ${title}\n\nاین درسنامه به بررسی دقیق مکانیسم عمل، فارماکوکینتیک، اندیکاسیون‌های بالینی و عوارض جانبی مبحث شماره ${idx + 1} می‌پردازد. رعایت نکات ایمنی و تداخلات دارویی در بیماران قلبی بسیار حیاتی است.`;
}

function makeCardsForSession(sIdx: number, chunkId: string) {
  return [
    {
      sessionIndex: sIdx,
      question: `مکانیسم اثر اصلی داروی جلسه ${sIdx + 1} چیست؟`,
      answer: `مهار اختصاصی گیرنده هدف در جلسه ${sIdx + 1}`,
      explanation: "بر اساس متن منبع آموزشی",
      cardType: "mechanism" as const,
      difficulty: "medium" as const,
      citationChunkIds: [chunkId],
    },
    {
      sessionIndex: sIdx,
      question: `مهم‌ترین نکته ایمنی داروی جلسه ${sIdx + 1} کدام است؟`,
      answer: `پایش همودینامیک و عوارض اختصاصی در جلسه ${sIdx + 1}`,
      explanation: "بر اساس متن منبع آموزشی",
      cardType: "clinical_reasoning" as const,
      difficulty: "hard" as const,
      citationChunkIds: [chunkId],
    },
  ];
}

function makeQuestionsForSession(sIdx: number, chunkId: string) {
  return [
    {
      sessionIndex: sIdx,
      question: `کدام گزینه درباره مکانیسم اثر داروی محوری در جلسه ${sIdx + 1} صحیح است؟`,
      questionType: "multiple_choice" as const,
      choices: [
        `مهار هدف فارماکولوژیک اصلی جلسه ${sIdx + 1}`,
        "تحریک مستقیم گیرنده نیکوتینی عضلانی",
        "افزایش ترشح آلدوسترون از قشر آدرنال",
        "مهار برگشت‌ناپذیر پمپ پروتون معده",
      ],
      correctAnswer: `مهار هدف فارماکولوژیک اصلی جلسه ${sIdx + 1}`,
      explanation: `پاسخ صحیح گزینه اول است زیرا در جلسه ${sIdx + 1} دارو دقیقاً بر هدف فارماکولوژیک اصلی اثر می‌گذارد و سایر گزینه‌ها مربوط به رده‌های دیگر هستند.`,
      difficulty: "medium" as const,
      citationChunkIds: [chunkId],
    },
    {
      sessionIndex: sIdx,
      question: `در تجویز بالینی داروی جلسه ${sIdx + 1} کدام احتیاط ضروری است؟`,
      questionType: "multiple_choice" as const,
      choices: [
        `پایش منظم فشار خون و عملکرد اندام هدف در جلسه ${sIdx + 1}`,
        "تجویز همزمان دوز سمی دیگوکسین بدون پایش",
        "قطع ناگهانی دارو در بیماران پرخطر بدون مشورت",
        "افزایش دو برابری دوز در نارسایی شدید کلیوی",
      ],
      correctAnswer: `پایش منظم فشار خون و عملکرد اندام هدف در جلسه ${sIdx + 1}`,
      explanation: `پاسخ صحیح گزینه اول است؛ پایش فشار خون و اندام هدف در جلسه ${sIdx + 1} الزامی است و سایر گزینه‌ها از نظر بالینی نادرست و خطرناک‌اند.`,
      difficulty: "hard" as const,
      citationChunkIds: [chunkId],
    },
  ];
}

async function setupDocAndChunks() {
  const docStore = new InMemoryDocumentStore();
  const chunkStore = new InMemoryDocumentChunkStore();
  await docStore.create({
    id: DOC_ID,
    organizationId: ORG_ID,
    ownerUserId: USER_ID,
    originalName: "cardio.pdf",
    mimeType: "application/pdf",
    sizeBytes: 1024,
    storageKey: "cardio.pdf",
    status: "extracted",
    pageCount: 3,
    qualityScore: 90,
    qualityLevel: "high",
    qualityReport: null,
    qualityAnalyzedAt: new Date().toISOString(),
    errorCode: null,
    retryCount: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    deletedAt: null,
  });

  const c1 = "chunk-1";
  const c2 = "chunk-2";
  const c3 = "chunk-3";
  await chunkStore.createMany([
    {
      id: c1,
      documentId: DOC_ID,
      organizationId: ORG_ID,
      sequence: 1,
      startPage: 1,
      endPage: 1,
      heading: "بتابلاکرها",
      content: "پروپرانولول یک بتابلاکر غیرانتخابی است و متوپرولول بتابلاکر انتخابی بتا۱ است که در آریتمی و پرفشاری خون کاربرد دارند.",
      tokenEstimate: 50,
    },
    {
      id: c2,
      documentId: DOC_ID,
      organizationId: ORG_ID,
      sequence: 2,
      startPage: 2,
      endPage: 2,
      heading: "مهارکننده‌های ACE",
      content: "انالاپریل و کاپتوپریل آنزیم مبدل آنژیوتانسین را مهار می‌کنند و در بارداری منع مصرف مطلق دارند.",
      tokenEstimate: 50,
    },
    {
      id: c3,
      documentId: DOC_ID,
      organizationId: ORG_ID,
      sequence: 3,
      startPage: 3,
      endPage: 3,
      heading: "مسدودکننده‌های کانال کلسیم",
      content: "آملودیپین کانال‌های کلسیم نوع L را در عروق مهار می‌کند و وراپامیل اثر قوی بر گره AV دارد.",
      tokenEstimate: 50,
    },
  ]);

  return { docStore, chunkStore, chunkIds: [c1, c2, c3] };
}

describe("Phase 2: Experimental Gemini Batching in GenerationService", () => {
  it("verifies Gemini adaptToGeminiJsonSchema supports sessions_batch, flashcards_batch, and quizzes_batch", () => {
    const sSchema = adaptToGeminiJsonSchema({ type: "sessions_batch" }) as Record<string, unknown>;
    const fSchema = adaptToGeminiJsonSchema({ type: "flashcards_batch" }) as Record<string, unknown>;
    const qSchema = adaptToGeminiJsonSchema({ type: "quizzes_batch" }) as Record<string, unknown>;
    expect(sSchema).not.toBeNull();
    expect(fSchema).not.toBeNull();
    expect(qSchema).not.toBeNull();
    expect(sSchema.required).toContain("sessions");
    expect(fSchema.required).toContain("cards");
    expect(qSchema.required).toContain("questions");
  });

  it("reduces Gemini requests from 11 (3N+2) to 5 when enabled, with identical output counts and quality parity", async () => {
    const { docStore, chunkStore, chunkIds } = await setupDocAndChunks();
    const callsBatch: Array<{ stage?: string; schemaType?: string }> = [];
    const callsSingle: Array<{ stage?: string; schemaType?: string }> = [];

    const makeGateway = (log: Array<{ stage?: string; schemaType?: string }>): ModelGateway => ({
      provider: "gemini",
      model: "gemini-3.5-flash-lite",
      async complete(req: CompletionRequest): Promise<CompletionResult> {
        const schemaType = (req.jsonSchema as { type?: string } | undefined)?.type;
        log.push({ stage: req.stage, schemaType });

        let text = "{}";
        if (req.stage === "planning") {
          text = buildPlanningResponse(chunkIds);
        } else if (req.stage === "lesson") {
          if (schemaType === "sessions_batch") {
            text = JSON.stringify({
              kind: "sessions_batch",
              sessions: [0, 1, 2].map((i) => ({
                index: i,
                title: `جلسه ${i + 1}`,
                contentMarkdown: makeLessonMarkdown(i, `جلسه ${i + 1}`),
                citationChunkIds: [chunkIds[i]],
              })),
            });
          } else {
            const userText = req.messages.find((m) => m.role === "user")?.content ?? "";
            const idx = userText.includes("مهارکننده‌های ACE") ? 1 : userText.includes("کانال کلسیم") ? 2 : 0;
            text = JSON.stringify({
              kind: "lesson",
              title: `جلسه ${idx + 1}`,
              contentMarkdown: makeLessonMarkdown(idx, `جلسه ${idx + 1}`),
              citationChunkIds: [chunkIds[idx]],
            });
          }
        } else if (req.stage === "flashcard") {
          if (schemaType === "flashcards_batch") {
            text = JSON.stringify({
              kind: "flashcards_batch",
              cards: [
                ...makeCardsForSession(0, chunkIds[0]),
                ...makeCardsForSession(1, chunkIds[1]),
                ...makeCardsForSession(2, chunkIds[2]),
              ],
              citationChunkIds: chunkIds,
            });
          } else {
            const userText = req.messages.find((m) => m.role === "user")?.content ?? "";
            const idx = userText.includes("مهارکننده‌های ACE") ? 1 : userText.includes("کانال کلسیم") ? 2 : 0;
            text = JSON.stringify({
              kind: "flashcards",
              cards: makeCardsForSession(idx, chunkIds[idx]),
              citationChunkIds: [chunkIds[idx]],
            });
          }
        } else if (req.stage === "quiz") {
          if (schemaType === "quizzes_batch") {
            text = JSON.stringify({
              kind: "quizzes_batch",
              questions: [
                ...makeQuestionsForSession(0, chunkIds[0]),
                ...makeQuestionsForSession(1, chunkIds[1]),
                ...makeQuestionsForSession(2, chunkIds[2]),
              ],
              citationChunkIds: chunkIds,
            });
          } else {
            const userText = req.messages.find((m) => m.role === "user")?.content ?? "";
            const idx = userText.includes("مهارکننده‌های ACE") ? 1 : userText.includes("کانال کلسیم") ? 2 : 0;
            text = JSON.stringify({
              kind: "quizzes",
              questions: makeQuestionsForSession(idx, chunkIds[idx]),
              citationChunkIds: [chunkIds[idx]],
            });
          }
        } else if (req.stage === "review_summary") {
          text = JSON.stringify({
            kind: "review_summary",
            title: "خلاصه مروری فارماکولوژی قلب",
            overview: "مرور جامع داروهای قلبی",
            estimatedReadingMinutes: 5,
            sections: [{ title: "جمع‌بندی", keyPoints: ["مهارکننده‌های ACE در بارداری ممنوع است."], mechanisms: [], classifications: [], examPoints: [], citationChunkIds: [chunkIds[0]] }],
            finalTakeaways: ["پایش فشار خون"],
            citationChunkIds: chunkIds,
          });
        }

        return {
          text,
          model: "gemini-3.5-flash-lite",
          usage: { inputTokens: 100, outputTokens: 200 },
          finishReason: "stop",
        };
      },
    });

    // 1. Run Single-Item Baseline (feature flag OFF by default)
    const singleContentStore = new InMemoryGeneratedContentStore();
    const singleService = new GenerationService(
      singleContentStore,
      new InMemoryGeneratedContentCitationStore(),
      makeGateway(callsSingle),
      docStore,
      chunkStore,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      ORG_ID,
      new InMemoryGenerationChunkStore(),
      new InMemoryGenerationJobStore(),
    );
    const singleRes = await singleService.generateForDocument(
      ADMIN_ACTOR,
      ORG_ID,
      DOC_ID,
      {
        types: ["lesson", "flashcard", "quiz", "review_summary"],
        generationContext: "admin",
      },
    );

    // 2. Run Gemini Batch (feature flag ON, batchSize = 3)
    const batchContentStore = new InMemoryGeneratedContentStore();
    const batchService = new GenerationService(
      batchContentStore,
      new InMemoryGeneratedContentCitationStore(),
      makeGateway(callsBatch),
      docStore,
      chunkStore,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      ORG_ID,
      new InMemoryGenerationChunkStore(),
      new InMemoryGenerationJobStore(),
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { enabled: true, batchSize: 3 },
    );
    const batchRes = await batchService.generateForDocument(
      ADMIN_ACTOR,
      ORG_ID,
      DOC_ID,
      {
        types: ["lesson", "flashcard", "quiz", "review_summary"],
        generationContext: "admin",
      },
    );

    expect(callsSingle.length).toBe(11); // 1 planning + 3 lesson + 3 flashcard + 3 quiz + 1 review_summary
    expect(callsBatch.length).toBe(5); // 1 planning + 1 sessions_batch + 1 flashcards_batch + 1 quizzes_batch + 1 review_summary
    expect(callsBatch.map((c) => c.schemaType)).toContain("sessions_batch");
    expect(callsBatch.map((c) => c.schemaType)).toContain("flashcards_batch");
    expect(callsBatch.map((c) => c.schemaType)).toContain("quizzes_batch");

    // Parity assertions
    expect(batchRes.contents.length).toBe(singleRes.contents.length);
    const singleFlashcards = singleRes.contents.find((c) => c.type === "flashcard")?.payload as { cards: unknown[] };
    const batchFlashcards = batchRes.contents.find((c) => c.type === "flashcard")?.payload as { cards: unknown[] };
    expect(batchFlashcards.cards.length).toBe(singleFlashcards.cards.length);
    expect(batchFlashcards.cards.length).toBe(6);

    const singleQuizzes = singleRes.contents.find((c) => c.type === "quiz")?.payload as { questions: unknown[] };
    const batchQuizzes = batchRes.contents.find((c) => c.type === "quiz")?.payload as { questions: unknown[] };
    expect(batchQuizzes.questions.length).toBe(singleQuizzes.questions.length);
    expect(batchQuizzes.questions.length).toBe(6);

    // Immediate disablement via setGeminiBatchConfig
    batchService.setGeminiBatchConfig({ enabled: false });
    const callsDisabled: Array<{ stage?: string; schemaType?: string }> = [];
    const disabledService = new GenerationService(
      new InMemoryGeneratedContentStore(),
      new InMemoryGeneratedContentCitationStore(),
      makeGateway(callsDisabled),
      docStore,
      chunkStore,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      ORG_ID,
      new InMemoryGenerationChunkStore(),
      new InMemoryGenerationJobStore(),
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { enabled: true, batchSize: 3 },
    );
    disabledService.setGeminiBatchConfig({ enabled: false });
    await disabledService.generateForDocument(
      ADMIN_ACTOR,
      ORG_ID,
      DOC_ID,
      {
        types: ["lesson", "flashcard", "quiz", "review_summary"],
        generationContext: "admin",
      },
    );
    expect(callsDisabled.length).toBe(11);
  });

  it("falls back ONLY failed/missing items to single-item generation and preserves succeeded items without regeneration", async () => {
    const { docStore, chunkStore, chunkIds } = await setupDocAndChunks();
    const callLog: Array<{ stage?: string; schemaType?: string; prompt: string }> = [];

    const gateway: ModelGateway = {
      provider: "gemini",
      model: "gemini-3.5-flash-lite",
      async complete(req: CompletionRequest): Promise<CompletionResult> {
        const schemaType = (req.jsonSchema as { type?: string } | undefined)?.type;
        const userText = req.messages.find((m) => m.role === "user")?.content ?? "";
        callLog.push({ stage: req.stage, schemaType, prompt: userText });

        if (req.stage === "planning") {
          return { text: buildPlanningResponse(chunkIds), model: "gemini-3.5-flash-lite", usage: { inputTokens: 50, outputTokens: 50 }, finishReason: "stop" };
        }
        if (req.stage === "lesson") {
          if (schemaType === "sessions_batch") {
            // Deliberately omit session index 1 (partial batch failure)
            return {
              text: JSON.stringify({
                kind: "sessions_batch",
                sessions: [0, 2].map((i) => ({
                  index: i,
                  title: `جلسه ${i + 1}`,
                  contentMarkdown: makeLessonMarkdown(i, `جلسه ${i + 1}`),
                  citationChunkIds: [chunkIds[i]],
                })),
              }),
              model: "gemini-3.5-flash-lite",
              usage: { inputTokens: 100, outputTokens: 150 },
              finishReason: "stop",
            };
          }
          // Single-item fallback for session 1 ONLY
          return {
            text: JSON.stringify({
              kind: "lesson",
              title: "جلسه ۲",
              contentMarkdown: makeLessonMarkdown(1, "جلسه ۲"),
              citationChunkIds: [chunkIds[1]],
            }),
            model: "gemini-3.5-flash-lite",
            usage: { inputTokens: 50, outputTokens: 80 },
            finishReason: "stop",
          };
        }
        if (req.stage === "flashcard") {
          if (schemaType === "flashcards_batch") {
            // Simulate truncated batch response (finishReason: "length")
            return {
              text: JSON.stringify({ kind: "flashcards_batch", cards: makeCardsForSession(0, chunkIds[0]) }),
              model: "gemini-3.5-flash-lite",
              usage: { inputTokens: 100, outputTokens: 100 },
              finishReason: "length",
            };
          }
          const idx = userText.includes("مهارکننده‌های ACE") ? 1 : userText.includes("کانال کلسیم") ? 2 : 0;
          return {
            text: JSON.stringify({ kind: "flashcards", cards: makeCardsForSession(idx, chunkIds[idx]), citationChunkIds: [chunkIds[idx]] }),
            model: "gemini-3.5-flash-lite",
            usage: { inputTokens: 40, outputTokens: 60 },
            finishReason: "stop",
          };
        }
        if (req.stage === "quiz") {
          if (schemaType === "quizzes_batch") {
            // Simulate timeout on batch quiz
            throw new Error("Gemini API request timed out after 180000ms");
          }
          const idx = userText.includes("مهارکننده‌های ACE") ? 1 : userText.includes("کانال کلسیم") ? 2 : 0;
          return {
            text: JSON.stringify({ kind: "quizzes", questions: makeQuestionsForSession(idx, chunkIds[idx]), citationChunkIds: [chunkIds[idx]] }),
            model: "gemini-3.5-flash-lite",
            usage: { inputTokens: 40, outputTokens: 60 },
            finishReason: "stop",
          };
        }
        return {
          text: JSON.stringify({
            kind: "review_summary",
            title: "خلاصه مروری",
            overview: "مرور",
            estimatedReadingMinutes: 3,
            sections: [{ title: "بخش", keyPoints: ["نکته"], mechanisms: [], classifications: [], examPoints: [], citationChunkIds: [chunkIds[0]] }],
            finalTakeaways: ["جمع‌بندی"],
            citationChunkIds: chunkIds,
          }),
          model: "gemini-3.5-flash-lite",
          usage: { inputTokens: 50, outputTokens: 50 },
          finishReason: "stop",
        };
      },
    };

    const service = new GenerationService(
      new InMemoryGeneratedContentStore(),
      new InMemoryGeneratedContentCitationStore(),
      gateway,
      docStore,
      chunkStore,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      ORG_ID,
      new InMemoryGenerationChunkStore(),
      new InMemoryGenerationJobStore(),
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { enabled: true, batchSize: 3 },
    );

    const res = await service.generateForDocument(
      ADMIN_ACTOR,
      ORG_ID,
      DOC_ID,
      {
        types: ["lesson", "flashcard", "quiz", "review_summary"],
        generationContext: "admin",
      },
    );

    expect(res.contents.length).toBe(4);
    // Lesson stage: 1 batch call + ONLY 1 single-item fallback call (for session 1; sessions 0 and 2 were NOT regenerated!)
    const lessonCalls = callLog.filter((c) => c.stage === "lesson");
    expect(lessonCalls.length).toBe(2);
    expect(lessonCalls[0].schemaType).toBe("sessions_batch");
    expect(lessonCalls[1].schemaType).toBe("session");

    // Flashcard stage: 1 truncated batch call (rejected) + 3 single-item fallback calls
    const flashcardCalls = callLog.filter((c) => c.stage === "flashcard");
    expect(flashcardCalls.length).toBe(4);
    expect(flashcardCalls[0].schemaType).toBe("flashcards_batch");

    // Quiz stage: 1 timed-out batch call + 3 single-item fallback calls
    const quizCalls = callLog.filter((c) => c.stage === "quiz");
    expect(quizCalls.length).toBe(4);
    expect(quizCalls[0].schemaType).toBe("quizzes_batch");
  });
});
