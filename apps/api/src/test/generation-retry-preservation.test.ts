/**
 * Regression Tests: Generation Retry Settings Preservation (Backend).
 *
 * Covers:
 * 1. Only lesson -> fail -> Retry -> only lesson
 * 2. Only flashcard -> fail -> Retry -> only flashcard
 * 3. Lesson + quiz -> fail -> Retry -> only lesson + quiz
 * 4. All outputs (including legacy type = "all") -> fail -> Retry -> all outputs
 * 5. Consecutive retries preserve initial requestedTypes
 * 6. Worker restart / job recovery preserves requestedTypes from generation_jobs
 * 7. Incomplete / invalid job settings block retry with explicit error instead of falling back to all outputs
 * 10. Admin retry (POST /v1/admin/generation/:id/retry) uses generation_jobs metadata, not generated_contents.payload
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import { createApp } from "../server/createApp.js";
import { loadApiConfig } from "../config.js";
import {
  asCourseId,
  asDocumentId,
  asGenerationJobId,
  asOrganizationId,
  asUserId,
  normalizeRequestedContentTypes,
  type Actor,
  type GenerationJobId,
} from "@avana/domain";
import { adminRoutes } from "../modules/admin/admin-routes.js";
import { InMemoryAdminStore } from "../modules/admin/in-memory-stores.js";
import type { AdminGenerationDetail } from "../modules/admin/admin-store.js";
import { SessionService } from "../modules/identity/index.js";
import { InMemorySessionStore, InMemoryUserStore } from "../modules/identity/test/in-memory-stores.js";
import { InMemoryOrganizationStore } from "../modules/organizations/test/in-memory-stores.js";
import { InMemoryGenerationQueue } from "../modules/generation/generation-queue.js";
import {
  InMemoryGeneratedContentStore,
  InMemoryGeneratedContentCitationStore,
  InMemoryGenerationJobStore,
  InMemoryGenerationChunkStore,
} from "../modules/generation/test/in-memory-stores.js";
import { InMemoryDocumentStore, InMemoryDocumentChunkStore } from "../modules/learning/test/in-memory-stores.js";
import { GenerationProgressService } from "../modules/generation/generation-progress-service.js";
import { InMemoryGenerationProgressStore } from "../modules/generation/generation-progress-store.js";
import { GenerationService } from "../modules/generation/generation-service.js";
import { MockModelGateway } from "../modules/generation/gateway/mock.js";
import { processGenerationJob } from "../modules/generation/generation-processor.js";
import type { Job } from "bullmq";

describe("Generation Retry Settings Preservation (Backend)", () => {
  const orgId = asOrganizationId("00000000-0000-0000-0000-000000000001");
  const courseId = asCourseId("00000000-0000-0000-0000-000000000002");
  const docId = asDocumentId("00000000-0000-0000-0000-000000000003");
  const adminUserId = asUserId("00000000-0000-0000-0000-000000000099");

  const actor: Actor = {
    userId: adminUserId,
    role: "platform_admin",
    globalRole: "platform_admin",
  };

  let adminStore: InMemoryAdminStore;
  let jobStore: InMemoryGenerationJobStore;
  let queue: InMemoryGenerationQueue;
  let documentStore: InMemoryDocumentStore;
  let chunkStore: InMemoryDocumentChunkStore;
  let contentStore: InMemoryGeneratedContentStore;
  let citationStore: InMemoryGeneratedContentCitationStore;
  let chunkRecordStore: InMemoryGenerationChunkStore;
  let progressStore: InMemoryGenerationProgressStore;
  let progressService: GenerationProgressService;
  let generationService: GenerationService;

  beforeEach(async () => {
    adminStore = new InMemoryAdminStore();
    jobStore = new InMemoryGenerationJobStore();
    queue = new InMemoryGenerationQueue(jobStore);
    documentStore = new InMemoryDocumentStore();
    chunkStore = new InMemoryDocumentChunkStore();
    contentStore = new InMemoryGeneratedContentStore();
    citationStore = new InMemoryGeneratedContentCitationStore();
    chunkRecordStore = new InMemoryGenerationChunkStore();
    progressStore = new InMemoryGenerationProgressStore();
    progressService = new GenerationProgressService(progressStore);

    generationService = new GenerationService(
      contentStore,
      citationStore,
      new MockModelGateway(),
      documentStore,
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
      undefined,
      chunkRecordStore,
      jobStore,
      progressService,
    );

    await documentStore.insert({
      id: docId,
      organizationId: orgId,
      ownerUserId: adminUserId,
      courseId,
      originalName: "pharmacology.pdf",
      mimeType: "application/pdf",
      sizeBytes: 1024,
      storagePath: "/tmp/pharmacology.pdf",
      sha256: "abc123",
      status: "extracted",
      retryCount: 0,
      errorCode: null,
      deletedAt: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    await chunkStore.insert({
      id: "00000000-0000-0000-0000-000000000010" as any,
      documentId: docId,
      chunkIndex: 0,
      content: "Sample medical text about beta blockers and mechanism of action.",
      tokenEstimate: 20,
      pageNumber: 1,
      createdAt: new Date().toISOString(),
    });
  });

  async function buildAdminApp() {
    const config = loadApiConfig();
    config.logging.level = "silent";
    config.session.maxAgeMs = 86400000;

    const orgStore = new InMemoryOrganizationStore();
    const userStore = new InMemoryUserStore(orgStore);
    const sessionStore = new InMemorySessionStore();
    const sessionService = new SessionService(sessionStore, config.session);

    const createdUser = await userStore.createUserWithPassword({
      email: "admin@avana.ir",
      passwordHash: "x",
    });
    createdUser.globalRole = "platform_admin";
    createdUser.role = "platform_admin";
    userStore.insert({ ...createdUser });
    const session = await sessionService.createSession(createdUser.id);

    const app = createApp({ config });
    await app.register(adminRoutes, {
      prefix: "/v1/admin",
      adminStore,
      generationQueue: queue,
      generationJobStore: jobStore,
      sessionService,
      userStore,
      organizationStore: orgStore,
    } as any);
    return { app, sessionToken: session.sessionToken };
  }

  function seedAdminJob(detail: Partial<AdminGenerationDetail> & { id: string; type: string; status: string }) {
    const base: AdminGenerationDetail = {
      id: detail.id,
      type: detail.type,
      status: detail.status,
      organizationId: orgId,
      documentId: docId,
      courseId,
      createdAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
      user: { id: adminUserId, email: "admin@avana.ir" },
      document: { id: docId, originalName: "pharmacology.pdf" },
      course: { id: courseId, name: "Pharmacology" },
      organization: { id: orgId, name: "Avana" },
      ...detail,
    };
    vi.spyOn(adminStore, "getGenerationJob").mockResolvedValue(base);
    vi.spyOn(adminStore, "retryGenerationJob").mockResolvedValue(undefined);
  }

  it("Scenario 1 & 10: Admin retry of failed 'lesson'-only job (even without generated_contents.payload) enqueues ONLY 'lesson'", async () => {
    const { app, sessionToken } = await buildAdminApp();
    seedAdminJob({
      id: "00000000-0000-0000-0000-000000000101",
      type: "lesson",
      status: "failed",
      payload: undefined, // Failed before any generated_contents were written!
    });

    const res = await app.inject({
      method: "POST",
      url: "/v1/admin/generation/00000000-0000-0000-0000-000000000101/retry",
      headers: { authorization: `Bearer ${sessionToken}` },
    });

    expect(res.statusCode).toBe(200);
    expect(queue.jobs).toHaveLength(1);
    expect(queue.jobs[0].payload.types).toEqual(["lesson"]);
    expect(queue.jobs[0].payload.documentId).toBe(docId);
    expect(queue.jobs[0].payload.courseId).toBe(courseId);
    expect(queue.jobs[0].payload.organizationId).toBe(orgId);
  });

  it("Scenario 2: Admin retry of failed 'flashcard'-only job enqueues ONLY 'flashcard'", async () => {
    const { app, sessionToken } = await buildAdminApp();
    seedAdminJob({
      id: "00000000-0000-0000-0000-000000000102",
      type: "flashcard",
      status: "failed",
    });

    const res = await app.inject({
      method: "POST",
      url: "/v1/admin/generation/00000000-0000-0000-0000-000000000102/retry",
      headers: { authorization: `Bearer ${sessionToken}` },
    });

    expect(res.statusCode).toBe(200);
    expect(queue.jobs).toHaveLength(1);
    expect(queue.jobs[0].payload.types).toEqual(["flashcard"]);
  });

  it("Scenario 3: Admin retry of stopped 'lesson,quiz' job enqueues ONLY ['lesson', 'quiz']", async () => {
    const { app, sessionToken } = await buildAdminApp();
    seedAdminJob({
      id: "00000000-0000-0000-0000-000000000103",
      type: "lesson,quiz",
      status: "stopped",
      questionPatternId: "00000000-0000-0000-0000-000000000777",
      questionPatternVersion: 2,
    });

    const res = await app.inject({
      method: "POST",
      url: "/v1/admin/generation/00000000-0000-0000-0000-000000000103/retry",
      headers: { authorization: `Bearer ${sessionToken}` },
    });

    expect(res.statusCode).toBe(200);
    expect(queue.jobs).toHaveLength(1);
    expect(queue.jobs[0].payload.types).toEqual(["lesson", "quiz"]);
    expect(queue.jobs[0].payload.questionPatternId).toBe("00000000-0000-0000-0000-000000000777");
    expect(queue.jobs[0].payload.questionPatternVersion).toBe(2);
  });

  it("Scenario 4: Legacy job with type='all' normalizes to all 4 canonical types and retries all 4", async () => {
    expect(normalizeRequestedContentTypes("all")).toEqual([
      "lesson",
      "flashcard",
      "quiz",
      "review_summary",
    ]);

    const { app, sessionToken } = await buildAdminApp();
    seedAdminJob({
      id: "00000000-0000-0000-0000-000000000104",
      type: "all",
      status: "failed",
    });

    const res = await app.inject({
      method: "POST",
      url: "/v1/admin/generation/00000000-0000-0000-0000-000000000104/retry",
      headers: { authorization: `Bearer ${sessionToken}` },
    });

    expect(res.statusCode).toBe(200);
    expect(queue.jobs).toHaveLength(1);
    expect(queue.jobs[0].payload.types).toEqual([
      "lesson",
      "flashcard",
      "quiz",
      "review_summary",
    ]);
  });

  it("Scenario 5: Multiple consecutive retries preserve initial 'lesson'-only selection without drift", async () => {
    const { app, sessionToken } = await buildAdminApp();
    seedAdminJob({
      id: "00000000-0000-0000-0000-000000000105",
      type: "lesson",
      status: "failed",
    });

    for (let i = 0; i < 3; i++) {
      const res = await app.inject({
        method: "POST",
        url: "/v1/admin/generation/00000000-0000-0000-0000-000000000105/retry",
        headers: { authorization: `Bearer ${sessionToken}` },
      });
      expect(res.statusCode).toBe(200);
    }

    expect(queue.jobs).toHaveLength(3);
    for (const enqueued of queue.jobs) {
      expect(enqueued.payload.types).toEqual(["lesson"]);
    }
  });

  it("Scenario 6: Worker restart / job recovery preserves requestedTypes from generation_jobs in both processor and active-generations", async () => {
    const jobId = asGenerationJobId("00000000-0000-0000-0000-000000000201");
    const now = new Date().toISOString();

    await jobStore.create({
      id: jobId,
      organizationId: orgId,
      documentId: docId,
      courseId,
      type: "lesson",
      status: "queued",
      generationKey: "doc:retry-test:1",
      jobId,
      attempts: 0,
      errorCode: null,
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
      startedAt: null,
      completedAt: null,
      deletedAt: null,
    });
    await progressService.fail(docId, orgId, "Worker restarted");

    // 1. Active generations endpoint exposes requestedTypes & latestJobId
    const activeItems = await generationService.getActiveGenerations(actor, orgId, courseId);
    expect(activeItems).toHaveLength(1);
    expect(activeItems[0].latestJobId).toBe(jobId);
    expect(activeItems[0].requestedTypes).toEqual(["lesson"]);

    // 2. Processor with missing data.types recovers from generation_jobs.type ('lesson'), NOT all outputs
    const generateSpy = vi
      .spyOn(generationService, "generateForDocument")
      .mockResolvedValue({ contents: [], document_status: "review_pending" });

    await processGenerationJob(
      {
        id: jobId,
        name: "generate",
        data: {
          actorUserId: adminUserId,
          actorRole: "platform_admin",
          organizationId: orgId,
          documentId: docId,
          courseId,
          // types intentionally omitted to simulate incomplete queue payload recovery
        },
      } as unknown as Job,
      {
        generationService,
        adminGenerationService: generationService,
        generationJobStore: jobStore,
        generationProgressService: progressService,
      },
    );

    expect(generateSpy).toHaveBeenCalledTimes(1);
    expect(generateSpy.mock.calls[0][3]?.types).toEqual(["lesson"]);
  });

  it("Scenario 7: Incomplete or invalid job settings block retry with explicit error instead of falling back to all outputs", async () => {
    const { app, sessionToken } = await buildAdminApp();
    seedAdminJob({
      id: "00000000-0000-0000-0000-000000000107",
      type: "",
      status: "failed",
    });

    const res = await app.inject({
      method: "POST",
      url: "/v1/admin/generation/00000000-0000-0000-0000-000000000107/retry",
      headers: { authorization: `Bearer ${sessionToken}` },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe("invalid_job_configuration");
    expect(queue.jobs).toHaveLength(0);

    // Also verify processor rejects empty/invalid types when generation_jobs.type is invalid
    const badJobId = "00000000-0000-0000-0000-000000000207" as GenerationJobId;
    const now = new Date().toISOString();
    await jobStore.create({
      id: badJobId,
      organizationId: orgId,
      documentId: docId,
      courseId,
      type: "invalid_type",
      status: "queued",
      generationKey: "doc:bad:1",
      jobId: badJobId,
      attempts: 0,
      errorCode: null,
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
      startedAt: null,
      completedAt: null,
      deletedAt: null,
    });

    await expect(
      processGenerationJob(
        {
          id: badJobId,
          name: "generate",
          data: {
            actorUserId: adminUserId,
            actorRole: "platform_admin",
            organizationId: orgId,
            documentId: docId,
            courseId,
          },
        } as unknown as Job,
        {
          generationService,
          adminGenerationService: generationService,
          generationJobStore: jobStore,
          generationProgressService: progressService,
        },
      ),
    ).rejects.toThrow(/نامعتبر یا ناقص/);
  });

  it("Job Matching Scenarios 1-6: handles matching courseId, mismatched courseId, null doc.courseId, multiple jobs, and strict org/doc isolation", async () => {
    const otherOrgId = asOrganizationId("00000000-0000-0000-0000-000000000999");
    const otherCourseId = asCourseId("00000000-0000-0000-0000-000000000888");
    const otherDocId = asDocumentId("00000000-0000-0000-0000-000000000777");

    // 1. Cross-org and cross-doc jobs must NEVER be selected
    await jobStore.create({
      id: asGenerationJobId("00000000-0000-0000-0000-000000000301"),
      organizationId: otherOrgId,
      documentId: docId,
      courseId,
      type: "quiz",
      status: "failed",
      generationKey: null,
      jobId: null,
      attempts: 1,
      errorCode: null,
      errorMessage: null,
      createdAt: "2026-12-09T10:00:00.000Z",
      updatedAt: "2026-12-09T10:00:00.000Z",
      startedAt: null,
      completedAt: null,
      deletedAt: null,
    });
    await jobStore.create({
      id: asGenerationJobId("00000000-0000-0000-0000-000000000302"),
      organizationId: orgId,
      documentId: otherDocId,
      courseId,
      type: "flashcard",
      status: "failed",
      generationKey: null,
      jobId: null,
      attempts: 1,
      errorCode: null,
      errorMessage: null,
      createdAt: "2026-12-09T10:05:00.000Z",
      updatedAt: "2026-12-09T10:05:00.000Z",
      startedAt: null,
      completedAt: null,
      deletedAt: null,
    });

    await progressService.fail(docId, orgId, "Failed");

    // With only cross-org/cross-doc jobs, active-generations and content-status must return undefined
    let active = await generationService.getActiveGenerations(actor, orgId, courseId);
    expect(active).toHaveLength(1);
    expect(active[0].latestJobId).toBeNull();
    expect(active[0].requestedTypes).toBeUndefined();

    // 2. Add a job on a DIFFERENT courseId for the same (docId, orgId) -> must NOT be selected when doc has courseId
    const mismatchedCourseJobId = asGenerationJobId("00000000-0000-0000-0000-000000000303");
    await jobStore.create({
      id: mismatchedCourseJobId,
      organizationId: orgId,
      documentId: docId,
      courseId: otherCourseId,
      type: "lesson",
      status: "failed",
      generationKey: null,
      jobId: null,
      attempts: 1,
      errorCode: null,
      errorMessage: null,
      createdAt: "2026-12-09T10:10:00.000Z",
      updatedAt: "2026-12-09T10:10:00.000Z",
      startedAt: null,
      completedAt: null,
      deletedAt: null,
    });

    const statusWithMismatchedCourse = await generationService.getDocumentContentStatus(
      actor,
      orgId,
      docId,
      courseId,
    );
    expect(statusWithMismatchedCourse.latest_job).toBeNull();
    expect(statusWithMismatchedCourse.requested_types).toBeUndefined();

    active = await generationService.getActiveGenerations(actor, orgId, courseId);
    expect(active).toHaveLength(1);
    expect(active[0].latestJobId).toBeNull();
    expect(active[0].requestedTypes).toBeUndefined();

    // 3. Add a newer job matching doc.courseId -> courseId match takes precedence, and newer job wins
    const matchingCourseJobId = asGenerationJobId("00000000-0000-0000-0000-000000000304");
    await jobStore.create({
      id: matchingCourseJobId,
      organizationId: orgId,
      documentId: docId,
      courseId,
      type: "lesson,quiz",
      status: "stopped",
      generationKey: null,
      jobId: null,
      attempts: 1,
      errorCode: null,
      errorMessage: null,
      createdAt: "2026-12-09T10:20:00.000Z",
      updatedAt: "2026-12-09T10:20:00.000Z",
      startedAt: null,
      completedAt: null,
      deletedAt: null,
    });

    active = await generationService.getActiveGenerations(actor, orgId, courseId);
    expect(active[0].latestJobId).toBe(matchingCourseJobId);
    expect(active[0].requestedTypes).toEqual(["lesson", "quiz"]);

    // 4. When document.courseId is null, courseId is recovered from the valid job
    const existingDoc = await documentStore.findByIdForOrganization(docId, orgId);
    await documentStore.update({ ...existingDoc!, courseId: undefined });

    active = await generationService.getActiveGenerations(actor, orgId);
    const recoveredItem = active.find((i) => i.documentId === docId);
    expect(recoveredItem?.latestJobId).toBe(matchingCourseJobId);
    expect(recoveredItem?.courseId).toBe(courseId);
    expect(recoveredItem?.requestedTypes).toEqual(["lesson", "quiz"]);
  });

  it("Risk 1: Job with status='succeeded' is NOT selected as Retry source when progress='failed'", async () => {
    const succeededJobId = asGenerationJobId("00000000-0000-0000-0000-000000000401");
    await jobStore.create({
      id: succeededJobId,
      organizationId: orgId,
      documentId: docId,
      courseId,
      type: "lesson",
      status: "succeeded",
      generationKey: null,
      jobId: null,
      attempts: 1,
      errorCode: null,
      errorMessage: null,
      createdAt: "2026-12-09T11:00:00.000Z",
      updatedAt: "2026-12-09T11:00:00.000Z",
      startedAt: "2026-12-09T11:00:00.000Z",
      completedAt: "2026-12-09T11:01:00.000Z",
      deletedAt: null,
    });

    await progressService.fail(docId, orgId, "Subsequent run failed before job creation");

    const contentStatus = await generationService.getDocumentContentStatus(
      actor,
      orgId,
      docId,
      courseId,
    );
    expect(contentStatus.generationProgress?.status).toBe("failed");
    expect(contentStatus.latest_job).toBeNull();
    expect(contentStatus.requested_types).toBeUndefined();

    const active = await generationService.getActiveGenerations(actor, orgId, courseId);
    expect(active).toHaveLength(1);
    expect(active[0].status).toBe("failed");
    expect(active[0].latestJobId).toBeNull();
    expect(active[0].requestedTypes).toBeUndefined();

    // If a newer failed job exists after the succeeded job, that newer failed job IS selected
    const newerFailedJobId = asGenerationJobId("00000000-0000-0000-0000-000000000402");
    await jobStore.create({
      id: newerFailedJobId,
      organizationId: orgId,
      documentId: docId,
      courseId,
      type: "flashcard",
      status: "failed",
      generationKey: null,
      jobId: null,
      attempts: 1,
      errorCode: "PROVIDER_ERROR",
      errorMessage: "Provider error",
      createdAt: "2026-12-09T11:05:00.000Z",
      updatedAt: "2026-12-09T11:05:00.000Z",
      startedAt: "2026-12-09T11:05:00.000Z",
      completedAt: "2026-12-09T11:05:30.000Z",
      deletedAt: null,
    });

    const contentStatusWithFailedJob = await generationService.getDocumentContentStatus(
      actor,
      orgId,
      docId,
      courseId,
    );
    expect(contentStatusWithFailedJob.latest_job?.id).toBe(newerFailedJobId);
    expect(contentStatusWithFailedJob.requested_types).toEqual(["flashcard"]);
  });

  it("Risk 2: Document moved to another course does NOT inherit Retry settings from previous course job", async () => {
    const oldCourseId = asCourseId("00000000-0000-0000-0000-000000000501");
    const newCourseId = asCourseId("00000000-0000-0000-0000-000000000502");
    const oldJobId = asGenerationJobId("00000000-0000-0000-0000-000000000503");

    await jobStore.create({
      id: oldJobId,
      organizationId: orgId,
      documentId: docId,
      courseId: oldCourseId,
      type: "lesson,quiz",
      status: "failed",
      generationKey: null,
      jobId: null,
      attempts: 1,
      errorCode: null,
      errorMessage: null,
      createdAt: "2026-12-09T12:00:00.000Z",
      updatedAt: "2026-12-09T12:00:00.000Z",
      startedAt: null,
      completedAt: null,
      deletedAt: null,
    });

    const existingDoc = await documentStore.findByIdForOrganization(docId, orgId);
    await documentStore.update({ ...existingDoc!, courseId: newCourseId });
    await progressService.fail(docId, orgId, "Failed");

    const movedStatus = await generationService.getDocumentContentStatus(
      actor,
      orgId,
      docId,
      newCourseId,
    );
    expect(movedStatus.latest_job).toBeNull();
    expect(movedStatus.requested_types).toBeUndefined();

    const active = await generationService.getActiveGenerations(actor, orgId, newCourseId);
    expect(active).toHaveLength(1);
    expect(active[0].latestJobId).toBeNull();
    expect(active[0].requestedTypes).toBeUndefined();
  });
});
