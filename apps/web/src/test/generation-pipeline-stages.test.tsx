/**
 * Pipeline Stage Filtering Tests (Domain + GenerationDetailsModal UI).
 *
 * Verifies:
 * - Only lesson -> shared stages + lessons ONLY (no flashcards, mcqs, summary)
 * - Only flashcard -> shared stages + flashcards ONLY
 * - Only quiz -> shared stages + mcqs ONLY
 * - Only review_summary -> shared stages + summary ONLY
 * - lesson,flashcard -> shared stages + lessons + flashcards ONLY
 * - lesson,quiz -> shared stages + lessons + mcqs ONLY
 * - All 4 outputs -> shared stages + all 4 output stages
 * - Empty or invalid settings -> shared stages ONLY + transparent unknown-config notice (no output stages)
 * - Retry preserves pipeline stages for initial requestedTypes
 * - Unselected output stages never appear even if stage/status changes
 */

import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { buildGenerationPipelineStages } from "@avana/domain";
import { GenerationDetailsModal } from "../components/generation/GenerationDetailsModal.js";
import type { ActiveGenerationItem } from "../lib/api/generation.js";

const OUTPUT_STAGE_LABELS = {
  lessons: "تولید درس‌ها",
  flashcards: "تولید فلش‌کارت‌ها",
  mcqs: "تولید سوالات",
  summary: "تولید خلاصه مرور",
} as const;

const SHARED_STAGE_LABELS = ["صف", "برنامه‌ریزی", "تکمیل"] as const;

