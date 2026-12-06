import { describe, it, expect } from "vitest";
import { createHash, randomUUID } from "node:crypto";
import {
  DomainError,
  asOrganizationId,
  asUserId,
  asPresentationProjectId,
  asPresentationSlideId,
  asPresentationBatchId,
  type Actor,
  type UUID,
} from "@avana/domain";
import type { ModelGateway, CompletionRequest } from "../modules/generation/gateway/types.js";
import type { PresentationProjectStore } from "../modules/presentation/presentation-store.js";
import type { OrganizationStore } from "../modules/organizations/organization-store.js";
import type { PolicyEngine } from "../modules/policy/policy-engine.js";
import type { ServerCitationValidator } from "../modules/presentation/server-citation-validator.js";
import type { Job } from "bullmq";
import type { StudioExamBatchJobPayload } from "../modules/studio/studio-exam-queue.js";
import {
  GEMINI_MODEL_HYDROGEN_4,
  GEMINI_MODEL_FLASH_3_8,
  GEMINI_MODEL_FLASH_LITE_3_5,
} from "../modules/generation/gateway/model-routing.js";
import { PresentationGenerationService } from "../modules/presentation/presentation-generation-service.js";
import { PresentationGenerationOperationService } from "../modules/presentation/presentation-generation-operation-service.js";
import { InMemoryPresentationGenerationOperationStore } from "../modules/presentation/presentation-generation-operation-store.js";
import { InMemoryPresentationSlideStore } from "../modules/presentation/in-memory-presentation-slide-store.js";
import {
  InMemoryStudioExamStore,
  FencingTokenStaleError,
} from "../modules/studio/studio-exam-store.js";
import { processStudioExamBatchJob } from "../modules/studio/studio-exam-processor.js";

const ORG_ID = asOrganizationId("00000000-0000-4000-8000-000000000001");
const USER_ID = asUserId("00000000-0000-4000-8000-000000000002");
const ADMIN_ACTOR: Actor = {
  userId: USER_ID,
  organizationId: ORG_ID,
  role: "owner",
};

function makeSnapshot(projectId: ReturnType<typeof asPresentationProjectId>, slideId: ReturnType<typeof asPresentationSlideId>, slideIndex: number) {
  const content = "متن مرجع علمی کامل برای اسلاید.";
  return {
    schemaVersion: "1.0.0" as const,
    slideId,
    projectId,
    slideIndex,
    capturedAt: new Date().toISOString(),
    chunks: [
      {
        chunkId: "ref-1",
        referenceId: "ref-1",
        citationLabel: "Ref 1",
        sourceTitle: "مرجع علمی",
        sourceLocation: { startPage: 1, endPage: 1, confidence: "high" as const },
        content,
        contentHash: createHash("sha256").update(content, "utf8").digest("hex"),
      },
    ],
  };
}

function makeAcceptedGatewayResponse(model: string) {
  return {
    text: JSON.stringify({
      title: "اسلاید",
      layoutType: "bullet_list",
      content: [
        {
          type: "bullet_list",
          content: "نکته علمی",
          claims: [{ text: "نکته علمی", evidenceStatus: "supported", chunkIds: ["ref-1"] }],
        },
      ],
      speakerNotes: "یادداشت",
      citations: [{ referenceId: "ref-1", chunkId: "ref-1", quote: "متن مرجع" }],
    }),
    model,
    usage: { inputTokens: 20, outputTokens: 30 },
    finishReason: "stop",
  };
}

function buildPresentationHarness(gateway: ModelGateway) {
  const projId = asPresentationProjectId(randomUUID() as UUID);
  const slideStore = new InMemoryPresentationSlideStore();
  const opStore = new InMemoryPresentationGenerationOperationStore();

  const presSvc = new PresentationGenerationService({
    projectStore: {
      findById: async () => ({
        id: projId,
        organizationId: ORG_ID,
        ownerUserId: USER_ID,
        title: "ارائه علمی",
        status: "ready",
      }),
    } as unknown as PresentationProjectStore,
    slideStore,
    organizationStore: {
      listMembershipsByUserId: async () => [{ organizationId: ORG_ID, role: "owner" }],
    } as unknown as OrganizationStore,
    gateway,
    policy: { can: () => true } as unknown as PolicyEngine,
    citationValidator: {
      validateSlideCitations: async () => ({ valid: true, invalidReferences: [] }),
      validateSpeakerContent: async () => ({ valid: true }),
      validateFullGeneratedSlide: async ({ slide }: { slide: unknown }) => ({
        valid: true,
        authoritativeSlide: slide,
      }),
    } as unknown as ServerCitationValidator,
  });

  const opSvc = new PresentationGenerationOperationService(opStore, slideStore, presSvc);

  async function seedSlide(slideIndex: number) {
    const created = await slideStore.createSlide({
      projectId: projId,
      slideIndex,
      title: `اسلاید ${slideIndex}`,
      rawText: `محتوای اسلاید ${slideIndex}`,
    });
    await slideStore.saveReferenceSnapshot(
      created.id,
      projId,
      makeSnapshot(projId, created.id, slideIndex),
    );
    return created;
  }

  return { projId, slideStore, opStore, presSvc, opSvc, seedSlide };
}

