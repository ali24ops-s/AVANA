export type PackMasteryLevel = "not_mastered" | "partial" | "mastered";

export interface PackQuizResultSummary {
  correct: number;
  total: number;
  percent: number;
  completedAt: string;
}

export interface PackStudyProgress {
  completedSessions: string[];
  reviewedCards: string[];
  masteredCards: string[];
  cardMastery: Record<string, PackMasteryLevel>;
  quizResults: PackQuizResultSummary | null;
  lastSection: string;
  lastSessionIndex: number;
}

const DEFAULT_PROGRESS: PackStudyProgress = {
  completedSessions: [],
  reviewedCards: [],
  masteredCards: [],
  cardMastery: {},
  quizResults: null,
  lastSection: "intro",
  lastSessionIndex: 0,
};

function getStorageKey(packId: string, userId: string): string {
  return `avana_pack_progress_${userId}_${packId}`;
}

export function loadPackStudyProgress(
  packId: string,
  userId?: string | null,
): PackStudyProgress {
  const normalizedUserId = userId?.trim() ?? "";
  // Fail closed when userId is absent so legacy ownerless keys (`avana_pack_progress_${packId}`)
  // are neither exposed nor deleted.
  if (!packId || !normalizedUserId || typeof window === "undefined") {
    return { ...DEFAULT_PROGRESS, cardMastery: {} };
  }
  try {
    const raw = window.localStorage.getItem(
      getStorageKey(packId, normalizedUserId),
    );
    if (!raw) return { ...DEFAULT_PROGRESS, cardMastery: {} };
    const parsed = JSON.parse(raw) as Partial<PackStudyProgress>;
    const completedSessions = Array.isArray(parsed.completedSessions)
      ? parsed.completedSessions
      : [];
    const reviewedCards = Array.isArray(parsed.reviewedCards)
      ? parsed.reviewedCards
      : [];
    const masteredCards = Array.isArray(parsed.masteredCards)
      ? parsed.masteredCards
      : [];
    const cardMastery: Record<string, PackMasteryLevel> =
      parsed.cardMastery && typeof parsed.cardMastery === "object"
        ? { ...parsed.cardMastery }
        : {};
    masteredCards.forEach((id) => {
      if (!cardMastery[id]) cardMastery[id] = "mastered";
    });
    return {
      completedSessions,
      reviewedCards,
      masteredCards,
      cardMastery,
      quizResults: parsed.quizResults ?? null,
      lastSection:
        typeof parsed.lastSection === "string" ? parsed.lastSection : "intro",
      lastSessionIndex:
        typeof parsed.lastSessionIndex === "number"
          ? parsed.lastSessionIndex
          : 0,
    };
  } catch {
    return { ...DEFAULT_PROGRESS, cardMastery: {} };
  }
}

export function savePackStudyProgress(
  packId: string,
  progress: PackStudyProgress,
  userId?: string | null,
): void {
  const normalizedUserId = userId?.trim() ?? "";
  if (!packId || !normalizedUserId || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      getStorageKey(packId, normalizedUserId),
      JSON.stringify(progress),
    );
  } catch {
    // Ignore storage quota / private mode errors
  }
}
