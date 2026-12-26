/**
 * Route-level tests for the 2 Document Mind Map merge blockers:
 * 1. Scoped `force: true` propagation for mind_map regeneration without affecting other types.
 * 2. Standalone `POST /v1/organizations/:organizationId/documents/:documentId/generate` (no courseId).
 * 3. Tenant isolation (cross-organization document rejected with 404).
 * 4. Preserved legacy course-scoped generate route behavior.
 */

import { describe, expect, it, beforeEach } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import {
  RoleBasedPolicy,
  type OrganizationId,
  type UserId,
  type DocumentId,
  type CourseId,
  type GeneratedContentId,
  DomainError,
} from "@avana/domain";
import { generationRoutes } from "../modules/generation/generation-routes.js";
import {
  InMemoryDocumentStore,
  InMemoryDocumentChunkStore,
} from "../modules/learning/test/in-memory-stores.js";
import {
  InMemoryGeneratedContentStore,
  InMemoryGeneratedContentCitationStore,
  InMemoryGenerationJobStore,
  InMemoryGenerationChunkStore,
} from "../modules/generation/test/in-memory-stores.js";
import { InMemoryGenerationProgressStore } from "../modules/generation/generation-progress-store.js";
import { InMemoryGenerationQueue } from "../modules/generation/generation-queue.js";
import { InMemoryCourseStore } from "../modules/courses/test/in-memory-stores.js";
import { InMemoryAuditStore } from "../observability/test/in-memory-stores.js";
import { AuditService } from "../observability/audit-service.js";
import { MockModelGateway } from "../modules/generation/gateway/mock.js";
import { GenerationService } from "../modules/generation/generation-service.js";
import { GenerationProgressService } from "../modules/generation/generation-progress-service.js";
import { GenerationContentStatusService } from "../modules/generation/services/generation-content-status-service.js";
import { GenerationQueryService } from "../modules/generation/services/generation-query-service.js";
import type { DocumentRecord } from "../modules/learning/learning-store.js";

