/* eslint-disable no-secrets/no-secrets */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { randomUUID, createHash } from "node:crypto";
import fastify from "fastify";
import {
  type Actor,
  type OrganizationId,
  type PresentationProjectId,
  type PresentationSlideId,
  type SlideReferenceContextSnapshot,
  type UserId,
  SLIDE_REFERENCE_SNAPSHOT_SCHEMA_VERSION,
} from "@avana/domain";
import {
  ScientificArticleLookupService,
  normalizeAndValidateDoi,
  normalizeAndValidatePmid,
} from "../scientific-article-lookup-service.js";
import {
  InMemoryPresentationReferenceStore,
  InMemoryPresentationProjectStore,
} from "../in-memory-presentation-store.js";
import { InMemoryPresentationSlideStore } from "../in-memory-presentation-slide-store.js";
import { PresentationReferenceService } from "../presentation-reference-service.js";
import { PresentationReferenceIntegrationService } from "../reference-integration-service.js";
import { HeuristicLexicalContextSelector } from "../reference-context-selector.js";
import { PresentationPromptBuilder } from "../presentation-prompt-builder.js";
import { ServerCitationValidator } from "../server-citation-validator.js";
import { presentationReferenceRoutes } from "../presentation-reference-routes.js";
import { InMemoryOrganizationStore } from "../../organizations/test/in-memory-stores.js";
import {
  InMemoryDocumentStore,
  InMemoryDocumentChunkStore,
} from "../../learning/test/in-memory-stores.js";
import { errorHandlerPlugin } from "../../../http/errorHandler.js";

function computeSnapshotIntegrityHash(
  chunks: SlideReferenceContextSnapshot["chunks"],
): string {
  const canonical = chunks
    .map((c) => `${c.chunkId}:${c.contentHash}`)
    .sort()
    .join("|");
  return createHash("sha256").update(canonical).digest("hex");
}

