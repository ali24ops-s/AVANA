export type { CalloutType } from "@avana/domain";

export type PackSectionKey =
  | "lesson"
  | "flashcards"
  | "quiz"
  | "review_summary"
  | "mind_map";

export interface PackLessonSession {
  id: string;
  title: string;
  renderedHtml: string;
  plainText: string;
  estimatedMinutes: number | null;
}

export interface PackFlashcard {
  id: string;
  questionHtml: string;
  answerHtml: string;
  explanationHtml: string | null;
  cardType: string;
  difficulty: string;
}

export interface PackQuizQuestion {
  id: string;
  questionHtml: string;
  questionType: "multiple_choice" | "true_false" | "fill_blank";
  difficulty: string;
  choicesHtml: Array<{ text: string; html: string }>;
  correctAnswerText: string;
  correctAnswerHtml?: string;
  explanationHtml: string | null;
}

export interface PackReviewSummarySection {
  title: string;
  keyPointsHtml: string[];
  mechanismsHtml: string[];
  classificationsHtml: string[];
  comparisons: Array<
    | {
        kind: "structured";
        conceptA: string;
        conceptB: string;
        keyDifferences: string;
        axes: Array<{ criterion: string; valueA: string; valueB: string }>;
      }
    | { kind: "text"; html: string }
  >;
  memorizationPointsHtml: string[];
  examPointsHtml: string[];
}

export interface PackReviewSummary {
  title: string;
  estimatedReadingMinutes: number;
  overviewHtml: string;
  sections: PackReviewSummarySection[];
  finalTakeawaysHtml: string[];
}

export interface DecryptedAvanaPackPayload {
  version: number;
  packId: string;
  title: string;
  courseTitle: string;
  generatedAt: string;
  availableSections: PackSectionKey[];
  lesson: {
    title: string;
    sessions: PackLessonSession[];
  } | null;
  flashcards: PackFlashcard[] | null;
  quiz: {
    title: string;
    questions: PackQuizQuestion[];
  } | null;
  reviewSummary: PackReviewSummary | null;
  mindMapHtml: string | null;
}
