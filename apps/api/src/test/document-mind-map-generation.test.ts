/**
 * Integration tests for Document-level Mind Map generation pipeline:
 * Document -> GenerationService -> DocumentMindMapGenerator -> generated_contents -> Content Status
 */

import { describe, expect, it, beforeEach } from "vitest";
import { randomUUID } from "node:crypto";
import {
  type Actor,
  type OrganizationId,
  type DocumentId,
  type CourseId,
  RoleBasedPolicy,
} from "@avana/domain";
import { GenerationService } from "../modules/generation/generation-service.js";
import {
  InMemoryDocumentStore,
  InMemoryDocumentChunkStore,
} from "../modules/learning/test/in-memory-stores.js";
import {
  InMemoryGeneratedContentStore,
  InMemoryGeneratedContentCitationStore,
  InMemoryGenerationChunkStore,
  InMemoryGenerationJobStore,
} from "../modules/generation/test/in-memory-stores.js";
import { InMemoryGenerationProgressStore } from "../modules/generation/generation-progress-store.js";
import type {
  DocumentRecord,
  DocumentChunkRecord,
} from "../modules/learning/learning-store.js";
import { InMemoryAuditStore } from "../observability/test/in-memory-stores.js";
import { AuditService } from "../observability/audit-service.js";
import type {
  ModelGateway,
  ModelCompletionRequest,
  ModelCompletionResponse,
} from "../modules/generation/gateway/index.js";
import { GenerationProgressService } from "../modules/generation/generation-progress-service.js";
import { GenerationQueryService } from "../modules/generation/services/generation-query-service.js";
import { GenerationContentStatusService } from "../modules/generation/services/generation-content-status-service.js";

class MockMindMapGateway implements ModelGateway {
  readonly provider = "gemini";
  readonly model = "gemini-3.5-flash-lite";
  calls: ModelCompletionRequest[] = [];
  shouldFail = false;
  version = 1;

  async complete(req: ModelCompletionRequest): Promise<ModelCompletionResponse> {
    this.calls.push(req);
    if (this.shouldFail) {
      throw new Error("Simulated AI gateway failure");
    }

    const skeleton = {
      root: {
        id: "root",
        title: `آنتی‌بیوتیک‌ها v${this.version}`,
        nodeRole: "category",
        category: "general",
        children: [
          {
            id: "node_beta_lactams",
            title: "بتالاکتام‌ها",
            nodeRole: "category",
            category: "drug",
            children: [
              {
                id: "node_penicillin",
                title: `پنی‌سیلین v${this.version}`,
                nodeRole: "concept",
                category: "drug",
                shortSummary: "مهارکننده سنتز دیواره سلولی باکتری",
              },
            ],
          },
        ],
      },
    };

    return {
      text: JSON.stringify(skeleton),
      model: this.model,
      usage: { inputTokens: 1200, outputTokens: 450 },
    };
  }
}