describe("Scientific Article Lookup (DOI / PubMed) & Grounding Integration", () => {
  let referenceStore: InMemoryPresentationReferenceStore;
  let projectStore: InMemoryPresentationProjectStore;
  let slideStore: InMemoryPresentationSlideStore;
  let orgStore: InMemoryOrganizationStore;
  let docStore: InMemoryDocumentStore;
  let chunkStore: InMemoryDocumentChunkStore;
  let referenceService: PresentationReferenceService;
  let integrationService: PresentationReferenceIntegrationService;

  const orgId = randomUUID() as OrganizationId;
  const userId = randomUUID() as UserId;
  const actor: Actor = {
    userId,
    role: "student",
    memberships: [{ organizationId: orgId, role: "student" }],
  };
  let projectId: PresentationProjectId;

  beforeEach(async () => {
    referenceStore = new InMemoryPresentationReferenceStore();
    projectStore = new InMemoryPresentationProjectStore();
    slideStore = new InMemoryPresentationSlideStore();
    orgStore = new InMemoryOrganizationStore();
    docStore = new InMemoryDocumentStore();
    chunkStore = new InMemoryDocumentChunkStore();

    orgStore.createWithAdminMembership({
      organization: {
        id: orgId,
        name: "Medical School",
        slug: "med-school",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        deletedAt: null,
      },
      membership: {
        id: randomUUID(),
        organizationId: orgId,
        userId,
        role: "student",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      auditEvents: [],
    });

    const project = await projectStore.create({
      organizationId: orgId,
      ownerUserId: userId,
      title: "Heart Failure Management",
      targetDurationMinutes: 15,
      academicLevel: "advanced",
      tone: "formal_scientific",
      elaborationDepth: "balanced",
    });
    projectId = project.id;

    referenceService = new PresentationReferenceService({
      referenceStore,
      projectStore,
      organizationStore: orgStore,
      documentStore: docStore,
    });

    integrationService = new PresentationReferenceIntegrationService({
      referenceStore,
      projectStore,
      organizationStore: orgStore,
      chunkStore,
      documentStore: docStore,
    });
  });

  // -------------------------------------------------------------------------
  // 1. Valid DOI with complete information
  // -------------------------------------------------------------------------
  it("1. fetches complete metadata and abstract for a valid DOI from Crossref", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toBe(
        "https://api.crossref.org/works/10.1056%2Fnejmoa2033700",
      );
      return new Response(
        JSON.stringify({
          message: {
            title: ["Empagliflozin in Heart Failure with a Preserved Ejection Fraction"],
            author: [
              { given: "Stefan D.", family: "Anker" },
              { given: "Javed", family: "Butler" },
            ],
            published: { "date-parts": [[2021, 10, 14]] },
            "container-title": ["New England Journal of Medicine"],
            DOI: "10.1056/NEJMoa2033700",
            URL: "https://www.nejm.org/doi/full/10.1056/NEJMoa2033700",
            abstract:
              "<jats:p>Empagliflozin reduced the combined risk of cardiovascular death or hospitalization for heart failure by 21%.</jats:p>",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const lookupService = new ScientificArticleLookupService({ fetchFn: fetchMock });
    const result = await lookupService.lookup({
      type: "doi",
      identifier: "https://doi.org/10.1056/NEJMoa2033700",
    });

    expect(result.sourceProvider).toBe("crossref");
    expect(result.title).toBe(
      "Empagliflozin in Heart Failure with a Preserved Ejection Fraction",
    );
    expect(result.authors).toEqual(["Stefan D. Anker", "Javed Butler"]);
    expect(result.year).toBe(2021);
    expect(result.journal).toBe("New England Journal of Medicine");
    expect(result.doi).toBe("10.1056/nejmoa2033700");
    expect(result.url).toBe("https://www.nejm.org/doi/full/10.1056/NEJMoa2033700");
    expect(result.hasAbstract).toBe(true);
    expect(result.abstract).toBe(
      "Empagliflozin reduced the combined risk of cardiovascular death or hospitalization for heart failure by 21%.",
    );
  });

  // -------------------------------------------------------------------------
  // 2. Valid DOI without Abstract
  // -------------------------------------------------------------------------
  it("2. handles valid DOI without abstract and does not fabricate content", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          message: {
            title: ["A Clinical Trial Without Public Abstract"],
            author: [{ given: "Ali", family: "Rezaei" }],
            published: { "date-parts": [[2023]] },
            "container-title": ["Lancet"],
            DOI: "10.1016/s0140-6736(23)00001-1",
          },
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const lookupService = new ScientificArticleLookupService({ fetchFn: fetchMock });
    const result = await lookupService.lookup({
      type: "doi",
      identifier: "doi:10.1016/S0140-6736(23)00001-1",
    });

    expect(result.title).toBe("A Clinical Trial Without Public Abstract");
    expect(result.hasAbstract).toBe(false);
    expect(result.abstract).toBeNull();
  });

  // -------------------------------------------------------------------------
  // 3. Invalid DOI
  // -------------------------------------------------------------------------
  it("3. rejects invalid DOI format with a clear Persian error without calling fetch", async () => {
    const fetchMock = vi.fn() as unknown as typeof fetch;
    const lookupService = new ScientificArticleLookupService({ fetchFn: fetchMock });

    expect(() => normalizeAndValidateDoi("not-a-doi")).toThrow();
    await expect(
      lookupService.lookup({ type: "doi", identifier: "invalid-doi-123" }),
    ).rejects.toMatchObject({
      code: "bad_request",
      message: expect.stringContaining("DOI"),
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // -------------------------------------------------------------------------
  // 4. DOI not found (404)
  // -------------------------------------------------------------------------
  it("4. returns not_found when Crossref returns 404 for a DOI", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response("Resource not found.", { status: 404 });
    }) as unknown as typeof fetch;

    const lookupService = new ScientificArticleLookupService({ fetchFn: fetchMock });
    await expect(
      lookupService.lookup({ type: "doi", identifier: "10.1000/nonexistent-999" }),
    ).rejects.toMatchObject({
      code: "not_found",
      message: expect.stringContaining("پیدا نشد"),
    });
  });

  // -------------------------------------------------------------------------
  // 5. Crossref timeout error
  // -------------------------------------------------------------------------
  it("5. handles Crossref timeout cleanly with AbortController", async () => {
    const fetchMock = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            const abortErr = new Error("The operation was aborted");
            abortErr.name = "AbortError";
            reject(abortErr);
          });
        }),
    ) as unknown as typeof fetch;

    const lookupService = new ScientificArticleLookupService({
      timeoutMs: 25,
      fetchFn: fetchMock,
    });

    await expect(
      lookupService.lookup({ type: "doi", identifier: "10.1056/NEJMoa2033700" }),
    ).rejects.toMatchObject({
      code: "timeout",
      message: expect.stringContaining("زمان دریافت اطلاعات"),
    });
  });

  // -------------------------------------------------------------------------
  // 6. Valid PMID with Abstract
  // -------------------------------------------------------------------------
  it("6. fetches metadata, DOI, and structured abstract for a valid PMID from NCBI", async () => {
    const ncbiXml = `<?xml version="1.0" encoding="UTF-8"?>
<PubmedArticleSet>
  <PubmedArticle>
    <MedlineCitation>
      <PMID>34449189</PMID>
      <Article>
        <Journal>
          <JournalIssue>
            <PubDate><Year>2021</Year></PubDate>
          </JournalIssue>
          <Title>The New England journal of medicine</Title>
        </Journal>
        <ArticleTitle>Empagliflozin in Heart Failure with a Preserved Ejection Fraction.</ArticleTitle>
        <Abstract>
          <AbstractText Label="BACKGROUND">SGLT2 inhibitors reduce heart failure hospitalizations.</AbstractText>
          <AbstractText Label="RESULTS">Hazard ratio was 0.79 (95% CI, 0.69 to 0.90).</AbstractText>
        </Abstract>
        <AuthorList>
          <Author><LastName>Anker</LastName><ForeName>Stefan D</ForeName></Author>
          <Author><LastName>Butler</LastName><ForeName>Javed</ForeName></Author>
        </AuthorList>
      </Article>
    </MedlineCitation>
    <PubmedData>
      <ArticleIdList>
        <ArticleId IdType="pubmed">34449189</ArticleId>
        <ArticleId IdType="doi">10.1056/NEJMoa2107038</ArticleId>
      </ArticleIdList>
    </PubmedData>
  </PubmedArticle>
</PubmedArticleSet>`;

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toContain(
        "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pubmed&id=34449189&retmode=xml",
      );
      return new Response(ncbiXml, { status: 200 });
    }) as unknown as typeof fetch;

    const lookupService = new ScientificArticleLookupService({ fetchFn: fetchMock });
    const result = await lookupService.lookup({
      type: "pubmed",
      identifier: "PMID: 34449189",
    });

    expect(result.sourceProvider).toBe("ncbi");
    expect(result.pmid).toBe("34449189");
    expect(result.doi).toBe("10.1056/nejmoa2107038");
    expect(result.year).toBe(2021);
    expect(result.journal).toBe("The New England journal of medicine");
    expect(result.authors).toEqual(["Stefan D Anker", "Javed Butler"]);
    expect(result.hasAbstract).toBe(true);
    expect(result.abstract).toContain("BACKGROUND: SGLT2 inhibitors reduce heart failure hospitalizations.");
    expect(result.abstract).toContain("RESULTS: Hazard ratio was 0.79");
  });

  // -------------------------------------------------------------------------
  // 7. Valid PMID without Abstract
  // -------------------------------------------------------------------------
  it("7. handles valid PMID without Abstract and marks hasAbstract as false", async () => {
    const ncbiXmlNoAbstract = `<?xml version="1.0"?>
<PubmedArticleSet>
  <PubmedArticle>
    <MedlineCitation>
      <PMID>12345678</PMID>
      <Article>
        <Journal>
          <JournalIssue><PubDate><Year>2020</Year></PubDate></JournalIssue>
          <Title>BMJ</Title>
        </Journal>
        <ArticleTitle>Editorial on Cardiac Biomarkers</ArticleTitle>
        <AuthorList>
          <Author><LastName>Smith</LastName><ForeName>John</ForeName></Author>
        </AuthorList>
      </Article>
    </MedlineCitation>
  </PubmedArticle>
</PubmedArticleSet>`;

    const fetchMock = vi.fn(async () => new Response(ncbiXmlNoAbstract, { status: 200 })) as unknown as typeof fetch;
    const lookupService = new ScientificArticleLookupService({ fetchFn: fetchMock });

    const result = await lookupService.lookup({
      type: "pubmed",
      identifier: "https://pubmed.ncbi.nlm.nih.gov/12345678/",
    });

    expect(result.pmid).toBe("12345678");
    expect(result.title).toBe("Editorial on Cardiac Biomarkers");
    expect(result.hasAbstract).toBe(false);
    expect(result.abstract).toBeNull();
  });

  // -------------------------------------------------------------------------
  // 8. Invalid PMID
  // -------------------------------------------------------------------------
  it("8. rejects invalid PMID without calling NCBI", async () => {
    const fetchMock = vi.fn() as unknown as typeof fetch;
    const lookupService = new ScientificArticleLookupService({ fetchFn: fetchMock });

    expect(() => normalizeAndValidatePmid("abc-123")).toThrow();
    await expect(
      lookupService.lookup({ type: "pubmed", identifier: "0" }),
    ).rejects.toMatchObject({
      code: "bad_request",
      message: expect.stringContaining("PubMed"),
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // -------------------------------------------------------------------------
  // 9. NCBI error (503 / network failure)
  // -------------------------------------------------------------------------
  it("9. handles NCBI service unavailability gracefully", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response("Service Unavailable", { status: 503 });
    }) as unknown as typeof fetch;

    const lookupService = new ScientificArticleLookupService({ fetchFn: fetchMock });
    await expect(
      lookupService.lookup({ type: "pubmed", identifier: "34449189" }),
    ).rejects.toMatchObject({
      code: "service_unavailable",
      message: expect.stringContaining("PubMed"),
    });
  });

  // -------------------------------------------------------------------------
  // 10. Prevent duplicate reference registration (direct & cross-identifier)
  // -------------------------------------------------------------------------
  it("10. prevents duplicate references via both direct identifier and cross-identifier (DOI <-> PMID)", async () => {
    await referenceService.addReference(actor, projectId, {
      type: "doi",
      title: "Empagliflozin Trial",
      sourceIdentifier: "10.1056/NEJMoa2107038",
      bibliographicMetadata: {
        doi: "10.1056/nejmoa2107038",
        pmid: "34449189",
        sourceProvider: "crossref",
        hasAbstract: false,
      },
    });

    // Same DOI with URL prefix
    await expect(
      referenceService.addReference(actor, projectId, {
        type: "doi",
        title: "Empagliflozin Trial Copy",
        sourceIdentifier: "https://doi.org/10.1056/NEJMoa2107038",
      }),
    ).rejects.toMatchObject({ code: "conflict" });

    // Same article added via PubMed PMID whose metadata shares the same DOI
    await expect(
      referenceService.addReference(actor, projectId, {
        type: "pubmed",
        title: "Empagliflozin Trial via PubMed",
        sourceIdentifier: "34449189",
        bibliographicMetadata: {
          doi: "10.1056/nejmoa2107038",
          pmid: "34449189",
        },
      }),
    ).rejects.toMatchObject({ code: "conflict" });

    // Also verify /lookup route returns 409 conflict for duplicate
    const app = fastify();
    app.register(errorHandlerPlugin);
    await app.register(presentationReferenceRoutes, {
      service: referenceService,
      sessionService: {
        validateSession: async () => ({
          userId,
          role: "student",
          globalRole: null,
        }),
        validateSessionDetails: async () => ({
          valid: true,
          revoked: false,
          user: { id: userId, userId, role: "student", globalRole: null },
        }),
        getConfig: () => ({}),
      } as never,
      userStore: {
        findById: async () => ({ id: userId, role: "student", globalRole: null }),
      } as never,
      articleLookupService: new ScientificArticleLookupService({
        fetchFn: vi.fn() as unknown as typeof fetch,
      }),
    });
    await app.ready();

    const dupLookupRes = await app.inject({
      method: "POST",
      url: `/v1/presentation/projects/${projectId}/references/lookup`,
      headers: { authorization: "Bearer valid-token" },
      payload: { type: "doi", identifier: "10.1056/NEJMoa2107038" },
    });
    expect(dupLookupRes.statusCode).toBe(409);
  });

  // -------------------------------------------------------------------------
  // 11. Preserve user's manual information
  // -------------------------------------------------------------------------
  it("11. preserves manual user content and upgrades metadata_only to manual_text_provided when user adds text", async () => {
    const metadataOnlyRef = await referenceService.addReference(actor, projectId, {
      type: "doi",
      title: "Custom User Title Overriding Lookup",
      sourceIdentifier: "10.1016/s0140-6736(23)00001-1",
      bibliographicMetadata: {
        authors: ["Ali Rezaei"],
        journal: "Lancet",
        year: 2023,
        doi: "10.1016/s0140-6736(23)00001-1",
        sourceProvider: "crossref",
        hasAbstract: false,
      },
      extractedContent: null,
    });

    expect(metadataOnlyRef.accessStatus).toBe("metadata_only");
    expect(metadataOnlyRef.title).toBe("Custom User Title Overriding Lookup");

    // User later supplies manual abstract/notes without overwriting title or metadata
    const updated = await referenceService.updateReference(
      actor,
      projectId,
      metadataOnlyRef.id,
      {
        extractedContent:
          "Manual clinical summary: troponin I elevation predicts 30-day mortality.",
      },
    );

    expect(updated.title).toBe("Custom User Title Overriding Lookup");
    expect(updated.bibliographicMetadata.journal).toBe("Lancet");
    expect(updated.accessStatus).toBe("manual_text_provided");
    expect(updated.extractedContent).toContain("troponin I elevation");
  });

  // -------------------------------------------------------------------------
  // 12. Do NOT use Metadata as scientific content
  // -------------------------------------------------------------------------
  it("12. excludes metadata_only references from resolveProjectChunks so metadata is never treated as scientific evidence", async () => {
    const metadataOnlyRef = await referenceService.addReference(actor, projectId, {
      type: "doi",
      title: "Dapagliflozin in Chronic Kidney Disease",
      sourceIdentifier: "10.1056/nejmoa2024816",
      bibliographicMetadata: {
        authors: ["Hiddo J.L. Heerspink"],
        journal: "NEJM",
        year: 2020,
        doi: "10.1056/nejmoa2024816",
        sourceProvider: "crossref",
        hasAbstract: false,
      },
      extractedContent: null,
    });

    expect(metadataOnlyRef.accessStatus).toBe("metadata_only");

    const chunks = await integrationService.resolveProjectChunks(actor, projectId);
    expect(chunks).toHaveLength(0);
  });

  // -------------------------------------------------------------------------
  // 13. Compatibility with speech generation (PromptBuilder + ContextSelector)
  // -------------------------------------------------------------------------
  it("13. integrates DOI/PubMed abstract_only reference into ContextSelector and PresentationPromptBuilder", async () => {
    const abstractText =
      "SGLT2 inhibitors significantly reduce cardiovascular death and heart failure hospitalization in patients with preserved ejection fraction.";

    const abstractRef = await referenceService.addReference(actor, projectId, {
      type: "pubmed",
      title: "Empagliflozin in HFpEF",
      sourceIdentifier: "34449189",
      bibliographicMetadata: {
        authors: ["Stefan D Anker"],
        journal: "NEJM",
        year: 2021,
        pmid: "34449189",
        doi: "10.1056/nejmoa2107038",
        abstract: abstractText,
        sourceProvider: "ncbi",
        hasAbstract: true,
      },
      extractedContent: abstractText,
    });

    expect(abstractRef.accessStatus).toBe("abstract_only");

    const chunks = await integrationService.resolveProjectChunks(actor, projectId);
    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks[0].chunk.content).toContain("SGLT2 inhibitors significantly reduce");

    const selector = new HeuristicLexicalContextSelector();
    const selection = selector.selectChunksForSlide(chunks, {
      slideIndex: 1,
      title: "SGLT2 Inhibitors in Heart Failure",
      existingText: "Cardiovascular death and heart failure hospitalization",
    });

    expect(selection.selectedChunks.length).toBeGreaterThan(0);

    const project = (await projectStore.findById(projectId))!;
    const slide = await slideStore.createSlide({
      projectId,
      slideIndex: 1,
      title: "SGLT2 Inhibitors in Heart Failure",
      rawText: "Cardiovascular death and heart failure hospitalization",
    });

    const snapshotChunks = selection.selectedChunks.map((sc, idx) => ({
      chunkId: sc.chunk.id,
      referenceId: sc.chunk.source.referenceId,
      sourceType: sc.chunk.source.sourceType,
      sourceTitle: sc.chunk.source.title,
      citationLabel: sc.chunk.source.citationLabel,
      sourceLocation: {
        startPage: sc.chunk.location.startPage,
        endPage: sc.chunk.location.endPage,
        slideIndex: sc.chunk.location.slideIndex,
        confidence: sc.chunk.location.confidence,
      },
      contentHash: sc.chunk.chunk.contentHash,
      content: sc.chunk.chunk.content,
      selectionScore: sc.score,
      selectionReasons: sc.reasons,
      rank: idx + 1,
    }));

    const snapshot: SlideReferenceContextSnapshot = {
      schemaVersion: SLIDE_REFERENCE_SNAPSHOT_SCHEMA_VERSION,
      generationRunId: randomUUID(),
      selectorVersion: "heuristic-lexical-v1",
      selectedAt: new Date().toISOString(),
      projectId,
      slideId: slide.id,
      slideIndex: 1,
      chunks: snapshotChunks,
      integrityHash: computeSnapshotIntegrityHash(snapshotChunks),
    };

    const promptResult = PresentationPromptBuilder.buildSpeakerPrompt({
      project,
      slide,
      snapshot,
    });

    expect(promptResult.userPrompt).toContain("SGLT2 inhibitors significantly reduce");
    expect(promptResult.userPrompt).toContain(snapshotChunks[0].chunkId);
  });

  // -------------------------------------------------------------------------
  // 14. Compatibility with ServerCitationValidator
  // -------------------------------------------------------------------------
  it("14. validates speaker citations against DOI/PubMed abstract snapshot in ServerCitationValidator", async () => {
    const abstractText =
      "Empagliflozin reduced hospitalization for heart failure by 21 percent in clinical trials.";

    await referenceService.addReference(actor, projectId, {
      type: "doi",
      title: "EMPEROR-Preserved Trial",
      sourceIdentifier: "10.1056/nejmoa2107038",
      bibliographicMetadata: {
        abstract: abstractText,
        sourceProvider: "crossref",
        hasAbstract: true,
      },
      extractedContent: abstractText,
    });

    const chunks = await integrationService.resolveProjectChunks(actor, projectId);
    expect(chunks).toHaveLength(1);
    const chunk = chunks[0];

    const snapshotChunks = [
      {
        chunkId: chunk.id,
        referenceId: chunk.source.referenceId,
        sourceType: chunk.source.sourceType,
        sourceTitle: chunk.source.title,
        citationLabel: chunk.source.citationLabel,
        sourceLocation: {
          startPage: null,
          endPage: null,
          slideIndex: null,
          confidence: "unknown" as const,
        },
        contentHash: chunk.chunk.contentHash,
        content: chunk.chunk.content,
        selectionScore: 0.9,
        selectionReasons: ["Lexical match"],
        rank: 1,
      },
    ];

    const slideId = randomUUID() as PresentationSlideId;
    const snapshot: SlideReferenceContextSnapshot = {
      schemaVersion: SLIDE_REFERENCE_SNAPSHOT_SCHEMA_VERSION,
      generationRunId: randomUUID(),
      selectorVersion: "heuristic-lexical-v1",
      selectedAt: new Date().toISOString(),
      projectId,
      slideId,
      slideIndex: 1,
      chunks: snapshotChunks,
      integrityHash: computeSnapshotIntegrityHash(snapshotChunks),
    };

    const createdSlide = await slideStore.createSlide({
      projectId,
      slideIndex: 1,
      title: "EMPEROR-Preserved",
      rawText: "Empagliflozin reduces heart failure hospitalization",
      extractionMetadata: {
        referenceContextSnapshot: snapshot,
      },
    });

    const validator = new ServerCitationValidator({ slideStore, projectStore });

    // Valid grounded claim citing the DOI abstract chunk
    const validRes = await validator.validateSpeakerContent({
      projectId,
      slideId: createdSlide.id,
      content: {
        speechText: "بر اساس مطالعه EMPEROR-Preserved، امپاگلیفلوزین بستری ناشی از نارسایی قلبی را کاهش می‌دهد.",
        keyPoints: ["کاهش بستری نارسایی قلبی با امپاگلیفلوزین"],
        suggestedDurationSeconds: 45,
        citations: [{ chunkId: chunk.id }],
        claims: [
          {
            text: "امپاگلیفلوزین بستری ناشی از نارسایی قلبی را ۲۱ درصد کاهش می‌دهد.",
            chunkIds: [chunk.id],
            evidenceStatus: "supported",
          },
        ],
      },
    });
    expect(validRes.valid).toBe(true);

    // Invalid ungrounded chunk ID must still be rejected
    const invalidRes = await validator.validateSpeakerContent({
      projectId,
      slideId: createdSlide.id,
      content: {
        speechText: "ادعای نامعتبر",
        keyPoints: ["نکته"],
        suggestedDurationSeconds: 30,
        citations: [{ chunkId: "non-existent-chunk-id" }],
        claims: [
          {
            text: "ادعای بدون سند",
            chunkIds: ["non-existent-chunk-id"],
            evidenceStatus: "supported",
          },
        ],
      },
    });
    expect(invalidRes.valid).toBe(false);
  });

  // -------------------------------------------------------------------------
  // 15. Per-userId Rate Limiting (10 req/min) & Invalid Requests Do Not Consume Quota
  // -------------------------------------------------------------------------
  it("15. enforces per-userId rate limit (10/min -> 429) without affecting other users or counting invalid requests", async () => {
    const user2Id = randomUUID() as UserId;
    orgStore.addMembership({
      id: randomUUID(),
      organizationId: orgId,
      userId: user2Id,
      role: "student",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    const project2 = await projectStore.create({
      organizationId: orgId,
      ownerUserId: user2Id,
      title: "User 2 Project",
      targetDurationMinutes: 10,
      academicLevel: "intermediate",
      tone: "formal_scientific",
      elaborationDepth: "balanced",
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const doiPart = decodeURIComponent(url.split("/works/")[1] ?? "10.1000/test");
      return new Response(
        JSON.stringify({
          message: {
            title: [`Article ${doiPart}`],
            DOI: doiPart,
          },
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const app = fastify();
    app.register(errorHandlerPlugin);
    await app.register(presentationReferenceRoutes, {
      service: referenceService,
      sessionService: {
        validateSessionDetails: async (token: string) => {
          const uid = token === "token-user-2" ? user2Id : userId;
          return {
            valid: true,
            revoked: false,
            user: { id: uid, userId: uid, role: "student", globalRole: null },
          };
        },
        getConfig: () => ({}),
      } as never,
      userStore: {
        findById: async (id: string) => ({ id, role: "student", globalRole: null }),
      } as never,
      articleLookupService: new ScientificArticleLookupService({ fetchFn: fetchMock }),
    });
    await app.ready();

    // Invalid DOI requests must return 400 and NOT consume rate limit or call external API
    for (let i = 0; i < 3; i++) {
      const badRes = await app.inject({
        method: "POST",
        url: `/v1/presentation/projects/${projectId}/references/lookup`,
        headers: { authorization: "Bearer token-user-1" },
        payload: { type: "doi", identifier: "not-valid" },
      });
      expect(badRes.statusCode).toBe(400);
    }
    expect(fetchMock).not.toHaveBeenCalled();

    // 10 valid requests for user1 succeed
    for (let i = 1; i <= 10; i++) {
      const res = await app.inject({
        method: "POST",
        url: `/v1/presentation/projects/${projectId}/references/lookup`,
        headers: { authorization: "Bearer token-user-1" },
        payload: { type: "doi", identifier: `10.1056/nejmoa000${i}` },
      });
      expect(res.statusCode).toBe(200);
    }

    // 11th request for user1 is rate limited with 429
    const limitedRes = await app.inject({
      method: "POST",
      url: `/v1/presentation/projects/${projectId}/references/lookup`,
      headers: { authorization: "Bearer token-user-1" },
      payload: { type: "doi", identifier: "10.1056/nejmoa0011" },
    });
    expect(limitedRes.statusCode).toBe(429);

    // User2 is completely unaffected
    const user2Res = await app.inject({
      method: "POST",
      url: `/v1/presentation/projects/${project2.id}/references/lookup`,
      headers: { authorization: "Bearer token-user-2" },
      payload: { type: "doi", identifier: "10.1056/nejmoa0099" },
    });
    expect(user2Res.statusCode).toBe(200);

    await app.close();
  });

  // -------------------------------------------------------------------------
  // 16. Write Authorization on Lookup Route
  // -------------------------------------------------------------------------
  it("16. rejects lookup from course_editor without write permission (403) and non-member (404)", async () => {
    const editorId = randomUUID() as UserId;
    const outsiderId = randomUUID() as UserId;
    orgStore.addMembership({
      id: randomUUID(),
      organizationId: orgId,
      userId: editorId,
      role: "course_editor",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const fetchMock = vi.fn() as unknown as typeof fetch;
    const app = fastify();
    app.register(errorHandlerPlugin);
    await app.register(presentationReferenceRoutes, {
      service: referenceService,
      sessionService: {
        validateSessionDetails: async (token: string) => {
          const uid = token === "token-editor" ? editorId : outsiderId;
          const role = token === "token-editor" ? "course_editor" : "student";
          return {
            valid: true,
            revoked: false,
            user: { id: uid, userId: uid, role, globalRole: null },
          };
        },
        getConfig: () => ({}),
      } as never,
      userStore: {
        findById: async (id: string) => ({ id, role: "student", globalRole: null }),
      } as never,
      articleLookupService: new ScientificArticleLookupService({ fetchFn: fetchMock }),
    });
    await app.ready();

    const editorRes = await app.inject({
      method: "POST",
      url: `/v1/presentation/projects/${projectId}/references/lookup`,
      headers: { authorization: "Bearer token-editor" },
      payload: { type: "doi", identifier: "10.1056/NEJMoa2033700" },
    });
    expect(editorRes.statusCode).toBe(403);

    const outsiderRes = await app.inject({
      method: "POST",
      url: `/v1/presentation/projects/${projectId}/references/lookup`,
      headers: { authorization: "Bearer token-outsider" },
      payload: { type: "doi", identifier: "10.1056/NEJMoa2033700" },
    });
    expect(outsiderRes.statusCode).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();

    await app.close();
  });

  // -------------------------------------------------------------------------
  // 17. Response Size Limit (> 2MB via Content-Length and ReadableStream)
  // -------------------------------------------------------------------------
  it("17. rejects oversized responses (> 2MB) both via Content-Length and streaming body before parsing", async () => {
    const headerOversizedFetch = vi.fn(async () => {
      return new Response("{}", {
        status: 200,
        headers: { "Content-Length": String(3 * 1024 * 1024) },
      });
    }) as unknown as typeof fetch;

    const headerService = new ScientificArticleLookupService({ fetchFn: headerOversizedFetch });
    await expect(
      headerService.lookup({ type: "doi", identifier: "10.1056/NEJMoa2033700" }),
    ).rejects.toMatchObject({
      code: "unprocessable",
      message: expect.stringContaining("بیش از حد مجاز"),
    });

    // Stream exceeding 2MB without Content-Length header
    const streamOversizedFetch = vi.fn(async () => {
      const chunk = new Uint8Array(600 * 1024); // 600KB per chunk -> 4 chunks = 2.4MB
      let count = 0;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (count >= 4) {
            controller.close();
            return;
          }
          count++;
          controller.enqueue(chunk);
        },
      });
      return new Response(stream, { status: 200 });
    }) as unknown as typeof fetch;

    const streamService = new ScientificArticleLookupService({ fetchFn: streamOversizedFetch });
    await expect(
      streamService.lookup({ type: "pubmed", identifier: "34449189" }),
    ).rejects.toMatchObject({
      code: "unprocessable",
      message: expect.stringContaining("بیش از حد مجاز"),
    });
  });

  // -------------------------------------------------------------------------
  // 18. Clearing Abstract & Restoring Abstract on Manual Text Removal
  // -------------------------------------------------------------------------
  it("18. downgrades abstract_only to metadata_only when abstract is cleared, and preserves original abstract when manual text is cleared", async () => {
    const originalAbstract = "Original PubMed abstract on heart failure.";
    const ref = await referenceService.addReference(actor, projectId, {
      type: "pubmed",
      title: "Heart Failure Study",
      sourceIdentifier: "34449189",
      bibliographicMetadata: {
        pmid: "34449189",
        abstract: originalAbstract,
        sourceProvider: "ncbi",
        hasAbstract: true,
      },
      extractedContent: originalAbstract,
    });
    expect(ref.accessStatus).toBe("abstract_only");

    // Case A: User clears extractedContent on abstract_only -> becomes metadata_only and produces 0 chunks
    const cleared = await referenceService.updateReference(actor, projectId, ref.id, {
      extractedContent: "",
    });
    expect(cleared.accessStatus).toBe("metadata_only");
    expect(cleared.extractedContent).toBeNull();
    const chunksAfterClear = await integrationService.resolveProjectChunks(actor, projectId);
    expect(chunksAfterClear).toHaveLength(0);

    // Case B: User adds manual text -> manual_text_provided; then clears manual text -> restores abstract_only
    const withManual = await referenceService.updateReference(actor, projectId, ref.id, {
      extractedContent: "User custom clinical notes.",
    });
    expect(withManual.accessStatus).toBe("manual_text_provided");

    const manualCleared = await referenceService.updateReference(actor, projectId, ref.id, {
      extractedContent: null,
    });
    expect(manualCleared.accessStatus).toBe("abstract_only");
    expect(manualCleared.bibliographicMetadata.abstract).toBe(originalAbstract);
    const chunksRestored = await integrationService.resolveProjectChunks(actor, projectId);
    expect(chunksRestored).toHaveLength(1);
    expect(chunksRestored[0].chunk.content).toBe(originalAbstract);
  });

  // -------------------------------------------------------------------------
  // 19. Distinct HTTP Error Mapping (429, 503, Malformed Response)
  // -------------------------------------------------------------------------
  it("19. maps external 429, 503, and malformed responses to distinct HTTP status codes via DomainError", async () => {
    const fetch429 = vi.fn(async () => new Response("Too Many Requests", { status: 429 })) as unknown as typeof fetch;
    const service429 = new ScientificArticleLookupService({ fetchFn: fetch429 });
    await expect(
      service429.lookup({ type: "doi", identifier: "10.1056/NEJMoa2033700" }),
    ).rejects.toMatchObject({ code: "too_many_requests" });

    const fetch503 = vi.fn(async () => new Response("Service Unavailable", { status: 503 })) as unknown as typeof fetch;
    const service503 = new ScientificArticleLookupService({ fetchFn: fetch503 });
    await expect(
      service503.lookup({ type: "doi", identifier: "10.1056/NEJMoa2033700" }),
    ).rejects.toMatchObject({ code: "service_unavailable" });

    const fetchBadJson = vi.fn(async () => new Response("not-json", { status: 200 })) as unknown as typeof fetch;
    const serviceBadJson = new ScientificArticleLookupService({ fetchFn: fetchBadJson });
    await expect(
      serviceBadJson.lookup({ type: "doi", identifier: "10.1056/NEJMoa2033700" }),
    ).rejects.toMatchObject({ code: "unprocessable" });
  });
});