describe("Model Pinning & Fencing Token Regression Suite (In-Memory)", () => {
  describe("1. Presentation: Atomic Batch-Level Model Pinning", () => {
    it("1.1 Concurrent slides in the same batch elect one leader and share the exact same pinned model", async () => {
      const recordedCalls: Array<{ model?: string; disableModelFallback?: boolean }> = [];
      let callCount = 0;

      const gateway: ModelGateway = {
        provider: "gemini",
        model: GEMINI_MODEL_HYDROGEN_4,
        async complete(req: CompletionRequest) {
          callCount += 1;
          recordedCalls.push({
            model: req.model,
            disableModelFallback: req.disableModelFallback,
          });
          // Simulate slow first gateway call while second slide arrives concurrently
          if (callCount === 1) {
            await new Promise((r) => setTimeout(r, 80));
            return makeAcceptedGatewayResponse(GEMINI_MODEL_FLASH_LITE_3_5);
          }
          return makeAcceptedGatewayResponse(req.model ?? GEMINI_MODEL_HYDROGEN_4);
        },
      };

      const { projId, slideStore, opSvc, seedSlide } = buildPresentationHarness(gateway);
      const slide1 = await seedSlide(1);
      const slide2 = await seedSlide(2);
      const batchId = asPresentationBatchId(randomUUID() as UUID);

      const [res1, res2] = await Promise.all([
        opSvc.executeSlideGeneration({ actor: ADMIN_ACTOR, projectId: projId, slideId: slide1.id, batchId }),
        opSvc.executeSlideGeneration({ actor: ADMIN_ACTOR, projectId: projId, slideId: slide2.id, batchId }),
      ]);

      expect(res1.generationResult.model).toBe(GEMINI_MODEL_FLASH_LITE_3_5);
      expect(res2.generationResult.model).toBe(GEMINI_MODEL_FLASH_LITE_3_5);
      expect(recordedCalls[0]).toEqual({ model: undefined, disableModelFallback: false });
      expect(recordedCalls[1]).toEqual({
        model: GEMINI_MODEL_FLASH_LITE_3_5,
        disableModelFallback: true,
      });

      const s1After = await slideStore.findById(slide1.id, projId);
      const s2After = await slideStore.findById(slide2.id, projId);
      expect(s1After?.extractionMetadata.pinnedModel).toBe(GEMINI_MODEL_FLASH_LITE_3_5);
      expect(s2After?.extractionMetadata.pinnedModel).toBe(GEMINI_MODEL_FLASH_LITE_3_5);
      expect(s1After?.extractionMetadata.pinnedBatchId).toBe(batchId);
      expect(s2After?.extractionMetadata.pinnedBatchId).toBe(batchId);
    });

    it("1.2 Two concurrent Workers racing on acquireBatchModelSlot cannot select two different models", async () => {
      const opStore = new InMemoryPresentationGenerationOperationStore();
      const projId = asPresentationProjectId(randomUUID() as UUID);
      const batchId = asPresentationBatchId(randomUUID() as UUID);

      const [slot1, slot2] = await Promise.all([
        opStore.acquireBatchModelSlot({ batchId, projectId: projId, userId: USER_ID, leaseSeconds: 60 }),
        opStore.acquireBatchModelSlot({ batchId, projectId: projId, userId: USER_ID, leaseSeconds: 60 }),
      ]);

      const roles = [slot1.role, slot2.role].sort();
      expect(roles).toEqual(["leader", "wait"]);

      const leaderToken = slot1.role === "leader" ? slot1.lockToken : (slot2 as { role: "leader"; lockToken: string }).lockToken;
      await opStore.pinBatchModel({
        batchId,
        projectId: projId,
        userId: USER_ID,
        model: GEMINI_MODEL_HYDROGEN_4,
        lockToken: leaderToken,
      });

      const followerCheck = await opStore.acquireBatchModelSlot({
        batchId,
        projectId: projId,
        userId: USER_ID,
      });
      expect(followerCheck).toEqual({ role: "pinned", model: GEMINI_MODEL_HYDROGEN_4 });
    });

    it("1.3 Crash after Gateway resolution but before saving first slide still preserves batch model pin", async () => {
      const recordedCalls: Array<{ model?: string; disableModelFallback?: boolean }> = [];
      let callIdx = 0;

      const gateway: ModelGateway = {
        provider: "gemini",
        model: GEMINI_MODEL_HYDROGEN_4,
        async complete(req: CompletionRequest) {
          callIdx += 1;
          recordedCalls.push({
            model: req.model,
            disableModelFallback: req.disableModelFallback,
          });
          if (callIdx === 1) {
            // Gateway succeeds with fallback model, but returns invalid JSON to simulate crash/failure before slide save
            return {
              text: "NOT_VALID_JSON_CRASH",
              model: GEMINI_MODEL_FLASH_LITE_3_5,
              usage: { inputTokens: 10, outputTokens: 5 },
              finishReason: "stop",
            };
          }
          return makeAcceptedGatewayResponse(req.model ?? GEMINI_MODEL_HYDROGEN_4);
        },
      };

      const { projId, slideStore, opStore, opSvc, seedSlide } = buildPresentationHarness(gateway);
      const slide1 = await seedSlide(1);
      const slide2 = await seedSlide(2);
      const batchId = asPresentationBatchId(randomUUID() as UUID);

      // Slide 1 fails during parsing AFTER gateway returned GEMINI_MODEL_FLASH_LITE_3_5
      await expect(
        opSvc.executeSlideGeneration({ actor: ADMIN_ACTOR, projectId: projId, slideId: slide1.id, batchId }),
      ).rejects.toThrow();

      // Batch pin must ALREADY be persisted in operationStore
      const slotAfterCrash = await opStore.acquireBatchModelSlot({
        batchId,
        projectId: projId,
        userId: USER_ID,
      });
      expect(slotAfterCrash).toEqual({ role: "pinned", model: GEMINI_MODEL_FLASH_LITE_3_5 });

      // Slide 2 in the same batch must recover GEMINI_MODEL_FLASH_LITE_3_5 with disableModelFallback=true
      await opSvc.executeSlideGeneration({ actor: ADMIN_ACTOR, projectId: projId, slideId: slide2.id, batchId });
      expect(recordedCalls[1]).toEqual({
        model: GEMINI_MODEL_FLASH_LITE_3_5,
        disableModelFallback: true,
      });

      const s1Failed = await slideStore.findById(slide1.id, projId);
      expect(s1Failed?.extractionMetadata.pinnedModel).toBe(GEMINI_MODEL_FLASH_LITE_3_5);
      expect(s1Failed?.extractionMetadata.pinnedBatchId).toBe(batchId);
    });

    it("1.4 Retry after Restart (new OperationService instance) preserves previous batch model", async () => {
      const recordedCalls: Array<{ model?: string; disableModelFallback?: boolean }> = [];
      const gateway: ModelGateway = {
        provider: "gemini",
        model: GEMINI_MODEL_HYDROGEN_4,
        async complete(req: CompletionRequest) {
          recordedCalls.push({
            model: req.model,
            disableModelFallback: req.disableModelFallback,
          });
          return makeAcceptedGatewayResponse(req.model ?? GEMINI_MODEL_FLASH_LITE_3_5);
        },
      };

      const { projId, slideStore, opStore, presSvc, opSvc, seedSlide } = buildPresentationHarness(gateway);
      const slide1 = await seedSlide(1);
      const slide2 = await seedSlide(2);
      const batchId = asPresentationBatchId(randomUUID() as UUID);

      await opSvc.executeSlideGeneration({ actor: ADMIN_ACTOR, projectId: projId, slideId: slide1.id, batchId });

      // Simulate process restart: instantiate a brand-new OperationService backed by the same persistent stores
      const restartedOpSvc = new PresentationGenerationOperationService(opStore, slideStore, presSvc);
      await restartedOpSvc.executeSlideGeneration({
        actor: ADMIN_ACTOR,
        projectId: projId,
        slideId: slide2.id,
        batchId,
      });

      expect(recordedCalls[1]).toEqual({
        model: GEMINI_MODEL_FLASH_LITE_3_5,
        disableModelFallback: true,
      });
    });

    it("1.5 Prevents transferring pinnedModel from a failed slide in Batch A to a new Batch B", async () => {
      const recordedCalls: Array<{ model?: string; disableModelFallback?: boolean }> = [];
      let callIdx = 0;

      const gateway: ModelGateway = {
        provider: "gemini",
        model: GEMINI_MODEL_HYDROGEN_4,
        async complete(req: CompletionRequest) {
          callIdx += 1;
          recordedCalls.push({
            model: req.model,
            disableModelFallback: req.disableModelFallback,
          });
          if (callIdx === 1) {
            // Batch A initially falls back to 3.5-flash-lite and then fails validation
            return {
              text: "INVALID_JSON",
              model: GEMINI_MODEL_FLASH_LITE_3_5,
              usage: { inputTokens: 10, outputTokens: 5 },
              finishReason: "stop",
            };
          }
          // Batch B should start fresh with primary Hydrogen 4 (NOT inherit 3.5-flash-lite from Batch A)
          return makeAcceptedGatewayResponse(req.model ?? GEMINI_MODEL_HYDROGEN_4);
        },
      };

      const { projId, slideStore, opSvc, seedSlide } = buildPresentationHarness(gateway);
      const slide1 = await seedSlide(1);
      const batchA = asPresentationBatchId(randomUUID() as UUID);
      const batchB = asPresentationBatchId(randomUUID() as UUID);

      // Batch A fails
      await expect(
        opSvc.executeSlideGeneration({ actor: ADMIN_ACTOR, projectId: projId, slideId: slide1.id, batchId: batchA }),
      ).rejects.toThrow();

      const afterBatchA = await slideStore.findById(slide1.id, projId);
      expect(afterBatchA?.extractionMetadata.pinnedBatchId).toBe(batchA);
      expect(afterBatchA?.extractionMetadata.pinnedModel).toBe(GEMINI_MODEL_FLASH_LITE_3_5);

      // Batch B runs on the same failed slide -> must NOT inherit Batch A's pinnedModel
      const resB = await opSvc.executeSlideGeneration({
        actor: ADMIN_ACTOR,
        projectId: projId,
        slideId: slide1.id,
        batchId: batchB,
      });

      expect(recordedCalls[1]).toEqual({ model: undefined, disableModelFallback: false });
      expect(resB.generationResult.model).toBe(GEMINI_MODEL_HYDROGEN_4);

      const afterBatchB = await slideStore.findById(slide1.id, projId);
      expect(afterBatchB?.extractionMetadata.pinnedBatchId).toBe(batchB);
      expect(afterBatchB?.extractionMetadata.pinnedModel).toBe(GEMINI_MODEL_HYDROGEN_4);
    });

    it("1.6 Rejects silent model switching when a batch model is already pinned", async () => {
      let callIdx = 0;
      const gateway: ModelGateway = {
        provider: "gemini",
        model: GEMINI_MODEL_HYDROGEN_4,
        async complete() {
          callIdx += 1;
          if (callIdx === 1) {
            return makeAcceptedGatewayResponse(GEMINI_MODEL_HYDROGEN_4);
          }
          // Simulate a buggy gateway silently returning a different model despite pinnedModel
          return makeAcceptedGatewayResponse(GEMINI_MODEL_FLASH_LITE_3_5);
        },
      };

      const { projId, opSvc, seedSlide } = buildPresentationHarness(gateway);
      const slide1 = await seedSlide(1);
      const slide2 = await seedSlide(2);
      const batchId = asPresentationBatchId(randomUUID() as UUID);

      await opSvc.executeSlideGeneration({ actor: ADMIN_ACTOR, projectId: projId, slideId: slide1.id, batchId });
      await expect(
        opSvc.executeSlideGeneration({ actor: ADMIN_ACTOR, projectId: projId, slideId: slide2.id, batchId }),
      ).rejects.toThrow(/silently replaced/i);
    });
  });

  describe("2. Studio Exam: Fencing Token Lock Ownership", () => {
    type StudioTestStore = InMemoryStudioExamStore & {
      operations: Map<string, { config: Record<string, unknown> }>;
      tasks: Map<string, Record<string, unknown>>;
      batches: Map<string, Record<string, unknown>>;
    };

    function createStudioHarness() {
      const store = new InMemoryStudioExamStore() as unknown as StudioTestStore;
      const opId = randomUUID();
      const taskId = randomUUID();
      const batchId = randomUUID();

      store.operations.set(opId, {
        id: opId,
        quizId: "quiz-1",
        organizationId: ORG_ID,
        status: "processing",
        totalRequestedQuestions: 1,
        totalGeneratedQuestions: 0,
        config: {},
        patternSnapshots: [
          {
            patternId: "pat-1",
            patternVersion: 1,
            title: "مفهومی",
            description: "سؤال مفهومی",
            questionType: "multiple_choice",
            stemStructure: "پرسش",
            optionDesignRules: "۴ گزینه",
            distractorStrategy: "پرت‌کننده",
            exampleStems: [],
          },
        ],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      store.tasks.set(taskId, {
        id: taskId,
        operationId: opId,
        courseId: "course-1",
        moduleId: "mod-1",
        targetQuestionCount: 1,
        generatedQuestionCount: 0,
        status: "processing",
      });
      store.batches.set(batchId, {
        id: batchId,
        taskId,
        batchIndex: 0,
        targetCount: 1,
        generatedCount: 0,
        status: "pending",
        patternAllocations: [{ questionIndex: 1, patternId: "pat-1", patternVersion: 1 }],
        retryCount: 0,
        leaseExpiresAt: null,
      });
      store.getModuleLessonContent = async () => ({
        moduleId: "mod-1",
        moduleTitle: "فصل قلب",
        lessons: [{ id: "l-1", title: "درس ۱", contentMarkdown: "بتابلاکرها ضربان قلب را کاهش می‌دهند و در نارسایی قلبی کاربرد دارند." }],
        combinedMarkdown: "بتابلاکرها ضربان قلب را کاهش می‌دهند و در نارسایی قلبی کاربرد دارند.",
        totalLength: 75,
      });

      return { store, opId, taskId, batchId };
    }

    it("2.1 First attempt acquires lock with a unique fencingToken", async () => {
      const { store, opId, batchId } = createStudioHarness();
      const slot = await store.acquireOperationModelSlot(opId, batchId, 60);

      expect(slot.role).toBe("leader");
      expect(typeof slot.fencingToken).toBe("string");
      expect(slot.fencingToken.length).toBeGreaterThan(0);
      expect(store.operations.get(opId).config.pin_owner).toBe(batchId);
      expect(store.operations.get(opId).config.pin_token).toBe(slot.fencingToken);
    });

    it("2.2 Lease expires and second attempt of the SAME batchId acquires lock with a NEW fencingToken", async () => {
      const { store, opId, batchId } = createStudioHarness();

      const attempt1 = await store.acquireOperationModelSlot(opId, batchId, 1);
      expect(attempt1.role).toBe("leader");

      // Simulate lease expiration
      store.operations.get(opId).config.pin_exp = String(Date.now() - 5000);

      const attempt2 = await store.acquireOperationModelSlot(opId, batchId, 60);
      expect(attempt2.role).toBe("leader");
      expect(attempt2.fencingToken).not.toBe(attempt1.fencingToken);
      expect(store.operations.get(opId).config.pin_token).toBe(attempt2.fencingToken);
    });

    it("2.3 Stale attempt 1 CANNOT release the lock owned by attempt 2 of the same batchId", async () => {
      const { store, opId, batchId } = createStudioHarness();

      const attempt1 = await store.acquireOperationModelSlot(opId, batchId, 1);
      store.operations.get(opId).config.pin_exp = String(Date.now() - 5000);
      const attempt2 = await store.acquireOperationModelSlot(opId, batchId, 60);

      // Attempt 1 wakes up and tries to release using its stale fencingToken
      const releasedByOld = await store.releaseOperationModelLock(
        opId,
        batchId,
        attempt1.fencingToken,
      );
      expect(releasedByOld).toBe(false);

      // Attempt 2's lock MUST remain intact
      expect(store.operations.get(opId).config.pin_owner).toBe(batchId);
      expect(store.operations.get(opId).config.pin_token).toBe(attempt2.fencingToken);
    });

    it("2.4 Stale worker waking up after lease expiry CANNOT overwrite model or status of new attempt", async () => {
      const { store, opId, batchId } = createStudioHarness();

      const attempt1 = await store.acquireOperationModelSlot(opId, batchId, 1);
      store.operations.get(opId).config.pin_exp = String(Date.now() - 5000);
      const attempt2 = await store.acquireOperationModelSlot(opId, batchId, 60);

      // Stale worker tries to pin its model using attempt1's fencingToken -> must fail with FencingTokenStaleError
      await expect(
        store.pinOperationModel(opId, GEMINI_MODEL_FLASH_LITE_3_5, {
          batchId,
          fencingToken: attempt1.fencingToken,
        }),
      ).rejects.toThrow(FencingTokenStaleError);

      expect(store.operations.get(opId).config.pinnedModel).toBeUndefined();

      // New attempt pins its own model using attempt2's fencingToken -> succeeds
      const pinned = await store.pinOperationModel(opId, GEMINI_MODEL_FLASH_3_8, {
        batchId,
        fencingToken: attempt2.fencingToken,
      });
      expect(pinned).toBe(GEMINI_MODEL_FLASH_3_8);
      expect(store.operations.get(opId).config.pinnedModel).toBe(GEMINI_MODEL_FLASH_3_8);

      // Also verify full processor execution: if attempt 1's gateway fails after lease expiry,
      // attempt 1's catch block does NOT release attempt 2's lock
      const { store: s2, opId: op2, taskId: t2, batchId: b2 } = createStudioHarness();
      let attempt2Token: string | undefined;
      let callCount = 0;
      const gateway: ModelGateway = {
        provider: "gemini",
        model: GEMINI_MODEL_FLASH_3_8,
        async complete(req: CompletionRequest) {
          callCount += 1;
          if (callCount === 1) {
            // Simulate lease expiring while attempt 1 is in flight and attempt 2 taking over the model lock
            s2.operations.get(op2)!.config.pin_exp = String(Date.now() - 5000);
            const takeover = await s2.acquireOperationModelSlot(op2, b2, 60);
            if (takeover.role === "leader") {
              attempt2Token = takeover.fencingToken;
            }
            throw new DomainError("service_unavailable", "Transient error in stale attempt 1");
          }
          return {
            text: JSON.stringify({
              questions: [
                {
                  questionIndex: 1,
                  questionType: "multiple_choice",
                  question: "کدام دارو ضربان قلب را کاهش می‌دهد و در نارسایی قلبی تجویز می‌شود؟",
                  choices: ["کارودیلول", "آتروپین", "اپینفرین", "ایزوپروترنول"],
                  correctAnswer: "کارودیلول",
                  explanation: "کارودیلول یک بتابلاکر است که ضربان قلب را کاهش می‌دهد.",
                  difficulty: "medium",
                },
              ],
            }),
            model: req.model ?? GEMINI_MODEL_FLASH_3_8,
            usage: { inputTokens: 10, outputTokens: 20 },
            finishReason: "stop",
          };
        },
      };

      const job = {
        id: "job-fencing-1",
        data: { operationId: op2, taskId: t2, batchId: b2 },
        opts: { attempts: 2 },
        attemptsMade: 0,
      } as unknown as Job<StudioExamBatchJobPayload>;
      await expect(processStudioExamBatchJob(job, { store: s2, gateway, logger: () => {} })).rejects.toThrow();

      // Attempt 2's model lock must STILL be held by attempt2Token!
      expect(s2.operations.get(op2).config.pin_owner).toBe(b2);
      expect(s2.operations.get(op2).config.pin_token).toBe(attempt2Token);
    });

    it("2.5 Normal lock release succeeds when both batchId and fencingToken match current owner", async () => {
      const { store, opId, batchId } = createStudioHarness();

      const slot = await store.acquireOperationModelSlot(opId, batchId, 60);
      expect(slot.role).toBe("leader");

      const released = await store.releaseOperationModelLock(opId, batchId, slot.fencingToken);
      expect(released).toBe(true);
      expect(store.operations.get(opId).config.pin_owner).toBeUndefined();
      expect(store.operations.get(opId).config.pin_token).toBeUndefined();
      expect(store.operations.get(opId).config.pin_exp).toBeUndefined();
    });
  });
});
