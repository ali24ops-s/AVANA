import { describe, it, expect, vi } from "vitest";
import { UnrecoverableError, type Job } from "bullmq";
import {
  DomainError,
  asUserId,
  asCourseId,
  asOrganizationId,
  type Actor,
} from "@avana/domain";
import type { ModelGateway, CompletionRequest, CompletionResult } from "../modules/generation/gateway/types.js";
import { MindMapService } from "../modules/study/mind-map-service.js";
import { PersonalSummaryService } from "../modules/study/personal-summary-service.js";
import { PatternExtractionService } from "../modules/generation/pattern-extraction-service.js";
import { processStudioExamBatchJob } from "../modules/studio/studio-exam-processor.js";
import type { StudioExamBatchJobPayload } from "../modules/studio/studio-exam-queue.js";
import Fastify from "fastify";
import { v1Routes } from "../routes/v1.js";
import { loadApiConfig } from "../config.js";

const SYS_ORG_ID = asOrganizationId("00000000-0000-4000-8000-000000000001");
const USER_ORG_ID = asOrganizationId("00000000-0000-4000-8000-000000000002");
const COURSE_ID = asCourseId("11111111-1111-4111-8111-111111111111");
const MODULE_ID = "22222222-2222-4222-8222-222222222222";
const USER_A = asUserId("33333333-3333-4333-8333-333333333331");
const USER_B = asUserId("33333333-3333-4333-8333-333333333332");
const ACTOR_A: Actor = { userId: USER_A, globalRole: "user" };
const ACTOR_B: Actor = { userId: USER_B, globalRole: "user" };

function createValidSkeletonResponse() {
  return JSON.stringify({
    root: {
      id: "root",
      title: "داروهای بتابلاکر",
      nodeRole: "category",
      children: [
        {
          id: "node_nonselective",
          title: "بتابلاکرهای غیرانتخابی",
          nodeRole: "category",
          children: [
            { id: "node_propranolol", title: "پروپرانولول", nodeRole: "concept", children: [] },
          ],
        },
        {
          id: "node_selective",
          title: "بتابلاکرهای انتخابی بتا۱",
          nodeRole: "category",
          children: [
            { id: "node_metoprolol", title: "متوپرولول", nodeRole: "concept", children: [] },
          ],
        },
      ],
    },
  });
}

function createHydrationResponse(req: CompletionRequest) {
  const userMsg = req.messages.find((m) => m.role === "user")?.content ?? "";
  const ids = ["node_nonselective", "node_propranolol", "node_selective", "node_metoprolol"].filter((id) =>
    userMsg.includes(id),
  );
  return JSON.stringify({
    items: ids.map((id) => ({
      id,
      shortDescription: `توضیح علمی معتبر برای ${id} بر اساس متن منبع.`,
      keyPoints: [`نکته کلیدی ۱ برای ${id}`],
      sourceExcerpt: "پروپرانولول و متوپرولول از داروهای بتابلاکر هستند.",
    })),
  });
}

