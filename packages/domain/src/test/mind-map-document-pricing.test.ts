import { describe, it, expect } from "vitest";
import {
  ALL_GENERATION_TYPES,
  ENABLED_GENERATION_TYPES,
  isGenerationTypeEnabled,
  normalizeRequestedContentTypes,
} from "../generation.js";
import { calculateEstimatedGenerationCost } from "../cost-estimation.js";
import {
  calculateReferenceBasedUserPrice,
  REFERENCE_DOCUMENT_METRICS,
} from "../reference-pricing.js";
import { MIND_MAP_COST_TOMAN } from "../wallet.js";

describe("Document-level mind_map generation domain support", () => {
  it("includes mind_map in ALL_GENERATION_TYPES and ENABLED_GENERATION_TYPES", () => {
    expect(ALL_GENERATION_TYPES).toContain("mind_map");
    expect(ENABLED_GENERATION_TYPES).toContain("mind_map");
    expect(isGenerationTypeEnabled("mind_map")).toBe(true);
  });

  it("normalizes mind_map requests and preserves canonical order", () => {
    expect(normalizeRequestedContentTypes(["mind_map", "lesson"])).toEqual([
      "lesson",
      "mind_map",
    ]);
    expect(normalizeRequestedContentTypes("all")).toContain("mind_map");
  });

  it("estimates real token consumption for mind_map scaled by document size", () => {
    const smallDoc = calculateEstimatedGenerationCost({
      documentMetrics: {
        pageCount: 2,
        chunkCount: 2,
        totalTokens: 1_000,
        totalCharacters: 4_000,
      },
      types: ["mind_map"],
    });

    const largeDoc = calculateEstimatedGenerationCost({
      documentMetrics: {
        pageCount: 24,
        chunkCount: 24,
        totalTokens: 30_000,
        totalCharacters: 120_000,
      },
      types: ["mind_map"],
    });

    expect(smallDoc.breakdown.mind_map).toBeDefined();
    expect(largeDoc.breakdown.mind_map).toBeDefined();
    expect(largeDoc.breakdown.mind_map!.inputTokens).toBeGreaterThan(
      smallDoc.breakdown.mind_map!.inputTokens,
    );
    expect(largeDoc.breakdown.mind_map!.outputTokens).toBeGreaterThan(
      smallDoc.breakdown.mind_map!.outputTokens,
    );
  });

  it("prices mind_map relative to reference document volume and MIND_MAP_COST_TOMAN", () => {
    const baseline = calculateReferenceBasedUserPrice({
      targetUsableTokens: REFERENCE_DOCUMENT_METRICS.usableExtractedTokens,
      types: ["mind_map"],
    });
    expect(baseline.stagePrices.mind_map?.roundedPriceToman).toBe(MIND_MAP_COST_TOMAN);

    const doubleDoc = calculateReferenceBasedUserPrice({
      targetUsableTokens: REFERENCE_DOCUMENT_METRICS.usableExtractedTokens * 2,
      types: ["mind_map"],
    });
    expect(doubleDoc.stagePrices.mind_map?.roundedPriceToman).toBe(
      MIND_MAP_COST_TOMAN * 2,
    );

    const audioDoc = calculateReferenceBasedUserPrice({
      targetUsableTokens: REFERENCE_DOCUMENT_METRICS.usableExtractedTokens,
      types: ["mind_map"],
      priceMultiplier: 2,
    });
    expect(audioDoc.stagePrices.mind_map?.roundedPriceToman).toBe(
      MIND_MAP_COST_TOMAN * 2,
    );
  });
});
