import type { FlashcardPayload, LessonPayload, QuizPayload } from "@avana/domain";

export interface ExtractedLessonSession {
  id: string;
  title: string;
  contentMarkdown: string;
  estimatedMinutes: number | null;
}

export interface ExtractedFlashcard {
  id: string;
  question: string;
  answer: string;
  explanation: string | null;
  cardType: string;
  difficulty: string;
}

export interface ExtractedQuizQuestion {
  id: string;
  question: string;
  questionType: string;
  difficulty: string;
  choices: string[];
  correctAnswer: unknown;
  explanation: string | null;
}

/**
 * Extracts valid, non-empty lesson sessions from a generated content draft payload.
 */
export function extractValidLessonSessionsFromDraft(
  draftId: string,
  rawPayload: unknown,
  fallbackTitle: string,
): { title: string; sessions: ExtractedLessonSession[] } {
  const payload = rawPayload as LessonPayload | undefined;
  if (!payload || typeof payload !== "object") {
    return { title: fallbackTitle, sessions: [] };
  }

  const resolvedTitle = payload.title || fallbackTitle;
  const sessions: ExtractedLessonSession[] = [];

  if (Array.isArray(payload.sessions) && payload.sessions.length > 0) {
    payload.sessions.forEach((s, idx) => {
      if (s?.contentMarkdown && s.contentMarkdown.trim().length > 0) {
        sessions.push({
          id: `${draftId}-s${idx}`,
          title: s.title,
          contentMarkdown: s.contentMarkdown,
          estimatedMinutes: s.estimatedMinutes ?? null,
        });
      }
    });
  } else if (payload.contentMarkdown && payload.contentMarkdown.trim().length > 0) {
    sessions.push({
      id: draftId,
      title: resolvedTitle,
      contentMarkdown: payload.contentMarkdown,
      estimatedMinutes: null,
    });
  }

  return { title: resolvedTitle, sessions };
}

/**
 * Extracts valid flashcards (with non-empty question and answer) from a draft payload.
 */
export function extractValidFlashcardsFromDraft(
  draftId: string,
  rawPayload: unknown,
): ExtractedFlashcard[] {
  type FlashcardDraftShape = FlashcardPayload & {
    flashcards?: Array<{
      question?: string;
      answer?: string;
      explanation?: string;
      cardType?: string;
      difficulty?: string;
    }>;
  };
  const payload = rawPayload as FlashcardDraftShape | undefined;
  if (!payload || typeof payload !== "object") {
    return [];
  }

  const list = Array.isArray(payload.cards)
    ? payload.cards
    : Array.isArray(payload.flashcards)
      ? payload.flashcards
      : payload.question && payload.answer
        ? [
            {
              question: payload.question,
              answer: payload.answer,
              explanation: payload.explanation,
              cardType: payload.cardType,
              difficulty: payload.difficulty,
            },
          ]
        : [];

  const cards: ExtractedFlashcard[] = [];
  list.forEach((c, idx) => {
    if (
      typeof c?.question === "string" &&
      c.question.trim().length > 0 &&
      typeof c?.answer === "string" &&
      c.answer.trim().length > 0
    ) {
      cards.push({
        id: `${draftId}-c${idx}`,
        question: c.question,
        answer: c.answer,
        explanation: c.explanation ?? null,
        cardType: c.cardType ?? "definition",
        difficulty: c.difficulty ?? "medium",
      });
    }
  });
  return cards;
}

/**
 * Extracts valid quiz questions from a draft payload.
 */
export function extractValidQuizQuestionsFromDraft(
  draftId: string,
  rawPayload: unknown,
  fallbackTitle: string,
): { title: string; questions: ExtractedQuizQuestion[] } {
  type QuizDraftShape = QuizPayload & {
    quiz?: { title?: string; questions?: QuizPayload["questions"] };
  };
  const payload = rawPayload as QuizDraftShape | undefined;
  if (!payload || typeof payload !== "object") {
    return { title: fallbackTitle, questions: [] };
  }

  const title = payload.title || payload.quiz?.title || fallbackTitle;
  const rawList = Array.isArray(payload.questions)
    ? payload.questions
    : Array.isArray(payload.quiz?.questions)
      ? payload.quiz.questions
      : [];

  const questions: ExtractedQuizQuestion[] = [];
  rawList.forEach((qq, idx) => {
    if (typeof qq?.question === "string" && qq.question.trim().length > 0) {
      questions.push({
        id: `${draftId}-q${idx}`,
        question: qq.question,
        questionType: qq.questionType || "multiple_choice",
        difficulty: qq.difficulty ?? "medium",
        choices: Array.isArray(qq.choices) ? qq.choices.map(String) : [],
        correctAnswer: qq.correctAnswer,
        explanation: qq.explanation ?? null,
      });
    }
  });

  return { title, questions };
}