describe("Gemini RPD Phase 1 Optimizations", () => {
  describe("1. MindMapService Official Shared Cache & Concurrency", () => {
    function setupMindMapEnv(opts?: { courseOrg?: typeof SYS_ORG_ID; courseStatus?: "published" | "draft"; allowAllPolicy?: boolean }) {
      let sourceText =
        "پروپرانولول یک بتابلاکر غیرانتخابی است که گیرنده‌های بتا۱ و بتا۲ را مهار می‌کند و در درمان آریتمی و پرفشاری خون کاربرد دارد. متوپرولول یک بتابلاکر انتخابی بتا۱ است.";
      let gatewayCalls = 0;

      const gateway: ModelGateway = {
        provider: "gemini",
        model: "gemini-3.5-flash-lite",
        async complete(req: CompletionRequest): Promise<CompletionResult> {
          gatewayCalls++;
          // Small delay to exercise concurrent singleflight
          await new Promise((r) => setTimeout(r, 15));
          let text = "{}";
          if (req.promptVersion === "2.0-deep") {
            text = createValidSkeletonResponse();
          } else if (req.promptVersion.startsWith("2.0-hydration")) {
            text = createHydrationResponse(req);
          } else if (req.promptVersion === "2.0-coverage") {
            text = JSON.stringify({ coverageScore: 100, ungroundedNodeIds: [], missingConcepts: [] });
          } else if (req.promptVersion === "2.0-specialized") {
            text = JSON.stringify({
              detailedExplanation: "مینی‌درس تخصصی مکانیسم اثر پروپرانولول بر گیرنده‌های بتا.",
              examples: ["کاهش ضربان قلب در تاکی‌کاردی فوق‌بطنی"],
              examTips: ["در بیماران آسمی منع مصرف دارد"],
              structuredDetails: { drugClass: "بتابلاکر غیرانتخابی" },
            });
          }
          return { text, model: "gemini-3.5-flash-lite", usage: { inputTokens: 100, outputTokens: 100 }, finishReason: "stop" };
        },
      };

      const records: any[] = [];
      const store: any = {
        async findLatestCompleted(userId: string, moduleId: string, contentType: string) {
          return (
            records
              .filter((r) => r.userId === userId && r.moduleId === moduleId && r.contentType === contentType && r.status === "completed")
              .sort((a, b) => b.version - a.version)[0] ?? null
          );
        },
        async findActivePending(userId: string, moduleId: string, contentType: string) {
          return (
            records.find(
              (r) => r.userId === userId && r.moduleId === moduleId && r.contentType === contentType && r.status === "pending",
            ) ?? null
          );
        },
        async findExpiredPending() {
          return [];
        },
        async getNextVersion(userId: string, moduleId: string, contentType: string) {
          const matching = records.filter((r) => r.userId === userId && r.moduleId === moduleId && r.contentType === contentType);
          return matching.length === 0 ? 1 : Math.max(...matching.map((m) => m.version)) + 1;
        },
        async hasValidPaidRecord() {
          return true;
        },
        async createPending(input: any) {
          const rec = { ...input, createdAt: new Date(), updatedAt: new Date(), payload: null, refundStatus: "none", refundTransactionId: null, transactionId: null };
          records.push(rec);
          return rec;
        },
        async updateHeartbeat() {},
        async updateTransactionId(id: string, txId: string) {
          const rec = records.find((r) => r.id === id);
          if (rec) rec.transactionId = txId;
        },
        async markCompleted(id: string, payload: any) {
          const rec = records.find((r) => r.id === id);
          rec.status = "completed";
          rec.payload = payload;
          rec.updatedAt = new Date();
          return rec;
        },
        async updatePayload(id: string, payload: any) {
          const rec = records.find((r) => r.id === id);
          rec.payload = payload;
          rec.updatedAt = new Date();
          return rec;
        },
        async markFailed(id: string) {
          const rec = records.find((r) => r.id === id);
          if (rec) rec.status = "failed";
        },
      };

      const moduleStore: any = {
        async findById(id: string) {
          if (id !== MODULE_ID) return null;
          return { id: MODULE_ID, courseId: COURSE_ID, title: "فصل بتابلاکرها", documentId: null };
        },
      };

      const lessonStore: any = {
        async listByModule() {
          return [{ id: "lesson-1", title: "درس اول", publicationStatus: "published", contentMarkdown: sourceText, sortOrder: 1 }];
        },
      };

      const courseStore: any = {
        async findByIdForUser() {
          return {
            id: COURSE_ID,
            organizationId: opts?.courseOrg ?? SYS_ORG_ID,
            status: opts?.courseStatus ?? "published",
          };
        },
      };

      const service = new MindMapService(
        store,
        gateway,
        moduleStore,
        lessonStore,
        courseStore,
        undefined,
        undefined,
        undefined,
        opts?.allowAllPolicy ? ({ can: () => true } as any) : undefined,
        SYS_ORG_ID,
        () => {},
      );

      return {
        service,
        getGatewayCalls: () => gatewayCalls,
        setSourceText: (t: string) => {
          sourceText = t;
        },
      };
    }

    it("shares generated official MindMap across different users and invalidates on source change", async () => {
      const env = setupMindMapEnv();

      const resA = await env.service.generateMindMap(ACTOR_A, MODULE_ID, "corr-a");
      expect(resA.success).toBe(true);
      const callsAfterUserA = env.getGatewayCalls();
      expect(callsAfterUserA).toBeGreaterThan(0);

      // User B requests same official published module -> 0 additional Gemini calls
      const resB = await env.service.generateMindMap(ACTOR_B, MODULE_ID, "corr-b");
      expect(resB.success).toBe(true);
      expect(env.getGatewayCalls()).toBe(callsAfterUserA);

      // Expand node for User A -> 1 Gemini call
      const expA = await env.service.expandNode(ACTOR_A, MODULE_ID, "node_propranolol");
      expect(expA.success).toBe(true);
      const callsAfterExpandA = env.getGatewayCalls();
      expect(callsAfterExpandA).toBe(callsAfterUserA + 1);

      // Expand same node for User B -> 0 additional Gemini calls (shared official cache)
      const expB = await env.service.expandNode(ACTOR_B, MODULE_ID, "node_propranolol");
      expect(expB.success).toBe(true);
      expect(expB.detailedExplanation).toBe(expA.detailedExplanation);
      expect(env.getGatewayCalls()).toBe(callsAfterExpandA);

      // Source content changes -> cache invalidated, Gemini called again
      env.setSourceText(
        "متن به‌روزرسانی‌شده فصل بتابلاکرها با اطلاعات جدید درباره کارودیلول و بیزوپرولول در نارسایی قلبی مزمن.",
      );
      await env.service.generateMindMap(ACTOR_B, MODULE_ID, "corr-b-2");
      expect(env.getGatewayCalls()).toBeGreaterThan(callsAfterExpandA);
    });

    it("deduplicates concurrent generateMindMap requests (race-safe singleflight)", async () => {
      const env = setupMindMapEnv();
      const users = [1, 2, 3, 4, 5].map((i) => ({
        userId: asUserId(`33333333-3333-4333-8333-33333333330${i}`),
        globalRole: "user" as const,
      }));

      const results = await Promise.all(
        users.map((actor, idx) => env.service.generateMindMap(actor, MODULE_ID, `conc-${idx}`)),
      );
      expect(results.every((r) => r.success)).toBe(true);
      // Pipeline runs once for all 5 concurrent users (4 calls for 1 run, not 20)
      expect(env.getGatewayCalls()).toBe(4);
    });

    it("does NOT share-cache unpublished draft or non-official user courses", async () => {
      const draftEnv = setupMindMapEnv({ courseOrg: SYS_ORG_ID, courseStatus: "draft", allowAllPolicy: true });
      await draftEnv.service.generateMindMap(ACTOR_A, MODULE_ID);
      const callsA = draftEnv.getGatewayCalls();
      await draftEnv.service.generateMindMap(ACTOR_B, MODULE_ID);
      expect(draftEnv.getGatewayCalls()).toBe(callsA * 2);

      const userCourseEnv = setupMindMapEnv({ courseOrg: USER_ORG_ID, courseStatus: "published", allowAllPolicy: true });
      await userCourseEnv.service.generateMindMap(ACTOR_A, MODULE_ID);
      const uCallsA = userCourseEnv.getGatewayCalls();
      await userCourseEnv.service.generateMindMap(ACTOR_B, MODULE_ID);
      expect(userCourseEnv.getGatewayCalls()).toBe(uCallsA * 2);
    });
  });

  describe("2. PersonalSummaryService Input-Hash Deduplication", () => {
    it("skips Gemini and wallet debit when annotations are unchanged, unless forceRegenerate is true", async () => {
      let gatewayCalls = 0;
      const gateway: ModelGateway = {
        provider: "gemini",
        model: "gemini-3.5-flash-lite",
        async complete(): Promise<CompletionResult> {
          gatewayCalls++;
          return {
            text: JSON.stringify({
              kind: "review_summary",
              title: "خلاصه شخصی",
              overview: "مرور نکات",
              estimatedReadingMinutes: 3,
              sections: [
                {
                  title: "بخش ۱",
                  keyPoints: ["نکته ۱"],
                  mechanisms: ["مکانیسم ۱"],
                  classifications: ["رده ۱"],
                  examPoints: ["نکته تستی ۱"],
                },
              ],
              finalTakeaways: ["جمع‌بندی"],
              citationChunkIds: [],
            }),
            model: "gemini-3.5-flash-lite",
            usage: { inputTokens: 50, outputTokens: 50 },
            finishReason: "stop",
          };
        },
      };

      const annotations: any[] = [
        {
          id: "ann-1",
          lessonId: "l1",
          lessonTitle: "درس ۱",
          lessonSortOrder: 1,
          type: "highlight",
          selectedText: "متن هایلایت شده",
          prefix: null,
          suffix: null,
          startOffset: 0,
          endOffset: 10,
          color: "yellow",
          noteText: null,
          createdAt: "2026-11-01T10:00:00Z",
        },
      ];
      const records: any[] = [];
      const store: any = {
        async findAnnotationsForModule() {
          return annotations;
        },
        async findLatestCompleted(userId: string, moduleId: string, contentType: string) {
          return (
            records
              .filter((r) => r.userId === userId && r.moduleId === moduleId && r.contentType === contentType && r.status === "completed")
              .sort((a, b) => b.version - a.version)[0] ?? null
          );
        },
        async findActivePending() {
          return null;
        },
        async findExpiredPending() {
          return [];
        },
        async getNextVersion(userId: string, moduleId: string, contentType: string) {
          return records.filter((r) => r.userId === userId && r.moduleId === moduleId && r.contentType === contentType).length + 1;
        },
        async createPending(input: any) {
          const rec = { ...input, createdAt: new Date(), updatedAt: new Date(), payload: null, refundStatus: "none", refundTransactionId: null, transactionId: null };
          records.push(rec);
          return rec;
        },
        async updateHeartbeat() {},
        async updateTransactionId(id: string, txId: string) {
          const rec = records.find((r) => r.id === id);
          if (rec) rec.transactionId = txId;
        },
        async markCompleted(id: string, payload: any) {
          const rec = records.find((r) => r.id === id);
          rec.status = "completed";
          rec.payload = payload;
          return rec;
        },
        async markFailed(id: string) {
          const rec = records.find((r) => r.id === id);
          if (rec) rec.status = "failed";
        },
      };

      let balance = 10000;
      const walletService: any = {
        async debit(input: { amount: number }) {
          if (balance < input.amount) throw new DomainError("bad_request", "Insufficient balance");
          balance -= input.amount;
          return { transaction: { id: `tx-${Date.now()}` }, balance };
        },
        async refund(input: { amount: number }) {
          balance += input.amount;
          return { transaction: { id: `ref-${Date.now()}` }, balance };
        },
        async getMyWallet() {
          return { balance };
        },
      };

      const service = new PersonalSummaryService(
        store,
        walletService,
        gateway,
        { findById: async () => ({ id: MODULE_ID, courseId: COURSE_ID, title: "فصل ۱", documentId: null }) } as any,
        {} as any,
        { findByIdForUser: async () => ({ id: COURSE_ID, organizationId: SYS_ORG_ID }) } as any,
        undefined,
        undefined,
        SYS_ORG_ID,
      );

      const r1 = await service.generatePersonalSummary(ACTOR_A, MODULE_ID);
      expect(r1.summary.version).toBe(1);
      expect(gatewayCalls).toBe(1);
      expect((await walletService.getMyWallet(ACTOR_A)).balance).toBe(7000);

      // Repeat without changes -> dedup hit: 0 Gemini calls, 0 wallet debit
      const r2 = await service.generatePersonalSummary(ACTOR_A, MODULE_ID);
      expect(r2.summary.version).toBe(1);
      expect(gatewayCalls).toBe(1);
      expect((await walletService.getMyWallet(ACTOR_A)).balance).toBe(7000);

      // Explicit forceRegenerate -> bypasses dedup, generates v2
      const r3 = await service.generatePersonalSummary(ACTOR_A, MODULE_ID, { forceRegenerate: true });
      expect(r3.summary.version).toBe(2);
      expect(gatewayCalls).toBe(2);
      expect((await walletService.getMyWallet(ACTOR_A)).balance).toBe(4000);
    });
  });

  describe("3. PatternExtractionService Hash Cache", () => {
    it("caches identical sample sets across service instances and deduplicates concurrent calls", async () => {
      let gatewayCalls = 0;
      const gateway: ModelGateway = {
        provider: "gemini",
        model: "gemini-3.5-flash-lite",
        async complete(): Promise<CompletionResult> {
          gatewayCalls++;
          await new Promise((r) => setTimeout(r, 10));
          return {
            text: JSON.stringify({
              name: "الگوی بالینی",
              description: "تحلیل کیس دارویی",
              questionStyle: "clinical_vignette",
              cognitiveLevel: "application",
              stemStructure: "سناریو",
              choiceStyle: "چهارگزینه‌ای",
              explanationStyle: "تشریحی",
              difficultyCharacteristics: "متوسط",
              scenarioCharacteristics: "دارای شرح حال",
              systemInstructions: "سؤال بالینی استاندارد بساز",
              confidence: "high",
              warnings: [],
            }),
            model: "gemini-3.5-flash-lite",
            usage: { inputTokens: 100, outputTokens: 100 },
            finishReason: "stop",
          };
        },
      };

      const uniqueSample = `یک بیمار ۶۵ ساله با تنگی نفس مراجعه کرده است (${Date.now()})`;
      const svc1 = new PatternExtractionService({ gateway });
      const svc2 = new PatternExtractionService({ gateway });

      // Concurrent calls with identical samples -> 1 Gemini call
      const [res1, res2] = await Promise.all([
        svc1.extractPattern({ samples: [uniqueSample] }),
        svc2.extractPattern({ samples: [uniqueSample] }),
      ]);
      expect(res1.description).toBe("تحلیل کیس دارویی");
      expect(res2.description).toBe("تحلیل کیس دارویی");
      expect(gatewayCalls).toBe(1);
    });
  });

  describe("4. StudioExamProcessor Non-Retryable Error Handling", () => {
    it("immediately throws UnrecoverableError on rpd_exceeded or unauthorized without BullMQ retry", async () => {
      const handleFinal = vi.fn().mockResolvedValue(undefined);
      const releaseLease = vi.fn().mockResolvedValue(true);

      const store: any = {
        async claimBatch() {
          return {
            claimed: true,
            batch: { id: "b-1", taskId: "t-1", operationId: "op-1", targetCount: 2, generatedCount: 0, status: "processing" },
            task: { id: "t-1", operationId: "op-1", status: "processing", moduleId: MODULE_ID, documentId: null },
            operation: { id: "op-1", organizationId: SYS_ORG_ID, status: "processing" },
            existingQuestions: [],
            fencingToken: 1,
          };
        },
        async getBatchExecutionDetails() {
          return {
            batch: { id: "b-1", taskId: "t-1", operationId: "op-1", batchIndex: 1, targetCount: 1, generatedCount: 0, status: "processing", moduleId: MODULE_ID, patternAllocations: [{ questionIndex: 1, patternId: "p1", patternVersion: 1 }] },
            task: { id: "t-1", operationId: "op-1", status: "processing", moduleId: MODULE_ID, documentId: null },
            operation: {
              id: "op-1",
              organizationId: SYS_ORG_ID,
              status: "processing",
              config: { difficulty: "medium" },
              patternSnapshots: [
                {
                  patternId: "p1",
                  patternVersion: 1,
                  title: "مفهومی",
                  skills: [],
                  systemInstructions: "تولید سؤال مفهومی",
                  examples: [],
                },
              ],
            },
            existingQuestions: [],
          };
        },
        async listPatternsByIds() {
          return [];
        },
        async getModuleLessonContent() {
          return {
            lessons: [],
            combinedMarkdown: "محتوای علمی کافی درباره فارماکوکینتیک و نیمه‌عمر داروها در بدن انسان.",
            totalLength: 100,
          };
        },
        async renewLease() {
          return true;
        },
        async releaseLeaseOnTransientError(...args: any[]) {
          return releaseLease(...args);
        },
        async handleBatchFinalFailureAndReconcile(...args: any[]) {
          return handleFinal(...args);
        },
      };

      const gateway: ModelGateway = {
        provider: "gemini",
        model: "gemini-3.5-flash-lite",
        async complete() {
          throw new DomainError("rate_limit_exceeded", "Daily RPD quota exceeded", {
            reason: "rpd_exceeded",
          });
        },
      };

      const job = {
        id: "job-1",
        data: { batchId: "b-1", taskId: "t-1", operationId: "op-1" },
        opts: { attempts: 2 },
        attemptsMade: 0,
      } as unknown as Job<StudioExamBatchJobPayload>;

      await expect(
        processStudioExamBatchJob(job, { store, gateway, logger: () => {} }),
      ).rejects.toThrow(UnrecoverableError);

      expect(handleFinal).toHaveBeenCalledTimes(1);
      expect(releaseLease).not.toHaveBeenCalled();
    });
  });

  describe("5. Assistant Gateway Fail-Closed Check in v1.ts", () => {
    it("refuses to construct an operational Gemini assistant gateway in production without Redis", async () => {
      const app = Fastify();
      const baseConfig = loadApiConfig({
        ...process.env,
        NODE_ENV: "production",
        AI_PROVIDER: "gemini",
        GEMINI_API_KEY: "AIzaSy-test-key-prod",
        DATABASE_URL: "postgres://user:pass@localhost:5432/db",
        REDIS_URL: "redis://localhost:6379",
        SESSION_SECRET: "a-very-long-production-session-secret-key-32chars",
      });

      await expect(
        app.register(v1Routes, {
          config: baseConfig,
          sessionStore: {} as any,
          userStore: {} as any,
          conversationStore: {} as any,
          lessonStore: {} as any,
          moduleStore: {} as any,
          courseStore: {} as any,
          organizationStore: {} as any,
          // Intentionally omit assistantGateway, adminGateway, gateway, and redis
        }),
      ).rejects.toThrow("Assistant Gemini gateway cannot be initialized without Redis rate limiter in production.");
    });
  });
});