describe("Document-level Mind Map Generation E2E (GenerationService)", () => {
  const organizationId = randomUUID() as OrganizationId;
  const courseId = randomUUID() as CourseId;
  const documentId = randomUUID() as DocumentId;
  const actor: Actor = {
    userId: randomUUID() as Actor["userId"],
    role: "platform_admin",
    globalRole: "platform_admin",
  };

  let documentStore: InMemoryDocumentStore;
  let chunkStore: InMemoryDocumentChunkStore;
  let generatedContentStore: InMemoryGeneratedContentStore;
  let citationStore: InMemoryGeneratedContentCitationStore;
  let chunkRecordStore: InMemoryGenerationChunkStore;
  let jobStore: InMemoryGenerationJobStore;
  let progressStore: InMemoryGenerationProgressStore;
  let progressService: GenerationProgressService;
  let queryService: GenerationQueryService;
  let contentStatusService: GenerationContentStatusService;
  let gateway: MockMindMapGateway;
  let service: GenerationService;

  beforeEach(async () => {
    documentStore = new InMemoryDocumentStore();
    chunkStore = new InMemoryDocumentChunkStore();
    generatedContentStore = new InMemoryGeneratedContentStore();
    citationStore = new InMemoryGeneratedContentCitationStore();
    chunkRecordStore = new InMemoryGenerationChunkStore();
    jobStore = new InMemoryGenerationJobStore();
    progressStore = new InMemoryGenerationProgressStore();
    const auditStore = new InMemoryAuditStore();
    const auditService = new AuditService(auditStore);
    const policy = new RoleBasedPolicy({
      platform_admin: ["content:generate", "content:review", "document:read"],
    });
    progressService = new GenerationProgressService(progressStore);
    queryService = new GenerationQueryService(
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
    gateway = new MockMindMapGateway();

    service = new GenerationService(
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
    const doc: DocumentRecord = {
      id: documentId,
      organizationId,
      courseId,
      ownerUserId: actor.userId,
      originalName: "antibiotics_notes.pdf",
      mimeType: "application/pdf",
      sizeBytes: 2048,
      sha256: "b".repeat(64),
      storageKey: `uploads/${documentId}.pdf`,
      pageCount: 4,
      status: "extracted",
      errorCode: null,
      retryCount: 0,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    await documentStore.create(doc);

    const chunks: DocumentChunkRecord[] = [
      {
        id: "chunk-mm-1" as DocumentChunkRecord["id"],
        documentId,
        organizationId,
        sequence: 1,
        heading: "بتالاکتام‌ها",
        content: "پنی‌سیلین و سفالوسپورین‌ها از داروهای مهارکننده دیواره سلولی هستند.",
        startPage: 1,
        endPage: 2,
        tokenEstimate: 350,
        contentHash: "hash-mm-1",
        createdAt: now,
      },
    ];
    await chunkStore.createMany(chunks);
  });

  it("generates mind_map from a standalone Document without a Module, skips planning, records model & token usage, and updates content-status", async () => {
    const result = await service.generateForDocument(
      actor,
      organizationId,
      documentId,
      { types: ["mind_map"] },
    );

    // Only 1 AI call made (planning skipped for mind_map-only)
    expect(gateway.calls.length).toBe(1);
    expect(gateway.calls[0].routeKey).toBe("mind_map");

    // Generated content persisted properly
    expect(result.contents.length).toBe(1);
    const mm = result.contents[0];
    expect(mm.type).toBe("mind_map");
    expect(mm.model).toBe("gemini-3.5-flash-lite");
    expect(mm.token_usage).toEqual({ input_tokens: 1200, output_tokens: 450 });
    expect(mm.citations.length).toBeGreaterThan(0);

    const payload = mm.payload as {
      kind: string;
      aiBase?: { rootNodeId?: string; nodes?: Record<string, unknown> };
    };
    expect(payload.kind).toBe("mind_map");
    expect(payload.aiBase?.rootNodeId).toBe("root");
    expect(Object.keys(payload.aiBase?.nodes ?? {}).length).toBeGreaterThanOrEqual(2);

    // Content status reflects generated mind_map (simulating page refresh)
    const status = await contentStatusService.getDocumentContentStatus(
      actor,
      organizationId,
      documentId,
      courseId,
    );
    expect(status.mind_map?.generated).toBe(true);
    expect(status.mind_map?.count).toBe(1);
  });

  it("regenerates mind_map with force=true without creating duplicate drafts", async () => {
    await service.generateForDocument(actor, organizationId, documentId, {
      types: ["mind_map"],
    });

    gateway.version = 2;
    await service.generateForDocument(actor, organizationId, documentId, {
      types: ["mind_map"],
      force: true,
    });

    const all = await generatedContentStore.listByDocument(documentId, organizationId);
    const activeMindMaps = all.filter((c) => c.type === "mind_map" && c.deletedAt === null);
    expect(activeMindMaps.length).toBe(1);

    const payload = activeMindMaps[0].payload as { aiBase?: { nodes?: Record<string, { title?: string }> } };
    expect(payload.aiBase?.nodes?.root?.title).toContain("v2");
  });

  it("records failed chunk status on AI error and succeeds on subsequent retry", async () => {
    gateway.shouldFail = true;
    await expect(
      service.generateForDocument(actor, organizationId, documentId, {
        types: ["mind_map"],
      }),
    ).rejects.toThrow("Simulated AI gateway failure");

    const failedChunks = await chunkRecordStore.listByDocument(documentId, organizationId);
    const mmFailedChunk = failedChunks.find((c) => c.stage === "mind_map");
    expect(mmFailedChunk?.status).toBe("failed");

    // Retry after transient failure
    gateway.shouldFail = false;
    gateway.version = 3;
    const retryRes = await service.generateForDocument(actor, organizationId, documentId, {
      types: ["mind_map"],
    });
    expect(retryRes.contents.length).toBe(1);

    const completedChunks = await chunkRecordStore.listByDocument(documentId, organizationId);
    const mmCompletedChunk = completedChunks.find((c) => c.stage === "mind_map");
    expect(mmCompletedChunk?.status).toBe("completed");
  });
});