describe("Document Mind Map Generate Routes & Force Regeneration", () => {
  const orgA = randomUUID() as OrganizationId;
  const orgB = randomUUID() as OrganizationId;
  const userA = randomUUID() as UserId;
  const courseA = randomUUID() as CourseId;
  const docA = randomUUID() as DocumentId;
  const docB = randomUUID() as DocumentId;

  let app: FastifyInstance;
  let documentStore: InMemoryDocumentStore;
  let generatedContentStore: InMemoryGeneratedContentStore;
  let queue: InMemoryGenerationQueue;
  let courseStore: InMemoryCourseStore;
  let contentStatusService: GenerationContentStatusService;

  beforeEach(async () => {
    documentStore = new InMemoryDocumentStore();
    const chunkStore = new InMemoryDocumentChunkStore();
    generatedContentStore = new InMemoryGeneratedContentStore();
    const citationStore = new InMemoryGeneratedContentCitationStore();
    const chunkRecordStore = new InMemoryGenerationChunkStore();
    const jobStore = new InMemoryGenerationJobStore();
    const progressStore = new InMemoryGenerationProgressStore();
    const progressService = new GenerationProgressService(progressStore);
    queue = new InMemoryGenerationQueue(jobStore);
    courseStore = new InMemoryCourseStore();
    const auditService = new AuditService(new InMemoryAuditStore());
    const policy = new RoleBasedPolicy({
      platform_admin: ["content:generate", "content:review", "document:read"],
    });
    const gateway = new MockModelGateway();

    const queryService = new GenerationQueryService(
      documentStore,
      chunkRecordStore,
      progressService,
      jobStore,
      undefined,
      policy,
    );
    contentStatusService = new GenerationContentStatusService(
      documentStore,
      generatedContentStore,
      progressService,
      queryService,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      policy,
      jobStore,
    );

    const service = new GenerationService(
      generatedContentStore,
      citationStore,
      gateway,
      documentStore,
      chunkStore,
      policy,
      auditService,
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

    const now = new Date().toISOString();
    await courseStore.create({
      course: {
        id: courseA,
        organizationId: orgA,
        title: "Pharmacology",
        slug: "pharmacology",
        description: "",
        status: "published",
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      enrollments: [],
    } as never);

    const makeDoc = (id: DocumentId, org: OrganizationId, cId: CourseId | null): DocumentRecord => ({
      id,
      organizationId: org,
      courseId: cId as CourseId,
      ownerUserId: userA,
      originalName: "chapter.pdf",
      mimeType: "application/pdf",
      sizeBytes: 1024,
      sha256: "c".repeat(64),
      storageKey: `uploads/${id}.pdf`,
      pageCount: 2,
      status: "extracted",
      errorCode: null,
      retryCount: 0,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    await documentStore.create(makeDoc(docA, orgA, courseA));
    await documentStore.create(makeDoc(docB, orgB, null));

    await chunkStore.createMany([
      {
        id: "chunk-a-1" as never,
        documentId: docA,
        organizationId: orgA,
        sequence: 1,
        heading: "Intro",
        content: "Sample medical pharmacology text for mind map generation.",
        startPage: 1,
        endPage: 1,
        tokenEstimate: 100,
        contentHash: "h1",
        createdAt: now,
      },
    ]);

    app = Fastify();
    app.setErrorHandler((err, _req, reply) => {
      if (err instanceof DomainError) {
        const status =
          err.code === "not_found"
            ? 404
            : err.code === "conflict"
              ? 409
              : err.code === "forbidden"
                ? 403
                : 400;
        return reply.code(status).send({ error: err.code, message: err.message });
      }
      return reply.code(500).send({ error: "internal", message: err.message });
    });

    const fakeSessionService = {
      validateSessionDetails: async () => ({
        valid: true,
        revoked: false,
        session: {
          id: "s1",
          userId: userA,
          expiresAt: new Date(Date.now() + 3600_000).toISOString(),
        },
        user: {
          id: userA,
          email: "admin@test.local",
          fullName: "Admin",
          globalRole: "platform_admin",
          status: "active",
        },
      }),
      getConfig: () => ({
        cookieName: "avana_session",
        csrfCookieName: "avana_csrf",
        cookieSecure: false,
        cookieSameSite: "lax" as const,
        sessionTtlMs: 3600_000,
      }),
    };

    const fakeUserStore = {
      findById: async (id: UserId) => ({
        id,
        email: "admin@test.local",
        fullName: "Admin",
        globalRole: "platform_admin",
        role: "platform_admin",
        status: "active",
      }),
    };

    await app.register(generationRoutes, {
      sessionService: fakeSessionService as never,
      userStore: fakeUserStore as never,
      generatedContentStore,
      citationStore,
      documentChunkStore: chunkStore,
      generationChunkStore: chunkRecordStore,
      generationJobStore: jobStore,
      progressService,
      auditService,
      gateway,
      queue,
      documentStore,
      courseStore,
      policy,
    } as never);
    await app.ready();
  });

  const authHeaders = { authorization: "Bearer test-token" };

  it("enqueues initial mind_map from standalone route without courseId and without force", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/v1/organizations/${orgA}/documents/${docA}/generate`,
      headers: authHeaders,
      payload: { types: ["mind_map"] },
    });

    expect(res.statusCode, res.body).toBe(202);
    expect(queue.jobs.length).toBe(1);
    expect(queue.jobs[0].payload.types).toEqual(["mind_map"]);
    expect(queue.jobs[0].payload.force).toBeUndefined();
  });

  it("propagates force=true for mind_map regeneration without re-enqueueing existing lesson", async () => {
    const now = new Date().toISOString();
    await generatedContentStore.create({
      id: randomUUID() as GeneratedContentId,
      organizationId: orgA,
      documentId: docA,
      courseId: courseA,
      type: "lesson",
      status: "draft",
      payload: { kind: "lesson", title: "L1", sessions: [{ title: "S1", contentMarkdown: "content" }] },
      promptVersion: "v1",
      model: "mock",
      tokenUsage: { inputTokens: 10, outputTokens: 10 },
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
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });
    await generatedContentStore.create({
      id: randomUUID() as GeneratedContentId,
      organizationId: orgA,
      documentId: docA,
      courseId: courseA,
      type: "mind_map",
      status: "draft",
      payload: {
        kind: "mind_map",
        title: "Old Map",
        aiBase: {
          rootNodeId: "root",
          generatedAt: now,
          model: "mock",
          nodes: {
            root: {
              id: "root",
              parentId: null,
              title: "Old Root",
              nodeRole: "category",
              category: "general",
              childrenIds: [],
              order: 0,
            },
          },
        },
      },
      promptVersion: "v1",
      model: "mock",
      tokenUsage: { inputTokens: 10, outputTokens: 10 },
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
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    // Without force -> 409 conflict (already generated)
    const noForceRes = await app.inject({
      method: "POST",
      url: `/v1/organizations/${orgA}/documents/${docA}/generate`,
      headers: authHeaders,
      payload: { types: ["lesson", "mind_map"] },
    });
    expect(noForceRes.statusCode, noForceRes.body).toBe(409);

    // With force=true -> ONLY mind_map is enqueued, lesson is NOT forced
    const forceRes = await app.inject({
      method: "POST",
      url: `/v1/organizations/${orgA}/documents/${docA}/generate`,
      headers: authHeaders,
      payload: { types: ["lesson", "mind_map"], force: true },
    });
    expect(forceRes.statusCode, forceRes.body).toBe(202);
    expect(queue.jobs.length).toBe(1);
    expect(queue.jobs[0].payload.types).toEqual(["mind_map"]);
    expect(queue.jobs[0].payload.force).toBe(true);

    // Content status still reports both generated
    const status = await contentStatusService.getDocumentContentStatus(
      { userId: userA, role: "platform_admin", globalRole: "platform_admin" },
      orgA,
      docA,
      courseA,
    );
    expect(status.lesson.generated).toBe(true);
    expect(status.mind_map?.generated).toBe(true);
  });

  it("rejects generating a document belonging to another organization (404)", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/v1/organizations/${orgA}/documents/${docB}/generate`,
      headers: authHeaders,
      payload: { types: ["mind_map"] },
    });
    expect(res.statusCode).toBe(404);
    expect(queue.jobs.length).toBe(0);
  });

  it("preserves legacy course-scoped generate route behavior", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/v1/organizations/${orgA}/courses/${courseA}/documents/${docA}/generate`,
      headers: authHeaders,
      payload: { types: ["lesson"] },
    });
    expect(res.statusCode, res.body).toBe(202);
    expect(queue.jobs.length).toBe(1);
    expect(queue.jobs[0].payload.types).toEqual(["lesson"]);
    expect(queue.jobs[0].payload.force).toBeUndefined();
  });
});