function makeItem(
  overrides: Partial<ActiveGenerationItem> = {},
): ActiveGenerationItem {
  return {
    documentId: "doc-pipeline-1",
    documentName: "pharmacology.pdf",
    courseId: "course-1",
    organizationId: "org-1",
    status: "generating",
    stage: "planning",
    stageLabel: null,
    progress: { current: 1, total: 3, percentage: 33 },
    stageStartedAt: new Date().toISOString(),
    lastActivityAt: new Date().toISOString(),
    error: null,
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

function getTimelineContainer() {
  const heading = screen.getByText("مراحل پایپ‌لاین تولید هوشمند (Timeline)");
  return heading.closest("div")!;
}

describe("Generation Pipeline Stages Filtering", () => {
  it("Domain helper builds exact stages for every output combination and hides output stages when invalid", () => {
    expect(buildGenerationPipelineStages(["lesson"])).toEqual({
      stages: ["queued", "planning", "lessons", "completed"],
      requestedTypes: ["lesson"],
      isConfigurationKnown: true,
    });
    expect(buildGenerationPipelineStages(["flashcard"])).toEqual({
      stages: ["queued", "planning", "flashcards", "completed"],
      requestedTypes: ["flashcard"],
      isConfigurationKnown: true,
    });
    expect(buildGenerationPipelineStages(["quiz"])).toEqual({
      stages: ["queued", "planning", "mcqs", "completed"],
      requestedTypes: ["quiz"],
      isConfigurationKnown: true,
    });
    expect(buildGenerationPipelineStages(["review_summary"])).toEqual({
      stages: ["queued", "planning", "summary", "completed"],
      requestedTypes: ["review_summary"],
      isConfigurationKnown: true,
    });
    expect(buildGenerationPipelineStages("lesson,flashcard")).toEqual({
      stages: ["queued", "planning", "lessons", "flashcards", "completed"],
      requestedTypes: ["lesson", "flashcard"],
      isConfigurationKnown: true,
    });
    expect(buildGenerationPipelineStages("lesson,quiz")).toEqual({
      stages: ["queued", "planning", "lessons", "mcqs", "completed"],
      requestedTypes: ["lesson", "quiz"],
      isConfigurationKnown: true,
    });
    expect(buildGenerationPipelineStages("all")).toEqual({
      stages: ["queued", "planning", "lessons", "flashcards", "mcqs", "summary", "completed"],
      requestedTypes: ["lesson", "flashcard", "quiz", "review_summary"],
      isConfigurationKnown: true,
    });
    expect(buildGenerationPipelineStages("study_plan")).toEqual({
      stages: ["queued", "planning", "completed"],
      requestedTypes: [],
      isConfigurationKnown: false,
    });
    expect(buildGenerationPipelineStages(undefined)).toEqual({
      stages: ["queued", "planning", "completed"],
      requestedTypes: [],
      isConfigurationKnown: false,
    });
  });

  const uiCases: Array<{
    name: string;
    requestedTypes: ActiveGenerationItem["requestedTypes"];
    expectedOutputs: Array<keyof typeof OUTPUT_STAGE_LABELS>;
    forbiddenOutputs: Array<keyof typeof OUTPUT_STAGE_LABELS>;
  }> = [
    {
      name: "only lesson",
      requestedTypes: ["lesson"],
      expectedOutputs: ["lessons"],
      forbiddenOutputs: ["flashcards", "mcqs", "summary"],
    },
    {
      name: "only flashcard",
      requestedTypes: ["flashcard"],
      expectedOutputs: ["flashcards"],
      forbiddenOutputs: ["lessons", "mcqs", "summary"],
    },
    {
      name: "only quiz",
      requestedTypes: ["quiz"],
      expectedOutputs: ["mcqs"],
      forbiddenOutputs: ["lessons", "flashcards", "summary"],
    },
    {
      name: "only review_summary",
      requestedTypes: ["review_summary"],
      expectedOutputs: ["summary"],
      forbiddenOutputs: ["lessons", "flashcards", "mcqs"],
    },
    {
      name: "lesson + flashcard",
      requestedTypes: ["lesson", "flashcard"],
      expectedOutputs: ["lessons", "flashcards"],
      forbiddenOutputs: ["mcqs", "summary"],
    },
    {
      name: "lesson + quiz",
      requestedTypes: ["lesson", "quiz"],
      expectedOutputs: ["lessons", "mcqs"],
      forbiddenOutputs: ["flashcards", "summary"],
    },
    {
      name: "all 4 outputs",
      requestedTypes: ["lesson", "flashcard", "quiz", "review_summary"],
      expectedOutputs: ["lessons", "flashcards", "mcqs", "summary"],
      forbiddenOutputs: [],
    },
  ];

  for (const tc of uiCases) {
    it(`GenerationDetailsModal renders exact stages for ${tc.name} and omits unselected outputs`, () => {
      render(
        <GenerationDetailsModal
          isOpen={true}
          onClose={vi.fn()}
          items={[makeItem({ requestedTypes: tc.requestedTypes })]}
        />,
      );

      const timeline = getTimelineContainer();
      for (const sharedLabel of SHARED_STAGE_LABELS) {
        expect(within(timeline).getAllByText(sharedLabel)).toHaveLength(1);
      }
      for (const key of tc.expectedOutputs) {
        expect(within(timeline).getByText(OUTPUT_STAGE_LABELS[key])).toBeDefined();
      }
      for (const key of tc.forbiddenOutputs) {
        expect(within(timeline).queryByText(OUTPUT_STAGE_LABELS[key])).toBeNull();
      }
    });
  }

  it("Empty or invalid requestedTypes hides all output-specific stages and shows transparent notice", () => {
    render(
      <GenerationDetailsModal
        isOpen={true}
        onClose={vi.fn()}
        items={[makeItem({ requestedTypes: undefined })]}
      />,
    );

    const timeline = getTimelineContainer();
    for (const sharedLabel of SHARED_STAGE_LABELS) {
      expect(within(timeline).getAllByText(sharedLabel)).toHaveLength(1);
    }
    for (const label of Object.values(OUTPUT_STAGE_LABELS)) {
      expect(within(timeline).queryByText(label)).toBeNull();
    }
    expect(
      within(timeline).getByText(/تنظیمات خروجی‌های این فرآیند نامشخص است/),
    ).toBeDefined();
  });

  it("Retry and stage transitions keep showing only initial selected outputs", () => {
    const { rerender } = render(
      <GenerationDetailsModal
        isOpen={true}
        onClose={vi.fn()}
        items={[makeItem({ status: "failed", stage: "lesson", requestedTypes: ["lesson"] })]}
      />,
    );

    let timeline = getTimelineContainer();
    expect(within(timeline).getByText(OUTPUT_STAGE_LABELS.lessons)).toBeDefined();
    expect(within(timeline).queryByText(OUTPUT_STAGE_LABELS.flashcards)).toBeNull();
    expect(within(timeline).queryByText(OUTPUT_STAGE_LABELS.mcqs)).toBeNull();
    expect(within(timeline).queryByText(OUTPUT_STAGE_LABELS.summary)).toBeNull();

    // After Retry transitions to completed, unselected outputs still never appear
    rerender(
      <GenerationDetailsModal
        isOpen={true}
        onClose={vi.fn()}
        items={[makeItem({ status: "completed", stage: "completed", requestedTypes: ["lesson"] })]}
      />,
    );

    timeline = getTimelineContainer();
    expect(within(timeline).getByText(OUTPUT_STAGE_LABELS.lessons)).toBeDefined();
    expect(within(timeline).queryByText(OUTPUT_STAGE_LABELS.flashcards)).toBeNull();
    expect(within(timeline).queryByText(OUTPUT_STAGE_LABELS.mcqs)).toBeNull();
    expect(within(timeline).queryByText(OUTPUT_STAGE_LABELS.summary)).toBeNull();
  });
});
