import { randomUUID } from "node:crypto";
import { describe, it, expect, beforeEach } from "vitest";
import {
  defaultPolicy,
  asUserId,
  asWalletId,
  type Actor,
  type CourseId,
  type DocumentChunkId,
  type DocumentId,
  type OrganizationId,
  type UserId,
} from "@avana/domain";
import { GenerationService } from "./generation-service.js";
import {
  InMemoryGeneratedContentStore,
  InMemoryGeneratedContentCitationStore,
} from "./test/in-memory-stores.js";
import { MockModelGateway } from "./gateway/index.js";
import {
  InMemoryDocumentStore,
  InMemoryDocumentChunkStore,
} from "../learning/test/in-memory-stores.js";
import { InMemoryWalletStore, WalletService } from "../wallet/index.js";
import { refundGenerationJobDebit } from "./generation-refund-helper.js";

describe("Audio Input File Pricing (2.5x)", () => {
  const orgId = "00000000-0000-0000-0000-000000000010" as OrganizationId;
  const courseId = "00000000-0000-0000-0000-000000000030" as CourseId;
  const userId = asUserId("00000000-0000-0000-0000-000000000040") as UserId;
  const actor: Actor = { userId, role: "student" };

  let docStore: InMemoryDocumentStore;
  let chunkStore: InMemoryDocumentChunkStore;
  let contentStore: InMemoryGeneratedContentStore;
  let citationStore: InMemoryGeneratedContentCitationStore;
  let walletStore: InMemoryWalletStore;
  let walletService: WalletService;
  let service: GenerationService;

  beforeEach(async () => {
    docStore = new InMemoryDocumentStore();
    chunkStore = new InMemoryDocumentChunkStore();
    contentStore = new InMemoryGeneratedContentStore();
    citationStore = new InMemoryGeneratedContentCitationStore();
    walletStore = new InMemoryWalletStore();
    walletService = new WalletService(walletStore);

    await walletStore.createWallet({
      id: asWalletId(randomUUID()),
      userId,
      balance: 100_000,
      currency: "toman",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    service = new GenerationService(
      contentStore,
      citationStore,
      new MockModelGateway(),
      docStore,
      chunkStore,
      defaultPolicy,
    );
  });

  async function seedDocument(mimeType: string, originalName: string): Promise<DocumentId> {
    const docId = randomUUID() as DocumentId;
    const now = new Date().toISOString();
    await docStore.create({
      id: docId,
      organizationId: orgId,
      courseId,
      uploadedBy: userId,
      originalName,
      mimeType,
      sizeBytes: 4096,
      storageKey: `uploads/${docId}`,
      status: "extracted",
      pageCount: 1,
      errorCode: null,
      retryCount: 0,
      qualityScore: 95,
      qualityLevel: "high",
      qualityReport: null,
      qualityAnalyzedAt: now,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    await chunkStore.createMany([
      {
        id: randomUUID() as DocumentChunkId,
        documentId: docId,
        organizationId: orgId,
        chunkIndex: 0,
        pageNumber: 1,
        heading: "Section 1",
        content: "Sample educational content.",
        // 23,715 tokens yields exactly 10,000 Toman under the default 15,000 Toman / 35,572 token baseline
        tokenEstimate: 23_715,
        createdAt: now,
      } as never,
    ]);

    return docId;
  }

  it("1. keeps PDF normal cost at 10,000 Toman", async () => {
    const pdfId = await seedDocument("application/pdf", "lecture.pdf");
    const estimate = await service.estimateCostForDocument(actor, orgId, pdfId, ["lesson"]);

    expect(estimate.estimatedPriceToman).toBe(10_000);
    expect(estimate.userPrice.totalPriceToman).toBe(10_000);
    expect(estimate.userPrice.priceMultiplier).toBe(1);
  });

  it("2. charges 2.5x (25,000 Toman) for Voice / audio input files with the same base cost", async () => {
    const audioId = await seedDocument("audio/mpeg", "lecture.mp3");
    const estimate = await service.estimateCostForDocument(actor, orgId, audioId, ["lesson"]);

    expect(estimate.estimatedPriceToman).toBe(25_000);
    expect(estimate.userPrice.totalPriceToman).toBe(25_000);
    expect(estimate.userPrice.priceMultiplier).toBe(2.5);
  });

  it("3. leaves Word (docx) and PowerPoint (pptx) prices unchanged at 10,000 Toman", async () => {
    const docxId = await seedDocument(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "notes.docx",
    );
    const pptxId = await seedDocument(
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      "slides.pptx",
    );

    const docxEstimate = await service.estimateCostForDocument(actor, orgId, docxId, ["lesson"]);
    const pptxEstimate = await service.estimateCostForDocument(actor, orgId, pptxId, ["lesson"]);

    expect(docxEstimate.estimatedPriceToman).toBe(10_000);
    expect(pptxEstimate.estimatedPriceToman).toBe(10_000);
  });

  it("4-6. debits exact displayed Voice price (25,000), prevents double-debit on retry, and refunds exact 25,000", async () => {
    const audioId = await seedDocument("audio/mp4", "voice.m4a");
    const estimate = await service.estimateCostForDocument(actor, orgId, audioId, ["lesson"]);
    const displayedPrice = estimate.userPrice.totalPriceToman;
    expect(displayedPrice).toBe(25_000);

    const jobId = randomUUID();
    await walletService.debit({
      userId,
      amount: displayedPrice,
      source: "content_generation",
      referenceType: "generation_job",
      referenceId: jobId,
      idempotencyKey: `generation-debit:${jobId}`,
      metadata: { jobId, documentId: audioId, chargedAmountToman: displayedPrice },
    });

    // Retry with same idempotencyKey must NOT debit again or re-apply multiplier
    await walletService.debit({
      userId,
      amount: displayedPrice,
      source: "content_generation",
      referenceType: "generation_job",
      referenceId: jobId,
      idempotencyKey: `generation-debit:${jobId}`,
      metadata: { jobId, documentId: audioId, chargedAmountToman: displayedPrice },
    });

    const afterDebit = await walletService.getUserWallet(userId);
    expect(afterDebit.balance).toBe(75_000);

    // Refund must restore exact 25,000 Toman
    const refundRes = await refundGenerationJobDebit({
      walletService,
      walletStore,
      jobId,
      actorUserId: userId,
      documentId: audioId,
      organizationId: orgId,
      reason: "job_failed:service_unavailable",
    });

    expect(refundRes).toEqual({ refunded: true, amount: 25_000 });
    const afterRefund = await walletService.getUserWallet(userId);
    expect(afterRefund.balance).toBe(100_000);
  });

  it("7. applies 2.5x multiplier only once in multi-source estimateCostForSources", async () => {
    const audioId = await seedDocument("audio/ogg", "voice.ogg");
    const singleEstimate = await service.estimateCostForDocument(actor, orgId, audioId, ["lesson"]);
    const multiEstimate = await service.estimateCostForSources(actor, orgId, [audioId], ["lesson"]);

    expect(singleEstimate.estimatedPriceToman).toBe(25_000);
    expect(multiEstimate.estimatedPriceToman).toBe(25_000);
    expect(multiEstimate.userPrice.priceMultiplier).toBe(2.5);
  });
});
