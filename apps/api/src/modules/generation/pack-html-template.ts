/* eslint-disable no-secrets/no-secrets */
/**
 * AVANA Pack Standalone Offline HTML Builder (Phase 1 — Standard Pack).
 *
 * Architecture:
 *   Pack Data -> Content Normalizer -> HTML Renderer -> Optional Encryption Layer -> Final HTML
 *
 * Guarantees:
 * - Valid HTML5, RTL Persian-first, Light-first design aligned with AVANA design tokens.
 * - Zero external dependencies (no CDN, no remote fonts, no fetch calls).
 * - Embedded Estedad WOFF2 font (Regular + Bold) and AVANA SVG logo from @avana/domain.
 * - Pre-rendered Markdown + KaTeX + Callouts + Chemical SVGs via pdf-template's markdownToSafeHtml.
 * - Reuses @avana/domain's buildMindMapHtml inside an isolated srcdoc viewport for 100% MindMap fidelity.
 * - Local study progress persistence in localStorage keyed by packId.
 * - Clean extension point for Phase 2/3 Optional Encryption Layer without rewriting the renderer.
 */

import type {
  FlashcardDifficulty,
  QuizQuestionDifficulty,
  ReviewSummaryComparison,
  ReviewSummaryPayload,
} from "@avana/domain";
import {
  AVANA_LOGO_SVG,
  ESTEDAD_BOLD_WOFF2_BASE64,
  ESTEDAD_REGULAR_WOFF2_BASE64,
  buildMindMapHtml,
  escapeHtml,
  toPersianDigits,
} from "@avana/domain";
import type { MindMapPayload } from "@avana/contracts";
import { getInlinedKatexCss, markdownToSafeHtml } from "../admin/pdf-template.js";
import { renderSmilesToSvg } from "../admin/chemical-svg-renderer.js";
import { buildProtectedPackClientScript } from "./protected-pack-client.js";

export interface AvanaPackLessonSession {
  id: string;
  title: string;
  contentMarkdown: string;
  estimatedMinutes?: number | null;
}

export interface AvanaPackFlashcard {
  id: string;
  question: string;
  answer: string;
  explanation?: string | null;
  cardType?: string | null;
  difficulty?: FlashcardDifficulty | string | null;
}

export interface AvanaPackQuizQuestion {
  id: string;
  question: string;
  questionType: "multiple_choice" | "true_false" | "fill_blank" | string;
  difficulty?: QuizQuestionDifficulty | string | null;
  choices: string[];
  correctAnswerText: string;
  explanation?: string | null;
}

export interface AvanaPackQuiz {
  title: string;
  questions: AvanaPackQuizQuestion[];
}

export interface AvanaPackRawInput {
  packId: string;
  documentId?: string | null;
  courseId?: string | null;
  title: string;
  courseTitle?: string | null;
  generatedAt: string;
  lesson?: {
    title: string;
    sessions: AvanaPackLessonSession[];
  } | null;
  flashcards?: AvanaPackFlashcard[] | null;
  quiz?: AvanaPackQuiz | null;
  reviewSummary?: ReviewSummaryPayload | null;
  mindMap?: MindMapPayload | null;
}

export interface NormalizedPackLessonSession {
  id: string;
  title: string;
  renderedHtml: string;
  plainText: string;
  estimatedMinutes: number | null;
}

export interface NormalizedPackFlashcard {
  id: string;
  questionHtml: string;
  answerHtml: string;
  explanationHtml: string | null;
  cardType: string;
  difficulty: string;
}

export interface NormalizedPackQuizQuestion {
  id: string;
  questionHtml: string;
  questionType: "multiple_choice" | "true_false" | "fill_blank";
  difficulty: string;
  choicesHtml: Array<{ text: string; html: string }>;
  correctAnswerText: string;
  correctAnswerHtml?: string;
  explanationHtml: string | null;
}

export interface NormalizedPackReviewSummarySection {
  title: string;
  keyPointsHtml: string[];
  mechanismsHtml: string[];
  classificationsHtml: string[];
  comparisons: Array<
    | { kind: "structured"; conceptA: string; conceptB: string; keyDifferences: string; axes: Array<{ criterion: string; valueA: string; valueB: string }> }
    | { kind: "text"; html: string }
  >;
  memorizationPointsHtml: string[];
  examPointsHtml: string[];
}

export interface NormalizedPackReviewSummary {
  title: string;
  estimatedReadingMinutes: number;
  overviewHtml: string;
  sections: NormalizedPackReviewSummarySection[];
  finalTakeawaysHtml: string[];
}

export interface NormalizedAvanaPackData {
  version: 1;
  packId: string;
  title: string;
  courseTitle: string;
  generatedAt: string;
  availableSections: Array<"lesson" | "flashcards" | "quiz" | "review_summary" | "mind_map">;
  lesson: {
    title: string;
    sessions: NormalizedPackLessonSession[];
  } | null;
  flashcards: NormalizedPackFlashcard[] | null;
  quiz: {
    title: string;
    questions: NormalizedPackQuizQuestion[];
  } | null;
  reviewSummary: NormalizedPackReviewSummary | null;
  mindMapHtml: string | null;
}

export interface PackEncryptionLayer {
  enabled: boolean;
  transformPayload?: (serializedJson: string) => {
    encryptedPayload: string;
    unlockShellHtml?: string;
  };
}

export interface BuildAvanaPackHtmlOptions {
  encryptionLayer?: PackEncryptionLayer;
}

function stripHtmlToPlainText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeQuizQuestionType(
  raw: string,
): "multiple_choice" | "true_false" | "fill_blank" {
  const lower = String(raw || "").toLowerCase().trim();
  if (lower === "true_false") return "true_false";
  if (lower === "fill_blank") return "fill_blank";
  return "multiple_choice";
}

function normalizeReviewComparison(
  comp: ReviewSummaryComparison | string,
): NormalizedPackReviewSummarySection["comparisons"][number] {
  if (typeof comp === "string") {
    return {
      kind: "text",
      html: markdownToSafeHtml(normalizePackLessonMarkdown(comp), { enableCallouts: false }),
    };
  }
  return {
    kind: "structured",
    conceptA: comp.conceptA ?? "",
    conceptB: comp.conceptB ?? "",
    keyDifferences: comp.keyDifferences ?? "",
    axes: Array.isArray(comp.axes)
      ? comp.axes.map((a) => ({
          criterion: a.criterion ?? "",
          valueA: a.valueA ?? "",
          valueB: a.valueB ?? "",
        }))
      : [],
  };
}

/**
 * Normalizes AVANA Pack markdown text fields:
 * - Strips invalid ASCII control characters (preserving tab \t and line breaks \n/\r)
 * - Repairs start-of-line corrupted divider+newline artifacts (e.g. `---n` from `---\n`)
 * Strictly preserves code blocks, math blocks, scientific hyphens, and intentional `---name` identifiers.
 */
export function normalizePackLessonMarkdown(markdown: string): string {
  if (!markdown || typeof markdown !== "string") return "";

  const protectedSplit = markdown.split(
    /(```[\s\S]*?```|`[^`\n]+`|\$\$[\s\S]*?\$\$|\$(?!\s)[^$\n]+(?<!\s)\$)/g,
  );

  return protectedSplit
    .map((part, idx) => {
      if (idx % 2 === 1) return part;

      // Strip invalid ASCII control chars while preserving \t (0x09), \n (0x0A), \r (0x0D)
      let out = part.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "");
      // 1. Standalone line with corrupted newline suffix after divider: "---n", "---nn", "n---n"
      out = out.replace(
        /^[ \t]*n?(-{3,})n+[ \t\u200B-\u200F\uFEFF\u00A0]*$/gm,
        "$1",
      );
      // 2. Divider + corrupted newline glued to ATX heading: "---n### عنوان"
      out = out.replace(
        /^[ \t]*(-{3,})n+[ \t]*(#{1,6}(?!#)[ \t]*\S.*)$/gm,
        "$1\n\n$2",
      );
      // 3. Divider + corrupted newline glued to non-ASCII/Persian prose or list/blockquote
      out = out.replace(
        /^[ \t]*(-{3,})n+[ \t]*([^\x00-\x7F].*|[*\->].*|(?:\d+[.)]\s).*)$/gm,
        "$1\n\n$2",
      );
      return out;
    })
    .join("");
}

/**
 * Step 1 of pipeline: Content Normalizer.
 * Converts raw domain payloads into sanitized, pre-rendered, self-contained structures.
 */
export function normalizeAvanaPackData(raw: AvanaPackRawInput): NormalizedAvanaPackData {
  const availableSections: NormalizedAvanaPackData["availableSections"] = [];

  let lesson: NormalizedAvanaPackData["lesson"] = null;
  if (raw.lesson && raw.lesson.sessions.length > 0) {
    const sessions: NormalizedPackLessonSession[] = raw.lesson.sessions.map((s) => {
      const preparedMarkdown = normalizePackLessonMarkdown(s.contentMarkdown);
      const renderedHtml = markdownToSafeHtml(preparedMarkdown, {
        enableCallouts: true,
        calloutVariant: "ultra",
      });
      return {
        id: s.id,
        title: s.title,
        renderedHtml,
        plainText: stripHtmlToPlainText(renderedHtml),
        estimatedMinutes: s.estimatedMinutes ?? null,
      };
    });
    lesson = { title: raw.lesson.title, sessions };
    availableSections.push("lesson");
  }

  let flashcards: NormalizedAvanaPackData["flashcards"] = null;
  if (raw.flashcards && raw.flashcards.length > 0) {
    flashcards = raw.flashcards.map((c) => ({
      id: c.id,
      questionHtml: markdownToSafeHtml(normalizePackLessonMarkdown(c.question), { enableCallouts: false }),
      answerHtml: markdownToSafeHtml(normalizePackLessonMarkdown(c.answer), { enableCallouts: false }),
      explanationHtml: c.explanation
        ? markdownToSafeHtml(normalizePackLessonMarkdown(c.explanation), { enableCallouts: false })
        : null,
      cardType: c.cardType || "definition",
      difficulty: c.difficulty || "medium",
    }));
    availableSections.push("flashcards");
  }

  let quiz: NormalizedAvanaPackData["quiz"] = null;
  if (raw.quiz && raw.quiz.questions.length > 0) {
    quiz = {
      title: raw.quiz.title,
      questions: raw.quiz.questions.map((q) => {
        const qType = normalizeQuizQuestionType(q.questionType);
        const effectiveChoices =
          qType === "true_false" && q.choices.length === 0
            ? ["صحیح", "غلط"]
            : q.choices;
        return {
          id: q.id,
          questionHtml: markdownToSafeHtml(normalizePackLessonMarkdown(q.question), { enableCallouts: false }),
          questionType: qType,
          difficulty: q.difficulty || "medium",
          choicesHtml: effectiveChoices.map((c) => ({
            text: c,
            html: markdownToSafeHtml(normalizePackLessonMarkdown(c), { enableCallouts: false }),
          })),
          correctAnswerText: q.correctAnswerText,
          correctAnswerHtml: markdownToSafeHtml(normalizePackLessonMarkdown(q.correctAnswerText), { enableCallouts: false }),
          explanationHtml: q.explanation
            ? markdownToSafeHtml(normalizePackLessonMarkdown(q.explanation), { enableCallouts: false })
            : null,
        };
      }),
    };
    availableSections.push("quiz");
  }

  let reviewSummary: NormalizedAvanaPackData["reviewSummary"] = null;
  if (raw.reviewSummary) {
    const rs = raw.reviewSummary;
    const renderSummaryText = (text: string) =>
      markdownToSafeHtml(normalizePackLessonMarkdown(text), { enableCallouts: false });
    reviewSummary = {
      title: rs.title || "خلاصه مروری",
      estimatedReadingMinutes: rs.estimatedReadingMinutes || 5,
      overviewHtml: renderSummaryText(rs.overview || ""),
      sections: Array.isArray(rs.sections)
        ? rs.sections.map((sec) => ({
            title: sec.title,
            keyPointsHtml: (sec.keyPoints ?? []).map(renderSummaryText),
            mechanismsHtml: (sec.mechanisms ?? []).map(renderSummaryText),
            classificationsHtml: (sec.classifications ?? []).map(renderSummaryText),
            comparisons: (sec.comparisons ?? []).map(normalizeReviewComparison),
            memorizationPointsHtml: (sec.memorizationPoints ?? []).map(renderSummaryText),
            examPointsHtml: (sec.examPoints ?? []).map(renderSummaryText),
          }))
        : [],
      finalTakeawaysHtml: (rs.finalTakeaways ?? []).map(renderSummaryText),
    };
    availableSections.push("review_summary");
  }

  let mindMapHtml: string | null = null;
  if (raw.mindMap && raw.mindMap.aiBase && Object.keys(raw.mindMap.aiBase.nodes || {}).length > 0) {
    mindMapHtml = buildMindMapHtml(
      raw.mindMap,
      new Set(),
      raw.title || "مایندمپ تعاملی AVANA",
      raw.courseTitle ?? undefined,
      (smiles: string) => renderSmilesToSvg(smiles),
    );
    availableSections.push("mind_map");
  }

  return {
    version: 1,
    packId: raw.packId,
    title: raw.title,
    courseTitle: raw.courseTitle || "بسته آموزشی آوانا",
    generatedAt: raw.generatedAt,
    availableSections,
    lesson,
    flashcards,
    quiz,
    reviewSummary,
    mindMapHtml,
  };
}

export function safeSerializeJsonForHtml(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");
}

function formatPersianDate(isoString: string): string {
  try {
    const d = new Date(isoString);
    return new Intl.DateTimeFormat("fa-IR", {
      year: "numeric",
      month: "long",
      day: "numeric",
    }).format(d);
  } catch {
    return isoString;
  }
}

/**
 * Step 2 & 3 of pipeline: HTML Renderer + Optional Encryption Layer.
 * Produces a 100% self-contained, offline-ready HTML5 document.
 */
export function buildAvanaPackHtml(
  raw: AvanaPackRawInput,
  options?: BuildAvanaPackHtmlOptions,
): string {
  const normalized = normalizeAvanaPackData(raw);
  const katexCss = getInlinedKatexCss();
  const serializedPayload = safeSerializeJsonForHtml(normalized);

  const encryptedBlock =
    options?.encryptionLayer?.enabled && options.encryptionLayer.transformPayload
      ? options.encryptionLayer.transformPayload(serializedPayload)
      : null;

  const dataScriptTag = encryptedBlock
    ? `<script type="application/json" id="avana-pack-encrypted-data">${encryptedBlock.encryptedPayload.replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026")}</script>`
    : `<script type="application/json" id="avana-pack-data">${serializedPayload}</script>`;

  const protectedClientScript = encryptedBlock
    ? (encryptedBlock.unlockShellHtml ?? buildProtectedPackClientScript())
    : "";

  const persianDate = formatPersianDate(normalized.generatedAt);
  const sectionCountFa = toPersianDigits(normalized.availableSections.length);

  return `<!DOCTYPE html>
<html lang="fa" dir="rtl">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <title>${escapeHtml(normalized.title)} — AVANA Pack</title>
  <style>
    @font-face {
      font-family: 'Estedad';
      font-style: normal;
      font-weight: 400;
      font-display: swap;
      src: url('data:font/woff2;charset=utf-8;base64,${ESTEDAD_REGULAR_WOFF2_BASE64}') format('woff2');
    }
    @font-face {
      font-family: 'Estedad';
      font-style: normal;
      font-weight: 700 800;
      font-display: swap;
      src: url('data:font/woff2;charset=utf-8;base64,${ESTEDAD_BOLD_WOFF2_BASE64}') format('woff2');
    }
    ${katexCss}

    :root {
      /* Canonical AVANA Light-first Design Tokens */
      --avana-teal: #008080;
      --avana-teal-dark: #006666;
      --avana-teal-light: #e0f2f2;
      --avana-teal-soft: #f0fafa;
      --avana-blue: #A7D0E6;
      --avana-blue-dark: #5ba0c4;
      --avana-warm: #F0E6D2;
      --avana-bg: #F7F9FA;
      --avana-surface: #FFFFFF;
      --avana-border: #E2E7EA;
      --avana-divider: #EEF1F3;
      --avana-text: #1a2226;
      --avana-text-sec: #3d4f55;
      --avana-text-muted: #5B6268;
      --avana-success: #3d8f6e;
      --avana-success-bg: #e4f4ec;
      --avana-success-border: #9ed4bb;
      --avana-warning: #c2853f;
      --avana-warning-bg: #fdf2e4;
      --avana-error: #b84c4c;
      --avana-error-bg: #fde8e8;
      --avana-error-border: #e8a0a0;
      --font-sans: 'Estedad', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Tahoma, sans-serif;
    }

    * { box-sizing: border-box; margin: 0; padding: 0; }

    html, body {
      min-height: 100%;
      background-color: var(--avana-bg);
      color: var(--avana-text);
      font-family: var(--font-sans);
      direction: rtl;
      line-height: 1.75;
      -webkit-font-smoothing: antialiased;
    }

    /* Layout Shell */
    .pack-header {
      position: sticky;
      top: 0;
      z-index: 40;
      background: rgba(255, 255, 255, 0.96);
      backdrop-filter: blur(8px);
      border-bottom: 1px solid var(--avana-border);
      padding: calc(10px + env(safe-area-inset-top, 0px)) calc(20px + env(safe-area-inset-right, 0px)) 10px calc(20px + env(safe-area-inset-left, 0px));
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      flex-wrap: wrap;
    }
    .brand-box {
      display: flex;
      align-items: center;
      gap: 10px;
      cursor: pointer;
      min-width: 0;
      flex: 1 1 auto;
    }
    .brand-box > div:last-child { min-width: 0; }
    .brand-logo-wrap { width: 42px; height: 28px; flex-shrink: 0; }
    .brand-title { font-size: 15px; font-weight: 800; color: var(--avana-text); line-height: 1.3; }
    .brand-sub { font-size: 11px; color: var(--avana-text-muted); }

    .pack-nav {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }
    .nav-btn {
      border: 1px solid var(--avana-border);
      background: var(--avana-surface);
      color: var(--avana-text-sec);
      padding: 7px 14px;
      border-radius: 10px;
      font-family: var(--font-sans);
      font-size: 12.5px;
      font-weight: 700;
      cursor: pointer;
      transition: all 0.15s ease;
    }
    .nav-btn:hover { border-color: var(--avana-teal); color: var(--avana-teal); background: var(--avana-teal-soft); }
    .nav-btn.active { background: var(--avana-teal); border-color: var(--avana-teal); color: #fff; }

    .pack-main {
      max-width: 1320px;
      margin: 0 auto;
      padding: 28px calc(28px + env(safe-area-inset-right, 0px)) calc(64px + env(safe-area-inset-bottom, 0px)) calc(28px + env(safe-area-inset-left, 0px));
    }
    body.mindmap-active {
      height: 100vh;
      height: 100dvh;
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }
    body.mindmap-active .pack-header {
      flex-shrink: 0;
    }
    .pack-main.full-bleed {
      max-width: 100%;
      width: 100%;
      padding: 0;
      flex: 1 1 auto;
      min-height: 0;
      overflow: hidden;
    }

    /* Cards & Surfaces */
    .card {
      background: var(--avana-surface);
      border: 1px solid var(--avana-border);
      border-radius: 16px;
      padding: 22px;
      box-shadow: 0 2px 8px rgba(26, 34, 38, 0.04);
    }

    /* Intro Page */
    .intro-hero {
      background: linear-gradient(135deg, var(--avana-teal-soft) 0%, #FFFFFF 65%, var(--avana-warm) 130%);
      border: 1px solid var(--avana-border);
      border-radius: 20px;
      padding: 28px;
      margin-bottom: 24px;
    }
    .intro-meta {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      margin-top: 14px;
    }
    .meta-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      font-weight: 600;
      padding: 5px 12px;
      border-radius: 999px;
      background: var(--avana-surface);
      border: 1px solid var(--avana-border);
      color: var(--avana-text-sec);
    }
    .progress-bar-wrap {
      margin-top: 18px;
      background: var(--avana-divider);
      border-radius: 999px;
      height: 10px;
      overflow: hidden;
    }
    .progress-bar-fill {
      height: 100%;
      background: linear-gradient(90deg, var(--avana-teal), var(--avana-blue-dark));
      border-radius: 999px;
      transition: width 0.3s ease;
      width: 0%;
    }
    .section-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
      gap: 14px;
      margin-top: 20px;
    }
    .section-card {
      background: var(--avana-surface);
      border: 1px solid var(--avana-border);
      border-radius: 16px;
      padding: 18px;
      cursor: pointer;
      transition: all 0.16s ease;
      text-align: right;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .section-card:hover {
      border-color: var(--avana-teal);
      transform: translateY(-2px);
      box-shadow: 0 8px 20px rgba(0, 128, 128, 0.08);
    }
    .section-card-title { font-size: 15px; font-weight: 800; color: var(--avana-text); }
    .section-card-sub { font-size: 12px; color: var(--avana-text-muted); }

    /* Lesson Layout & Clean Navigation TOC */
    .lesson-layout {
      display: grid;
      grid-template-columns: 1fr;
      gap: 24px;
      align-items: start;
    }
    .lesson-layout.toc-open {
      grid-template-columns: 320px minmax(0, 1fr);
    }
    .lesson-toc {
      display: none;
      position: sticky;
      top: 76px;
      background: var(--avana-surface);
      border: 1px solid var(--avana-border);
      border-radius: 16px;
      padding: 16px 14px;
      box-shadow: 0 2px 8px rgba(26, 34, 38, 0.03);
    }
    .lesson-layout.toc-open .lesson-toc {
      display: block;
    }
    .lesson-toc-header {
      padding: 2px 4px 12px;
      border-bottom: 1px solid var(--avana-divider);
      margin-bottom: 10px;
    }
    .lesson-toc-course-title {
      font-size: 13.5px;
      font-weight: 800;
      color: var(--avana-text);
      line-height: 1.5;
    }
    .lesson-toc-progress {
      font-size: 11.5px;
      color: var(--avana-text-muted);
      margin-top: 3px;
    }
    .lesson-toc-search {
      margin-bottom: 10px;
    }
    .search-input {
      width: 100%;
      padding: 8px 12px;
      border-radius: 10px;
      border: 1px solid var(--avana-border);
      font-family: var(--font-sans);
      font-size: 12.5px;
      background: var(--avana-bg);
      color: var(--avana-text);
      transition: border-color 0.15s ease, background-color 0.15s ease;
    }
    .search-input:focus { outline: none; border-color: var(--avana-teal); background: var(--avana-surface); }
    .lesson-toc-list {
      display: flex;
      flex-direction: column;
      gap: 2px;
      max-height: calc(100vh - 250px);
      overflow-y: auto;
      padding-left: 2px;
    }
    .lesson-toc-item {
      width: 100%;
      display: flex;
      align-items: flex-start;
      gap: 9px;
      padding: 9px 10px;
      border: 0;
      border-right: 3px solid transparent;
      border-radius: 10px;
      background: transparent;
      font-family: var(--font-sans);
      text-align: right;
      cursor: pointer;
      color: var(--avana-text-sec);
      transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
    }
    .lesson-toc-item:hover {
      background: rgba(0, 128, 128, 0.045);
      color: var(--avana-text);
    }
    .lesson-toc-item.active {
      background: var(--avana-teal-soft);
      border-right-color: var(--avana-teal);
      color: var(--avana-teal-dark);
      font-weight: 700;
    }
    .lesson-toc-num {
      font-size: 11.5px;
      font-weight: 700;
      color: var(--avana-text-muted);
      min-width: 20px;
      padding-top: 1px;
      flex-shrink: 0;
    }
    .lesson-toc-item.active .lesson-toc-num { color: var(--avana-teal-dark); }
    .lesson-toc-title {
      flex: 1;
      font-size: 12.5px;
      line-height: 1.55;
      min-width: 0;
      overflow-wrap: break-word;
    }
    .lesson-toc-status {
      width: 16px;
      height: 16px;
      flex-shrink: 0;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      margin-top: 2px;
      color: var(--avana-success);
    }
    .lesson-toc-toggle-btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px 12px;
      border-radius: 10px;
      border: 1px solid var(--avana-border);
      background: var(--avana-surface);
      color: var(--avana-text-sec);
      font-family: var(--font-sans);
      font-size: 12px;
      font-weight: 700;
      cursor: pointer;
      transition: all 0.15s ease;
    }
    .lesson-toc-toggle-btn:hover {
      border-color: var(--avana-teal);
      color: var(--avana-teal-dark);
      background: var(--avana-teal-soft);
    }
    .lesson-toc-toggle-btn.active {
      border-color: var(--avana-teal);
      background: var(--avana-teal-soft);
      color: var(--avana-teal-dark);
    }
    .lesson-article-card {
      background: var(--avana-surface);
      border: 1px solid var(--avana-border);
      border-radius: 16px;
      padding: 30px 40px;
      box-shadow: 0 2px 8px rgba(26, 34, 38, 0.04);
      min-width: 0;
    }
    .lesson-article-header {
      padding-bottom: 16px;
      margin-bottom: 22px;
      border-bottom: 1px solid var(--avana-divider);
    }
    .lesson-article-meta {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 10px;
      margin-bottom: 10px;
      font-size: 12px;
      color: var(--avana-text-muted);
    }
    .lesson-article-meta-info {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
    }
    .lesson-article-badge {
      display: inline-flex;
      align-items: center;
      padding: 2px 10px;
      border-radius: 999px;
      background: var(--avana-teal-soft);
      color: var(--avana-teal-dark);
      font-weight: 700;
      font-size: 11.5px;
    }
    .lesson-article-title {
      font-size: 20px;
      font-weight: 800;
      color: var(--avana-text);
      line-height: 1.45;
    }
    .lesson-footer {
      margin-top: 32px;
      padding-top: 20px;
      border-top: 1px solid var(--avana-divider);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
    }
    .lesson-footer-nav {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }

    /* Rich Content Typography & Markdown */
    .rich-content {
      max-width: 100%;
      overflow-wrap: break-word;
      word-wrap: break-word;
    }
    .rich-content h1, .rich-content .content-h1 { font-size: 19px; font-weight: 800; margin: 22px 0 10px; color: var(--avana-teal-dark); line-height: 1.45; }
    .rich-content h2, .rich-content .content-h2 { font-size: 16.5px; font-weight: 800; margin: 20px 0 10px; color: var(--avana-text); border-bottom: 1px solid var(--avana-divider); padding-bottom: 5px; line-height: 1.5; }
    .rich-content h3, .rich-content .content-h3 { font-size: 15px; font-weight: 700; margin: 14px 0 6px; color: var(--avana-text-sec); line-height: 1.5; }
    .rich-content p, .rich-content .content-p { margin-bottom: 12px; font-size: 14.5px; line-height: 1.9; color: var(--avana-text); }
    .rich-content ul, .rich-content ol { padding-right: 22px; margin-bottom: 14px; }
    .rich-content li { margin-bottom: 6px; font-size: 14.5px; line-height: 1.85; }
    .rich-content code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.88em; background: var(--avana-bg); padding: 1px 5px; border-radius: 5px; direction: ltr; unicode-bidi: isolate; }
    .rich-content pre { direction: ltr; text-align: left; overflow-x: auto; padding: 12px 14px; border-radius: 10px; background: var(--avana-bg); border: 1px solid var(--avana-border); margin: 14px 0; }
    .rich-content pre code { background: transparent; padding: 0; }
    .rich-content .table-container { overflow-x: auto; margin: 16px 0; border: 1px solid var(--avana-border); border-radius: 12px; max-width: 100%; }
    .rich-content table { width: 100%; border-collapse: collapse; font-size: 13px; }
    .rich-content th { background: var(--avana-teal-soft); color: var(--avana-teal-dark); font-weight: 700; padding: 10px 12px; border-bottom: 1px solid var(--avana-border); text-align: right; }
    .rich-content td { padding: 9px 12px; border-bottom: 1px solid var(--avana-divider); }
    .katex-display,
    .rich-content .katex-display { direction: ltr; overflow-x: auto; max-width: 100%; padding: 6px 0; }
    .katex,
    .rich-content .katex { direction: ltr; unicode-bidi: isolate; }
    .quiz-option p { margin: 0; }
    .quiz-answer-inline { display: inline; }
    .quiz-answer-inline p { display: inline; margin: 0; }
    mark.search-hl { background: #fef08a; color: #1a2226; padding: 0 2px; border-radius: 3px; }

    /* Figures & Images */
    .rich-content img,
    .rich-content .content-img {
      max-width: 100%;
      height: auto;
      display: inline-block;
      border-radius: 12px;
    }
    .rich-content .content-figure {
      margin: 14px 0;
      text-align: center;
      max-width: 100%;
    }
    .rich-content .content-figure figcaption {
      font-size: 12px;
      color: var(--avana-text-muted);
      margin-top: 6px;
    }
    .rich-content blockquote,
    .rich-content .content-blockquote {
      margin: 14px 0;
      padding: 10px 16px;
      border-right: 3px solid var(--avana-teal);
      background: var(--avana-teal-soft);
      border-radius: 0 12px 12px 0;
      color: var(--avana-text);
      line-height: 1.95;
    }

    /* Academic Chemical Structure, Reaction & Chart Cards (Mobile & RTL-safe) */
    .rich-content .academic-chem-card,
    .rich-content .academic-chart-card {
      margin: 16px 0;
      border: 1px solid #ccfbf1;
      border-right: 4px solid #0d9488;
      background: #f0fdfa;
      border-radius: 12px;
      padding: 12px 14px;
      max-width: 100%;
      min-width: 0;
    }
    .rich-content .academic-chart-card {
      border-color: #e2e8f0;
      border-right-color: #6366f1;
      background: #f8fafc;
    }
    .rich-content .chem-header,
    .rich-content .chart-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 6px 10px;
      border-bottom: 1px solid rgba(13, 148, 136, 0.2);
      padding-bottom: 8px;
      margin-bottom: 10px;
      font-weight: 700;
      color: #0f766e;
      font-size: 13.5px;
    }
    .rich-content .chem-title-wrap {
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
      flex: 1 1 auto;
    }
    .rich-content .chem-icon { display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; }
    .rich-content .chem-title { min-width: 0; overflow-wrap: break-word; }
    .rich-content .chem-badge,
    .rich-content .chart-badge {
      font-size: 11px;
      font-weight: 600;
      padding: 2px 8px;
      border-radius: 6px;
      background: rgba(13, 148, 136, 0.1);
      color: #0f766e;
      border: 1px solid rgba(13, 148, 136, 0.2);
      white-space: nowrap;
      flex-shrink: 0;
    }
    .rich-content .chem-body { font-size: 13px; min-width: 0; }
    .rich-content .chem-structure-viewport {
      background: #ffffff;
      border: 1px solid #ccfbf1;
      border-radius: 8px;
      padding: 10px;
      display: flex;
      align-items: center;
      justify-content: center;
      margin: 8px 0;
      min-height: 110px;
      overflow-x: auto;
      direction: ltr;
      unicode-bidi: isolate;
    }
    .rich-content .chem-structure-viewport svg { max-width: 100%; max-height: 240px; height: auto; display: block; }
    .rich-content .reaction-scheme-viewport {
      background: #ffffff;
      border: 1px solid #ccfbf1;
      border-radius: 8px;
      padding: 10px;
      display: flex;
      align-items: center;
      justify-content: center;
      margin: 8px 0;
      overflow-x: auto;
      direction: ltr;
      unicode-bidi: isolate;
    }
    .rich-content .reaction-scheme-viewport svg { max-width: 100%; height: auto; display: block; }
    .rich-content .reaction-equation-text {
      font-size: 13.5px;
      font-weight: 600;
      color: #0f766e;
      direction: ltr;
      unicode-bidi: isolate;
      text-align: center;
      padding: 10px 12px;
      background: #ffffff;
      border: 1px solid #ccfbf1;
      border-radius: 8px;
      margin: 6px 0;
      width: 100%;
      overflow-x: auto;
    }
    .rich-content .reaction-participants-row {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
      flex-wrap: wrap;
      direction: ltr;
      unicode-bidi: isolate;
      padding: 8px;
      background: #ffffff;
      border: 1px solid #ccfbf1;
      border-radius: 8px;
      margin: 6px 0;
    }
    .rich-content .reaction-participant-item { display: flex; flex-direction: column; align-items: center; text-align: center; padding: 6px 8px; min-width: 84px; }
    .rich-content .reaction-participant-item svg { max-width: 130px; max-height: 85px; height: auto; }
    .rich-content .reaction-participant-name { font-size: 11.5px; color: #475569; margin-top: 4px; direction: rtl; }
    .rich-content .reaction-symbol { font-size: 18px; font-weight: 700; color: #0d9488; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 0 4px; }
    .rich-content .reaction-reagent-label { font-size: 11px; color: #64748b; margin-bottom: 2px; font-weight: 400; }
    .rich-content .chem-meta-bar {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 8px 14px;
      margin-top: 8px;
      padding-top: 8px;
      border-top: 1px dashed rgba(13, 148, 136, 0.25);
      min-width: 0;
    }
    .rich-content .chem-field { margin: 2px 0; display: flex; align-items: baseline; flex-wrap: wrap; gap: 6px; min-width: 0; max-width: 100%; }
    .rich-content .chem-label { color: #475569; font-weight: 600; font-size: 12px; flex-shrink: 0; }
    .rich-content .chem-formula { font-weight: 700; color: #0f766e; direction: ltr; unicode-bidi: isolate; font-size: 13px; }
    .rich-content .chem-value { font-weight: 600; color: #334155; direction: ltr; unicode-bidi: isolate; font-size: 12.5px; }
    .rich-content .chem-fallback-notice {
      margin: 8px 0;
      padding: 8px 12px;
      background: #ffffff;
      border: 1px solid #fed7aa;
      border-radius: 8px;
      display: flex;
      align-items: baseline;
      flex-wrap: wrap;
      gap: 6px 8px;
      min-width: 0;
    }
    .rich-content .chem-smiles-badge,
    .rich-content .chem-smiles-code {
      background: #ffffff;
      border: 1px solid #ccfbf1;
      padding: 2px 6px;
      border-radius: 5px;
      color: #475569;
      font-size: 11.5px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      direction: ltr;
      unicode-bidi: isolate;
      text-align: left;
      overflow-wrap: anywhere;
      word-break: break-all;
      max-width: 100%;
    }
    .rich-content .chem-smiles-code { color: #0f766e; font-size: 12px; }
    .rich-content .chem-sar-box { margin-top: 8px; border-top: 1px dashed rgba(13, 148, 136, 0.25); padding-top: 8px; }
    .rich-content .chem-sar-title { font-weight: 700; color: #0f766e; font-size: 12.5px; margin-bottom: 4px; }

    .quiz-confirm-box {
      margin-top: 16px;
      padding: 14px 16px;
      border-radius: 12px;
      border: 1px solid #e8c18a;
      background: var(--avana-warning-bg);
      color: var(--avana-text);
      font-size: 13px;
      line-height: 1.8;
    }
    .quiz-confirm-title { font-weight: 800; color: var(--avana-warning); margin-bottom: 4px; }
    .quiz-confirm-actions { display: flex; flex-wrap: wrap; gap: 8px; justify-content: flex-end; margin-top: 12px; }

    /* AVANA Ultra Minimal Educational Callout System (Concept C — Parity with LessonCallout.tsx) */
    .rich-content .lesson-callout.callout-ultra {
      width: 100%;
      max-width: 100%;
      min-width: 0;
      margin: 14px 0;
      padding: 4px 16px 4px 4px;
      border-right: 2.5px solid var(--ultra-accent, #94a3b8);
      border-top: 0;
      border-bottom: 0;
      border-left: 0;
      border-radius: 0;
      background-color: transparent;
      box-shadow: none;
      overflow-wrap: break-word;
    }
    .lesson-callout[data-callout-type="warning"],
    .lesson-callout[data-callout-type="tip"],
    .lesson-callout[data-callout-type="educational-tip"] { --ultra-accent: #d97706; }
    .lesson-callout[data-callout-type="common-mistake"] { --ultra-accent: #e11d48; }
    .lesson-callout[data-callout-type="contraindication"] { --ultra-accent: #dc2626; }
    .lesson-callout[data-callout-type="clinical-point"] { --ultra-accent: #059669; }
    .lesson-callout[data-callout-type="drug-application"],
    .lesson-callout[data-callout-type="understanding"] { --ultra-accent: #0284c7; }
    .lesson-callout[data-callout-type="key-point"] { --ultra-accent: #0d9488; }
    .lesson-callout[data-callout-type="important"] { --ultra-accent: #7c3aed; }
    .lesson-callout[data-callout-type="supplementary"] { --ultra-accent: #6366f1; }

    .callout-ultra-header {
      display: flex;
      align-items: center;
      gap: 7px;
      margin-bottom: 6px;
      user-select: none;
    }
    .callout-ultra-icon-wrap {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .callout-ultra-icon {
      width: 15px;
      height: 15px;
      color: var(--ultra-accent, #64748b);
      flex-shrink: 0;
    }
    .callout-ultra-title {
      font-weight: 700;
      font-size: 14px;
      color: var(--avana-text);
      letter-spacing: -0.01em;
    }
    .callout-ultra-pip {
      width: 6px;
      height: 6px;
      border-radius: 9999px;
      display: inline-block;
      flex-shrink: 0;
      background-color: var(--ultra-accent, #94a3b8);
    }
    .callout-ultra-content {
      font-size: 14.5px;
      color: var(--avana-text-sec);
      line-height: 1.95;
      overflow-wrap: break-word;
      word-break: break-word;
      min-width: 0;
    }
    .callout-ultra-content > p,
    .callout-ultra-content > .content-p {
      margin-bottom: 6px;
      color: var(--avana-text-sec);
      line-height: 1.95;
    }
    .callout-ultra-content > *:first-child { margin-top: 0; }
    .callout-ultra-content > *:last-child,
    .callout-ultra-content p:last-child { margin-bottom: 0; }
    .callout-ultra-content ul,
    .callout-ultra-content ol { padding-right: 18px; margin: 6px 0; }
    .callout-ultra-content li { line-height: 1.95; margin-bottom: 4px; }
    .callout-mistake-pair { display: flex; flex-direction: column; gap: 6px; margin: 2px 0; }
    .callout-mistake-row { display: flex; align-items: baseline; gap: 6px; line-height: 1.95; flex-wrap: wrap; }
    .callout-mistake-label { font-size: 12px; font-weight: 700; flex-shrink: 0; user-select: none; }
    .callout-mistake-label.is-wrong { color: #e11d48; }
    .callout-mistake-label.is-right { color: #059669; }
    .callout-mistake-body { flex: 1; min-width: 0; }

    /* Flashcards */
    .fc-stage { max-width: 720px; margin: 0 auto; }
    .fc-stats-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 8px;
      margin-bottom: 12px;
    }
    .fc-stats-pills {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px;
    }
    .fc-stat-pill {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      font-size: 11.5px;
      font-weight: 700;
      padding: 4px 10px;
      border-radius: 999px;
      border: 1px solid var(--avana-border);
      background: var(--avana-surface);
      color: var(--avana-text-sec);
    }
    .fc-stat-pill.is-not-mastered { background: var(--avana-error-bg); border-color: var(--avana-error-border); color: var(--avana-error); }
    .fc-stat-pill.is-partial { background: var(--avana-warning-bg); border-color: #ebd0a7; color: var(--avana-warning); }
    .fc-stat-pill.is-mastered { background: var(--avana-success-bg); border-color: var(--avana-success-border); color: var(--avana-success); }
    .fc-mastery-bar {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 10px;
      margin-top: 16px;
    }
    .fc-mastery-btn {
      padding: 10px 12px;
      border-radius: 12px;
      border: 1.5px solid var(--avana-border);
      background: var(--avana-surface);
      font-family: var(--font-sans);
      font-size: 13px;
      font-weight: 700;
      cursor: pointer;
      color: var(--avana-text-sec);
      transition: all 0.15s ease;
      text-align: center;
    }
    .fc-mastery-btn.is-not-mastered:hover,
    .fc-mastery-btn.is-not-mastered.active {
      background: var(--avana-error-bg);
      border-color: var(--avana-error);
      color: var(--avana-error);
    }
    .fc-mastery-btn.is-partial:hover,
    .fc-mastery-btn.is-partial.active {
      background: var(--avana-warning-bg);
      border-color: var(--avana-warning);
      color: #a16522;
    }
    .fc-mastery-btn.is-mastered:hover,
    .fc-mastery-btn.is-mastered.active {
      background: var(--avana-success-bg);
      border-color: var(--avana-success);
      color: var(--avana-success);
    }
    .fc-perspective { perspective: 1200px; cursor: pointer; min-height: 290px; }
    .fc-inner {
      position: relative;
      width: 100%;
      min-height: 290px;
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      transition: transform 0.55s cubic-bezier(0.22, 1, 0.36, 1);
      transform-style: preserve-3d;
    }
    .fc-inner.flipped { transform: rotateY(180deg); }
    .fc-face {
      grid-area: 1 / 1;
      min-height: 290px;
      min-width: 0;
      backface-visibility: hidden;
      -webkit-backface-visibility: hidden;
      background: var(--avana-surface);
      border: 1px solid var(--avana-border);
      border-radius: 20px;
      padding: 26px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      text-align: center;
      box-shadow: 0 8px 24px rgba(26, 34, 38, 0.06);
      overflow-wrap: break-word;
    }
    .fc-face.back {
      transform: rotateY(180deg);
      background: linear-gradient(180deg, var(--avana-teal-soft) 0%, #FFFFFF 100%);
      border-color: var(--avana-teal);
    }
    .fc-inner:not(.flipped) .fc-face.back { pointer-events: none; }
    .fc-inner.flipped .fc-face.front { pointer-events: none; }
    .fc-controls {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-top: 16px;
      flex-wrap: wrap;
    }

    /* Buttons */
    .btn {
      border: 1px solid var(--avana-border);
      background: var(--avana-surface);
      color: var(--avana-text);
      padding: 9px 16px;
      border-radius: 10px;
      font-family: var(--font-sans);
      font-size: 13px;
      font-weight: 700;
      cursor: pointer;
      transition: all 0.15s ease;
    }
    .btn:hover:not(:disabled) { border-color: var(--avana-teal); color: var(--avana-teal-dark); }
    .btn:disabled { opacity: 0.5; cursor: not-allowed; }
    .btn-primary { background: var(--avana-teal); border-color: var(--avana-teal); color: #fff; }
    .btn-primary:hover:not(:disabled) { background: var(--avana-teal-dark); color: #fff; }
    .btn-success { background: var(--avana-success-bg); border-color: var(--avana-success-border); color: var(--avana-success); }
    .btn-ghost { background: transparent; border-color: transparent; color: var(--avana-text-sec); }
    .btn-ghost:hover:not(:disabled) { background: var(--avana-bg); color: var(--avana-text); }

    /* Quiz Setup, Active & Results */
    .quiz-shell { max-width: 720px; margin: 0 auto; }
    .quiz-setup-card { padding: 28px 30px; }
    .quiz-setting-group { margin-top: 22px; }
    .quiz-setting-label { font-size: 13.5px; font-weight: 800; color: var(--avana-text); margin-bottom: 10px; display: block; }
    .quiz-count-row { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
    .quiz-chip {
      padding: 8px 14px;
      border-radius: 10px;
      border: 1px solid var(--avana-border);
      background: var(--avana-surface);
      color: var(--avana-text-sec);
      font-family: var(--font-sans);
      font-size: 13px;
      font-weight: 700;
      cursor: pointer;
      transition: all 0.15s ease;
    }
    .quiz-chip:hover:not(:disabled) { border-color: var(--avana-teal); color: var(--avana-teal-dark); }
    .quiz-chip.active { background: var(--avana-teal-soft); border-color: var(--avana-teal); color: var(--avana-teal-dark); }
    .quiz-chip:disabled { opacity: 0.4; cursor: not-allowed; }
    .quiz-count-input {
      width: 92px;
      padding: 8px 10px;
      border-radius: 10px;
      border: 1px solid var(--avana-border);
      font-family: var(--font-sans);
      font-size: 13px;
      font-weight: 700;
      text-align: center;
      color: var(--avana-text);
      background: var(--avana-bg);
    }
    .quiz-count-input:focus { outline: none; border-color: var(--avana-teal); background: var(--avana-surface); }
    .quiz-mode-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
    .quiz-mode-card {
      text-align: right;
      padding: 16px;
      border-radius: 14px;
      border: 1.5px solid var(--avana-border);
      background: var(--avana-surface);
      cursor: pointer;
      font-family: var(--font-sans);
      transition: all 0.15s ease;
    }
    .quiz-mode-card:hover { border-color: var(--avana-teal); }
    .quiz-mode-card.active { border-color: var(--avana-teal); background: var(--avana-teal-soft); }
    .quiz-mode-title { font-size: 13.5px; font-weight: 800; color: var(--avana-text); margin-bottom: 4px; }
    .quiz-mode-desc { font-size: 12px; color: var(--avana-text-muted); line-height: 1.65; }

    .quiz-active-top {
      background: var(--avana-surface);
      border: 1px solid var(--avana-border);
      border-radius: 14px;
      padding: 14px 18px;
      margin-bottom: 16px;
    }
    .quiz-progress-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
      font-size: 13px;
      font-weight: 700;
      color: var(--avana-text);
      margin-bottom: 10px;
    }
    .quiz-nav-dots {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-top: 12px;
    }
    .quiz-dot {
      min-width: 30px;
      height: 30px;
      padding: 0 6px;
      border-radius: 8px;
      border: 1px solid var(--avana-border);
      background: var(--avana-surface);
      color: var(--avana-text-muted);
      font-family: var(--font-sans);
      font-size: 11.5px;
      font-weight: 700;
      cursor: pointer;
    }
    .quiz-dot.current { border-color: var(--avana-teal); box-shadow: 0 0 0 2px rgba(0, 128, 128, 0.18); color: var(--avana-teal-dark); }
    .quiz-dot.answered { background: var(--avana-teal-light); border-color: var(--avana-teal); color: var(--avana-teal-dark); }
    .quiz-dot.is-correct { background: var(--avana-success-bg); border-color: var(--avana-success-border); color: var(--avana-success); }
    .quiz-dot,
    .quiz-option,
    .quiz-active-top { scroll-margin-top: 84px; }
    .quiz-dot.is-wrong { background: var(--avana-error-bg); border-color: var(--avana-error-border); color: var(--avana-error); }

    .quiz-option {
      width: 100%;
      text-align: right;
      padding: 12px 16px;
      border-radius: 12px;
      border: 1px solid var(--avana-border);
      background: var(--avana-surface);
      font-family: var(--font-sans);
      font-size: 14px;
      cursor: pointer;
      transition: all 0.15s ease;
      margin-bottom: 8px;
      line-height: 1.7;
    }
    .quiz-option:hover:not(:disabled) { border-color: var(--avana-teal); background: var(--avana-teal-soft); }
    .quiz-option.selected { border-color: var(--avana-teal); background: var(--avana-teal-light); font-weight: 700; }
    .quiz-option.correct { border-color: var(--avana-success); background: var(--avana-success-bg); color: var(--avana-success); font-weight: 700; }
    .quiz-option.wrong { border-color: var(--avana-error); background: var(--avana-error-bg); color: var(--avana-error); font-weight: 700; }
    .quiz-feedback-box {
      margin-top: 14px;
      padding: 14px 16px;
      border-radius: 12px;
      border: 1px solid var(--avana-border);
      background: var(--avana-bg);
      font-size: 13.5px;
      line-height: 1.8;
    }
    .quiz-feedback-box.is-correct { background: var(--avana-success-bg); border-color: var(--avana-success-border); }
    .quiz-feedback-box.is-wrong { background: var(--avana-error-bg); border-color: var(--avana-error-border); }
    .quiz-action-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-top: 18px;
      padding-top: 16px;
      border-top: 1px solid var(--avana-divider);
      flex-wrap: wrap;
    }

    /* Review Summary — Generous Padding & Reading Rhythm */
    .summary-shell {
      max-width: 1120px;
      margin: 0 auto;
    }
    .summary-hero-card {
      background: linear-gradient(135deg, var(--avana-teal-soft) 0%, #FFFFFF 85%);
      border: 1px solid var(--avana-teal);
      border-radius: 18px;
      padding: 30px 38px;
      margin-bottom: 22px;
    }
    .summary-section {
      background: var(--avana-surface);
      border: 1px solid var(--avana-border);
      border-radius: 18px;
      padding: 30px 38px;
      margin-bottom: 22px;
      box-shadow: 0 2px 8px rgba(26, 34, 38, 0.03);
    }
    .summary-section-title {
      font-size: 18px;
      font-weight: 800;
      color: var(--avana-teal-dark);
      padding-bottom: 12px;
      margin-bottom: 18px;
      border-bottom: 1px solid var(--avana-divider);
      line-height: 1.5;
    }
    .summary-block {
      margin-bottom: 20px;
    }
    .summary-block:last-child { margin-bottom: 0; }
    .summary-block-title {
      font-size: 13.5px;
      font-weight: 800;
      color: var(--avana-teal-dark);
      margin: 0 0 10px;
      display: flex;
      align-items: center;
      gap: 7px;
    }
    .summary-block.is-exam {
      background: #fffbeb;
      border: 1px solid #fde68a;
      border-right: 3px solid #d97706;
      border-radius: 12px;
      padding: 16px 20px;
    }
    .summary-block.is-exam .summary-block-title { color: #b45309; }
    .summary-block.is-memory {
      background: #f5f3ff;
      border: 1px solid #ddd6fe;
      border-right: 3px solid #7c3aed;
      border-radius: 12px;
      padding: 16px 20px;
    }
    .summary-block.is-memory .summary-block-title { color: #6d28d9; }
    .summary-list {
      padding-right: 20px;
      margin: 0;
    }
    .summary-list li {
      margin-bottom: 10px;
      font-size: 14.5px;
      line-height: 1.95;
      color: var(--avana-text);
    }
    .summary-list li:last-child { margin-bottom: 0; }
    .comparison-card {
      background: var(--avana-bg);
      border: 1px solid var(--avana-border);
      border-radius: 12px;
      padding: 16px 20px;
      margin-bottom: 12px;
      line-height: 1.9;
      font-size: 14px;
    }
    .comparison-card:last-child { margin-bottom: 0; }

    /* MindMap Frame */
    .mindmap-frame {
      width: 100%;
      height: 100%;
      border: 0;
      display: block;
    }

    /* Responsive Mobile & Tablet Rules */
    @media (max-width: 1023px) {
      .nav-btn {
        min-height: 40px;
        display: inline-flex;
        align-items: center;
      }
      .quiz-nav-dots { gap: 8px; }
      .quiz-dot { min-width: 40px; height: 40px; font-size: 12px; }
      .btn { min-height: 40px; }
      .lesson-toc-toggle-btn { min-height: 40px; }
    }
    @media (max-width: 860px) {
      .lesson-layout,
      .lesson-layout.toc-open {
        grid-template-columns: 1fr;
        gap: 12px;
      }
      .lesson-toc {
        position: static;
        padding: 12px;
      }
      .lesson-toc-list {
        max-height: 260px;
      }
      .lesson-article-card {
        padding: 20px 18px;
      }
      .search-input,
      .quiz-count-input,
      #quizFillInput {
        font-size: 16px;
      }
      .quiz-dot,
      .quiz-option,
      .quiz-active-top {
        scroll-margin-top: 116px;
      }
    }
    @media (max-width: 640px) {
      .pack-header {
        padding: calc(6px + env(safe-area-inset-top, 0px)) calc(12px + env(safe-area-inset-right, 0px)) 6px calc(12px + env(safe-area-inset-left, 0px));
        gap: 6px;
      }
      .brand-box { gap: 8px; }
      .brand-logo-wrap { width: 32px; height: 22px; }
      .brand-title {
        font-size: 13px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .brand-sub {
        font-size: 10.5px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .pack-nav {
        width: 100%;
        flex-wrap: nowrap;
        overflow-x: auto;
        -webkit-overflow-scrolling: touch;
        scrollbar-width: none;
        gap: 5px;
      }
      .pack-nav::-webkit-scrollbar { display: none; }
      .nav-btn {
        white-space: nowrap;
        flex-shrink: 0;
        padding: 6px 11px;
        font-size: 12px;
      }
      .pack-main { padding: 16px calc(12px + env(safe-area-inset-right, 0px)) calc(48px + env(safe-area-inset-bottom, 0px)) calc(12px + env(safe-area-inset-left, 0px)); }
      .card { padding: 18px 16px; }
      .lesson-article-card { padding: 18px 16px; }
      .rich-content .lesson-callout.callout-ultra { padding: 4px 14px 4px 2px; }
      .callout-ultra-content { font-size: 14px; }
      .fc-mastery-bar { grid-template-columns: 1fr; gap: 8px; }
      .quiz-setup-card { padding: 20px 16px; }
      .quiz-mode-grid { grid-template-columns: 1fr; }
      .summary-hero-card,
      .summary-section { padding: 20px 18px; border-radius: 14px; }
      .summary-block.is-exam,
      .summary-block.is-memory { padding: 14px 14px; }
      .comparison-card { padding: 14px 14px; }
    }
  </style>
</head>
<body>
  <header class="pack-header">
    <div class="brand-box" id="brandHomeBtn" role="button" tabindex="0">
      <div class="brand-logo-wrap">${AVANA_LOGO_SVG}</div>
      <div>
        <div class="brand-title">${escapeHtml(normalized.title)}</div>
        <div class="brand-sub"><bdi>${escapeHtml(normalized.courseTitle)}</bdi> • <bdi>تولید: ${escapeHtml(persianDate)}</bdi> • <bdi>${escapeHtml(sectionCountFa)} بخش</bdi></div>
      </div>
    </div>
    <nav class="pack-nav" id="packNav"></nav>
  </header>

  <main class="pack-main" id="packMain"></main>

  ${dataScriptTag}
  <script>
    (function () {
      function bootAvanaPack(PACK) {
      const STORAGE_KEY = "avana_pack_progress_" + PACK.packId;

      function toFa(val) {
        const digits = ["۰","۱","۲","۳","۴","۵","۶","۷","۸","۹"];
        return String(val).replace(/\\d/g, (d) => digits[Number(d)]);
      }

      function escapeHtmlClient(str) {
        return String(str || "")
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;")
          .replace(/'/g, "&#039;");
      }

      function loadProgress() {
        let parsed = null;
        try {
          const raw = localStorage.getItem(STORAGE_KEY);
          if (raw) parsed = JSON.parse(raw);
        } catch (e) {}
        const base = parsed && typeof parsed === "object" ? parsed : {};
        const completedSessions = Array.isArray(base.completedSessions) ? base.completedSessions : [];
        const reviewedCards = Array.isArray(base.reviewedCards) ? base.reviewedCards : [];
        const masteredCards = Array.isArray(base.masteredCards) ? base.masteredCards : [];
        const cardMastery = base.cardMastery && typeof base.cardMastery === "object" ? Object.assign({}, base.cardMastery) : {};
        // Migrate legacy masteredCards without misclassifying unmarked cards
        masteredCards.forEach((id) => {
          if (!cardMastery[id]) cardMastery[id] = "mastered";
        });
        return {
          completedSessions,
          reviewedCards,
          masteredCards,
          cardMastery,
          quizResults: base.quizResults || null,
          lastSection: base.lastSection || "intro",
          lastSessionIndex: typeof base.lastSessionIndex === "number" ? base.lastSessionIndex : 0
        };
      }

      let progress = loadProgress();
      function saveProgress() {
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
        } catch (e) {}
      }

      const SECTION_META = {
        intro: { label: "معرفی بسته", desc: "نمای کلی و پیشرفت مطالعه" },
        lesson: { label: "درسنامه", desc: "متن آموزشی کامل و فرمول‌ها" },
        flashcards: { label: "فلش‌کارت‌ها", desc: "مرور و تثبیت مفاهیم" },
        quiz: { label: "آزمون تعاملی", desc: "ارزیابی و تصحیح خودکار" },
        review_summary: { label: "خلاصه مروری", desc: "مرور سریع نکات کلیدی و امتحانی" },
        mind_map: { label: "نقشه ذهنی", desc: "درخت مفهومی تعاملی" }
      };

      let activeSection = progress.lastSection && (progress.lastSection === "intro" || PACK.availableSections.includes(progress.lastSection))
        ? progress.lastSection
        : "intro";
      let activeSessionIndex = progress.lastSessionIndex || 0;
      let lessonSearchQuery = "";
      let lessonTocOpen = false;
      let lessonTocScrollTop = 0;
      let cardIndex = 0;
      let cardFlipped = false;

      const quizBankTotal = PACK.quiz && Array.isArray(PACK.quiz.questions) ? PACK.quiz.questions.length : 0;
      let quizState = {
        phase: "setup", // "setup" | "active" | "results"
        selectedCount: Math.min(10, quizBankTotal || 1),
        feedbackMode: "immediate", // "immediate" | "end"
        activeQuestions: [],
        currentIndex: 0,
        answers: {},
        revealed: {},
        filter: "all", // "all" | "wrong" | "unanswered"
        confirmFinish: false
      };

      function utf8ToBytes(str) {
        const out = [];
        for (let i = 0; i < str.length; i++) {
          let code = str.charCodeAt(i);
          if (code < 0x80) {
            out.push(code);
          } else if (code < 0x800) {
            out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
          } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
            const next = str.charCodeAt(i + 1);
            if (next >= 0xdc00 && next <= 0xdfff) {
              code = 0x10000 + (((code & 0x3ff) << 10) | (next & 0x3ff));
              i++;
              out.push(
                0xf0 | (code >> 18),
                0x80 | ((code >> 12) & 0x3f),
                0x80 | ((code >> 6) & 0x3f),
                0x80 | (code & 0x3f)
              );
            } else {
              out.push(0xef, 0xbf, 0xbd);
            }
          } else if (code >= 0xd800 && code <= 0xdfff) {
            out.push(0xef, 0xbf, 0xbd);
          } else {
            out.push(
              0xe0 | (code >> 12),
              0x80 | ((code >> 6) & 0x3f),
              0x80 | (code & 0x3f)
            );
          }
        }
        return out;
      }

      function sha256Hex(str) {
        const K = [
          0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
          0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
          0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
          0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
          0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
          0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
          0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
          0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
        ];
        const H = [
          0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,
          0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19
        ];
        const msg = utf8ToBytes(str);
        const bitLen = msg.length * 8;
        msg.push(0x80);
        while ((msg.length % 64) !== 56) msg.push(0);
        const hi = Math.floor(bitLen / 0x100000000);
        const lo = bitLen >>> 0;
        msg.push(
          (hi >>> 24) & 0xff, (hi >>> 16) & 0xff, (hi >>> 8) & 0xff, hi & 0xff,
          (lo >>> 24) & 0xff, (lo >>> 16) & 0xff, (lo >>> 8) & 0xff, lo & 0xff
        );
        const W = new Array(64);
        function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }
        for (let i = 0; i < msg.length; i += 64) {
          for (let t = 0; t < 16; t++) {
            const j = i + t * 4;
            W[t] = ((msg[j] << 24) | (msg[j + 1] << 16) | (msg[j + 2] << 8) | msg[j + 3]) >>> 0;
          }
          for (let t = 16; t < 64; t++) {
            const s0 = (rotr(W[t - 15], 7) ^ rotr(W[t - 15], 18) ^ (W[t - 15] >>> 3)) >>> 0;
            const s1 = (rotr(W[t - 2], 17) ^ rotr(W[t - 2], 19) ^ (W[t - 2] >>> 10)) >>> 0;
            W[t] = (W[t - 16] + s0 + W[t - 7] + s1) >>> 0;
          }
          let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
          for (let t = 0; t < 64; t++) {
            const S1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
            const ch = ((e & f) ^ ((~e) & g)) >>> 0;
            const temp1 = (h + S1 + ch + K[t] + W[t]) >>> 0;
            const S0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
            const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
            const temp2 = (S0 + maj) >>> 0;
            h = g; g = f; f = e; e = (d + temp1) >>> 0;
            d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
          }
          H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0;
          H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
          H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0;
          H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
        }
        return H.map((v) => v.toString(16).padStart(8, "0")).join("");
      }

      function getCurrentQuizBankSignature() {
        if (!PACK.quiz || !Array.isArray(PACK.quiz.questions) || PACK.quiz.questions.length === 0) {
          return null;
        }
        const canonicalQuestions = PACK.quiz.questions.map((q) => {
          const choices = Array.isArray(q.choicesHtml)
            ? q.choicesHtml.map((ch) => [String(ch && ch.text != null ? ch.text : ""), String(ch && ch.html != null ? ch.html : "")])
            : [];
          return JSON.stringify([
            String(q && q.id != null ? q.id : ""),
            String(q && q.questionType != null ? q.questionType : ""),
            String(q && q.questionHtml != null ? q.questionHtml : ""),
            choices,
            String(q && q.correctAnswerText != null ? q.correctAnswerText : "")
          ]);
        });
        canonicalQuestions.sort();
        return "v2:" + sha256Hex(canonicalQuestions.join("\\n"));
      }

      function getValidQuizResults() {
        const currentSig = getCurrentQuizBankSignature();
        if (!currentSig) return null;
        const qr = progress.quizResults;
        if (!qr || typeof qr !== "object") return null;
        if (typeof qr.quizBankSignature !== "string") return null;
        return qr.quizBankSignature === currentSig ? qr : null;
      }

      function computeProgressPercent() {
        let total = 0;
        let done = 0;
        if (PACK.lesson && Array.isArray(PACK.lesson.sessions)) {
          const validSessionIds = new Set(PACK.lesson.sessions.map((s) => s.id));
          total += validSessionIds.size;
          done += new Set(
            progress.completedSessions.filter((id) => validSessionIds.has(id))
          ).size;
        }
        if (PACK.flashcards && Array.isArray(PACK.flashcards)) {
          const validCardIds = new Set(PACK.flashcards.map((c) => c.id));
          total += validCardIds.size;
          done += new Set(
            progress.masteredCards.filter((id) => validCardIds.has(id))
          ).size;
        }
        if (PACK.quiz) {
          total += 1;
          if (getValidQuizResults()) done += 1;
        }
        if (total === 0) return 0;
        return Math.min(100, Math.round((done / total) * 100));
      }

      function renderNav() {
        const nav = document.getElementById("packNav");
        const items = ["intro"].concat(PACK.availableSections);
        nav.innerHTML = items.map((key) => {
          const meta = SECTION_META[key] || { label: key };
          return '<button type="button" class="nav-btn ' + (activeSection === key ? "active" : "") + '" data-nav="' + key + '">' + meta.label + '</button>';
        }).join("");

        nav.querySelectorAll("[data-nav]").forEach((btn) => {
          btn.addEventListener("click", () => {
            navigate(btn.getAttribute("data-nav"));
          });
        });
      }

      function navigate(section) {
        activeSection = section;
        progress.lastSection = section;
        saveProgress();
        renderNav();
        renderMain();
        if (typeof window.scrollTo === "function") window.scrollTo(0, 0);
      }

      function renderIntro(main) {
        const pct = computeProgressPercent();
        const cardsHtml = PACK.availableSections.map((key) => {
          const meta = SECTION_META[key];
          let countText = "";
          if (key === "lesson" && PACK.lesson) countText = toFa(PACK.lesson.sessions.length) + " جلسه درسنامه";
          if (key === "flashcards" && PACK.flashcards) countText = toFa(PACK.flashcards.length) + " فلش‌کارت";
          if (key === "quiz" && PACK.quiz) countText = toFa(PACK.quiz.questions.length) + " سوال آزمون";
          if (key === "review_summary" && PACK.reviewSummary) countText = toFa(PACK.reviewSummary.sections.length) + " بخش خلاصه";
          if (key === "mind_map") countText = "نمای درختی تعاملی";

          return '<button type="button" class="section-card" data-open="' + key + '">' +
            '<div class="section-card-title">' + meta.label + '</div>' +
            '<div class="section-card-sub">' + meta.desc + '</div>' +
            '<div class="meta-pill" style="margin-top:auto;width:fit-content;">' + countText + '</div>' +
          '</button>';
        }).join("");

        main.innerHTML =
          '<section class="intro-hero">' +
            '<h1 style="font-size:22px;font-weight:800;color:var(--avana-teal-dark);">' + escapeHtmlClient(PACK.title) + '</h1>' +
            '<p style="color:var(--avana-text-sec);margin-top:6px;font-size:14px;">بسته آموزشی یکپارچه و آفلاین آوانا — تمام بخش‌های زیر بدون نیاز به اینترنت در دسترس هستند.</p>' +
            '<div class="intro-meta">' +
              '<span class="meta-pill">تعداد بخش‌ها: ' + toFa(PACK.availableSections.length) + '</span>' +
              '<span class="meta-pill">پیشرفت مطالعه: ' + toFa(pct) + '٪</span>' +
              (getValidQuizResults() ? '<span class="meta-pill">بهترین نمره آزمون: ' + toFa(getValidQuizResults().percent) + '٪</span>' : '') +
            '</div>' +
            '<div class="progress-bar-wrap"><div class="progress-bar-fill" style="width:' + pct + '%"></div></div>' +
          '</section>' +
          '<div class="section-grid">' + cardsHtml + '</div>';

        main.querySelectorAll("[data-open]").forEach((el) => {
          el.addEventListener("click", () => navigate(el.getAttribute("data-open")));
        });
      }

      function highlightHtmlText(html, query) {
        if (!query || query.trim().length < 2) return html;
        const q = query.trim().replace(/[.*+?^\${}()|[\\]\\\\]/g, "\\\\$&");
        const re = new RegExp("(" + q + ")", "gi");
        return html.replace(/(>[^<]+<)/g, (seg) => seg.replace(re, '<mark class="search-hl">$1</mark>'));
      }

      function renderLesson(main) {
        if (!PACK.lesson) return;
        const sessions = PACK.lesson.sessions;
        if (activeSessionIndex >= sessions.length || activeSessionIndex < 0) activeSessionIndex = 0;
        const current = sessions[activeSessionIndex];
        const isDone = progress.completedSessions.includes(current.id);
        const doneCount = sessions.filter((s) => progress.completedSessions.includes(s.id)).length;
        const q = lessonSearchQuery.trim().toLowerCase();

        const visibleSessions = q.length >= 2
          ? sessions
              .map((s, idx) => ({ session: s, idx }))
              .filter(({ session }) =>
                session.plainText.toLowerCase().includes(q) ||
                session.title.toLowerCase().includes(q)
              )
          : sessions.map((s, idx) => ({ session: s, idx }));

        const checkSvg = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>';

        function getVisibleSessionsForQuery() {
          const query = lessonSearchQuery.trim().toLowerCase();
          return query.length >= 2
            ? sessions
                .map((s, idx) => ({ session: s, idx }))
                .filter(({ session }) =>
                  session.plainText.toLowerCase().includes(query) ||
                  session.title.toLowerCase().includes(query)
                )
            : sessions.map((s, idx) => ({ session: s, idx }));
        }

        function buildTocItemsHtml(items) {
          return items.length > 0
            ? items.map(({ session, idx }) => {
                const done = progress.completedSessions.includes(session.id);
                const isActive = idx === activeSessionIndex;
                const numLabel = toFa(String(idx + 1).padStart(2, "0"));
                return '<button type="button" class="lesson-toc-item' + (isActive ? " active" : "") + (done ? " done" : "") + '" data-sidx="' + idx + '" aria-current="' + (isActive ? "page" : "false") + '">' +
                  '<span class="lesson-toc-num">' + numLabel + '</span>' +
                  '<span class="lesson-toc-title">' + escapeHtmlClient(session.title) + '</span>' +
                  '<span class="lesson-toc-status">' + (done ? checkSvg : "") + '</span>' +
                '</button>';
              }).join("")
            : '<div style="padding:12px 8px;font-size:12px;color:var(--avana-text-muted);text-align:center;">جلسه‌ای یافت نشد.</div>';
        }

        const tocItemsHtml = buildTocItemsHtml(visibleSessions);

        const hasPrev = activeSessionIndex > 0;
        const hasNext = activeSessionIndex < sessions.length - 1;
        const tocIconSvg = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="8" y1="6" x2="21" y2="6"></line><line x1="8" y1="12" x2="21" y2="12"></line><line x1="8" y1="18" x2="21" y2="18"></line><line x1="3" y1="6" x2="3.01" y2="6"></line><line x1="3" y1="12" x2="3.01" y2="12"></line><line x1="3" y1="18" x2="3.01" y2="18"></line></svg>';

        main.innerHTML =
          '<div class="lesson-layout' + (lessonTocOpen ? " toc-open" : "") + '">' +
            '<aside class="lesson-toc" id="lessonTocAside" aria-label="فهرست جلسات درسنامه">' +
              '<div class="lesson-toc-header">' +
                '<div class="lesson-toc-course-title">' + escapeHtmlClient(PACK.lesson.title || "درسنامه") + '</div>' +
                '<div class="lesson-toc-progress">' + toFa(doneCount) + ' از ' + toFa(sessions.length) + ' جلسه مطالعه‌شده</div>' +
              '</div>' +
              '<div class="lesson-toc-search">' +
                '<input type="search" id="lessonSearchInput" class="search-input" placeholder="جستجو در جلسات و متن..." value="' + escapeHtmlClient(lessonSearchQuery) + '">' +
              '</div>' +
              '<div id="lessonSearchCount" style="font-size:11.5px;color:var(--avana-text-muted);margin:0 4px 8px;' + (q.length >= 2 ? "" : "display:none;") + '">نتیجه: ' + toFa(visibleSessions.length) + ' جلسه</div>' +
              '<nav class="lesson-toc-list" id="lessonTocList">' + tocItemsHtml + '</nav>' +
            '</aside>' +
            '<section class="lesson-article-card">' +
              '<header class="lesson-article-header">' +
                '<div class="lesson-article-meta">' +
                  '<div class="lesson-article-meta-info">' +
                    '<span class="lesson-article-badge">جلسه ' + toFa(activeSessionIndex + 1) + ' از ' + toFa(sessions.length) + '</span>' +
                    (current.estimatedMinutes ? '<span>• زمان مطالعه: ' + toFa(current.estimatedMinutes) + ' دقیقه</span>' : '') +
                    (isDone ? '<span style="color:var(--avana-success);font-weight:700;">• مطالعه‌شده</span>' : '') +
                  '</div>' +
                  '<button type="button" class="lesson-toc-toggle-btn' + (lessonTocOpen ? " active" : "") + '" id="lessonTocToggleBtn" aria-expanded="' + (lessonTocOpen ? "true" : "false") + '" aria-controls="lessonTocAside">' +
                    tocIconSvg +
                    '<span>' + (lessonTocOpen ? "بستن فهرست" : "فهرست جلسات") + '</span>' +
                  '</button>' +
                '</div>' +
                '<h1 class="lesson-article-title">' + escapeHtmlClient(current.title) + '</h1>' +
              '</header>' +
              '<article class="rich-content" id="lessonArticleBody">' + highlightHtmlText(current.renderedHtml, lessonSearchQuery) + '</article>' +
              '<footer class="lesson-footer">' +
                '<button type="button" id="toggleSessionDoneBtn" class="btn ' + (isDone ? "btn-success" : "btn-primary") + '">' +
                  (isDone ? "✓ این جلسه مطالعه شد (لغو وضعیت)" : "علامت‌گذاری به عنوان مطالعه‌شده") +
                '</button>' +
                '<div class="lesson-footer-nav">' +
                  '<button type="button" class="btn" id="lessonPrevBtn"' + (hasPrev ? "" : " disabled") + '>جلسه قبلی</button>' +
                  '<button type="button" class="btn" id="lessonNextBtn"' + (hasNext ? "" : " disabled") + '>جلسه بعدی</button>' +
                '</div>' +
              '</footer>' +
            '</section>' +
          '</div>';

        const tocListEl = document.getElementById("lessonTocList");
        const searchCountEl = document.getElementById("lessonSearchCount");
        const articleBodyEl = document.getElementById("lessonArticleBody");

        function bindTocItemClicks() {
          if (!tocListEl) return;
          tocListEl.querySelectorAll("[data-sidx]").forEach((btn) => {
            btn.addEventListener("click", () => {
              activeSessionIndex = Number(btn.getAttribute("data-sidx"));
              progress.lastSessionIndex = activeSessionIndex;
              saveProgress();
              renderLesson(main);
              if (typeof window.scrollTo === "function") window.scrollTo({ top: 0, behavior: "smooth" });
            });
          });
        }

        if (tocListEl) {
          tocListEl.scrollTop = lessonTocScrollTop;
          tocListEl.addEventListener("scroll", () => {
            lessonTocScrollTop = tocListEl.scrollTop;
          });
        }
        bindTocItemClicks();

        const tocToggleBtn = document.getElementById("lessonTocToggleBtn");
        if (tocToggleBtn) {
          tocToggleBtn.addEventListener("click", () => {
            lessonTocOpen = !lessonTocOpen;
            renderLesson(main);
          });
        }

        function applyLessonSearchInPlace() {
          const items = getVisibleSessionsForQuery();
          const trimmedLen = lessonSearchQuery.trim().length;
          if (searchCountEl) {
            if (trimmedLen >= 2) {
              searchCountEl.textContent = "نتیجه: " + toFa(items.length) + " جلسه";
              searchCountEl.style.display = "";
            } else {
              searchCountEl.style.display = "none";
            }
          }
          if (tocListEl) {
            tocListEl.innerHTML = buildTocItemsHtml(items);
            bindTocItemClicks();
          }
          if (articleBodyEl) {
            articleBodyEl.innerHTML = highlightHtmlText(current.renderedHtml, lessonSearchQuery);
          }
        }

        const searchEl = document.getElementById("lessonSearchInput");
        if (searchEl) {
          let isComposing = false;
          searchEl.addEventListener("compositionstart", () => { isComposing = true; });
          searchEl.addEventListener("compositionend", (e) => {
            isComposing = false;
            lessonSearchQuery = e.target.value;
            applyLessonSearchInPlace();
          });
          searchEl.addEventListener("input", (e) => {
            lessonSearchQuery = e.target.value;
            if (!isComposing) applyLessonSearchInPlace();
          });
        }

        document.getElementById("toggleSessionDoneBtn").addEventListener("click", () => {
          if (progress.completedSessions.includes(current.id)) {
            progress.completedSessions = progress.completedSessions.filter((id) => id !== current.id);
          } else {
            progress.completedSessions.push(current.id);
          }
          saveProgress();
          renderLesson(main);
        });

        const prevBtn = document.getElementById("lessonPrevBtn");
        if (prevBtn && hasPrev) {
          prevBtn.addEventListener("click", () => {
            activeSessionIndex -= 1;
            progress.lastSessionIndex = activeSessionIndex;
            saveProgress();
            renderLesson(main);
            if (typeof window.scrollTo === "function") window.scrollTo({ top: 0, behavior: "smooth" });
          });
        }

        const nextBtn = document.getElementById("lessonNextBtn");
        if (nextBtn && hasNext) {
          nextBtn.addEventListener("click", () => {
            activeSessionIndex += 1;
            progress.lastSessionIndex = activeSessionIndex;
            saveProgress();
            renderLesson(main);
            if (typeof window.scrollTo === "function") window.scrollTo({ top: 0, behavior: "smooth" });
          });
        }
      }

      function renderFlashcards(main) {
        if (!PACK.flashcards || PACK.flashcards.length === 0) return;
        const cards = PACK.flashcards;
        if (cardIndex >= cards.length) cardIndex = 0;
        if (cardIndex < 0) cardIndex = cards.length - 1;
        const card = cards[cardIndex];
        const cardMasteryMap = progress.cardMastery || {};
        const currentMastery = cardMasteryMap[card.id] || null;

        if (!progress.reviewedCards.includes(card.id)) {
          progress.reviewedCards.push(card.id);
          saveProgress();
        }

        let notMasteredCount = 0;
        let partialCount = 0;
        let masteredCount = 0;
        let unratedCount = 0;
        cards.forEach((c) => {
          const st = cardMasteryMap[c.id];
          if (st === "not_mastered") notMasteredCount += 1;
          else if (st === "partial") partialCount += 1;
          else if (st === "mastered") masteredCount += 1;
          else unratedCount += 1;
        });

        const diffLabel = card.difficulty === "easy" ? "آسان" : card.difficulty === "hard" ? "دشوار" : "متوسط";
        const statusMeta = currentMastery === "not_mastered"
          ? { label: "عدم تسلط", cls: "is-not-mastered" }
          : currentMastery === "partial"
            ? { label: "تسلط نسبی", cls: "is-partial" }
            : currentMastery === "mastered"
              ? { label: "تسلط کامل", cls: "is-mastered" }
              : { label: "بدون وضعیت", cls: "" };

        main.innerHTML =
          '<div class="fc-stage">' +
            '<div class="fc-stats-row">' +
              '<span class="meta-pill">کارت ' + toFa(cardIndex + 1) + ' از ' + toFa(cards.length) + ' • سختی: ' + diffLabel + '</span>' +
              '<div class="fc-stats-pills" id="fcStatsPills">' +
                '<span class="fc-stat-pill is-mastered" data-stat="mastered">تسلط کامل: ' + toFa(masteredCount) + '</span>' +
                '<span class="fc-stat-pill is-partial" data-stat="partial">تسلط نسبی: ' + toFa(partialCount) + '</span>' +
                '<span class="fc-stat-pill is-not-mastered" data-stat="not_mastered">عدم تسلط: ' + toFa(notMasteredCount) + '</span>' +
                '<span class="fc-stat-pill" data-stat="unrated">بدون وضعیت: ' + toFa(unratedCount) + '</span>' +
              '</div>' +
            '</div>' +
            '<div class="fc-perspective" id="fcFlipBox">' +
              '<div class="fc-inner ' + (cardFlipped ? "flipped" : "") + '">' +
                '<div class="fc-face front">' +
                  '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">' +
                    '<span style="font-size:12px;color:var(--avana-text-muted);">پرسش — برای مشاهده پاسخ کلیک کنید</span>' +
                    '<span class="fc-stat-pill ' + statusMeta.cls + '" id="fcCurrentStatus">' + statusMeta.label + '</span>' +
                  '</div>' +
                  '<div class="rich-content" style="margin:auto 0;font-size:17px;font-weight:700;">' + card.questionHtml + '</div>' +
                  '<div style="font-size:11px;color:var(--avana-teal);">ورق زدن کارت</div>' +
                '</div>' +
                '<div class="fc-face back">' +
                  '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">' +
                    '<span style="font-size:12px;color:var(--avana-teal-dark);font-weight:700;">پاسخ</span>' +
                    '<span class="fc-stat-pill ' + statusMeta.cls + '">' + statusMeta.label + '</span>' +
                  '</div>' +
                  '<div class="rich-content" style="margin:auto 0;font-size:16px;font-weight:700;">' + card.answerHtml + '</div>' +
                  (card.explanationHtml ? '<div class="rich-content" style="margin-top:12px;padding:10px;border-radius:10px;background:rgba(255,255,255,0.85);font-size:13px;text-align:right;">' + card.explanationHtml + '</div>' : '<div></div>') +
                '</div>' +
              '</div>' +
            '</div>' +
            '<div class="fc-mastery-bar" role="group" aria-label="ثبت میزان تسلط روی فلش‌کارت">' +
              '<button type="button" class="fc-mastery-btn is-not-mastered' + (currentMastery === "not_mastered" ? " active" : "") + '" data-mastery="not_mastered">عدم تسلط</button>' +
              '<button type="button" class="fc-mastery-btn is-partial' + (currentMastery === "partial" ? " active" : "") + '" data-mastery="partial">تسلط نسبی</button>' +
              '<button type="button" class="fc-mastery-btn is-mastered' + (currentMastery === "mastered" ? " active" : "") + '" data-mastery="mastered">تسلط کامل</button>' +
            '</div>' +
            '<div class="fc-controls">' +
              '<button type="button" class="btn" id="fcPrevBtn">کارت قبلی</button>' +
              '<span style="font-size:12px;color:var(--avana-text-muted);">با انتخاب وضعیت، کارت بعدی نمایش داده می‌شود</span>' +
              '<button type="button" class="btn" id="fcNextBtn">کارت بعدی</button>' +
            '</div>' +
          '</div>';

        const fcFlipBox = document.getElementById("fcFlipBox");
        fcFlipBox.addEventListener("click", () => {
          cardFlipped = !cardFlipped;
          const inner = fcFlipBox.querySelector(".fc-inner");
          if (inner) {
            inner.classList.toggle("flipped", cardFlipped);
          } else {
            renderFlashcards(main);
          }
        });
        document.getElementById("fcPrevBtn").addEventListener("click", () => {
          cardIndex = (cardIndex - 1 + cards.length) % cards.length;
          cardFlipped = false;
          renderFlashcards(main);
        });
        document.getElementById("fcNextBtn").addEventListener("click", () => {
          cardIndex = (cardIndex + 1) % cards.length;
          cardFlipped = false;
          renderFlashcards(main);
        });
        main.querySelectorAll("[data-mastery]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const level = btn.getAttribute("data-mastery");
            if (!progress.cardMastery || typeof progress.cardMastery !== "object") {
              progress.cardMastery = {};
            }
            progress.cardMastery[card.id] = level;
            progress.masteredCards = Object.keys(progress.cardMastery).filter(
              (id) => progress.cardMastery[id] === "mastered"
            );
            cardIndex = (cardIndex + 1) % cards.length;
            cardFlipped = false;
            saveProgress();
            renderFlashcards(main);
          });
        });
      }

      function shuffleArray(list) {
        const arr = list.slice();
        for (let i = arr.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          const tmp = arr[i];
          arr[i] = arr[j];
          arr[j] = tmp;
        }
        return arr;
      }

      function isAnswerCorrect(q, userVal) {
        const ans = String(userVal || "").trim().toLowerCase();
        const cor = String(q.correctAnswerText || "").trim().toLowerCase();
        return Boolean(ans && ans === cor);
      }

      function renderQuizAnswerHtml(q, rawText) {
        const text = String(rawText || "");
        if (q && Array.isArray(q.choicesHtml)) {
          const matched = q.choicesHtml.find((c) => c && c.text === text);
          if (matched && matched.html) return matched.html;
        }
        if (q && q.correctAnswerHtml && text === String(q.correctAnswerText || "")) {
          return q.correctAnswerHtml;
        }
        return escapeHtmlClient(text);
      }

      function startNewQuizSession() {
        const bank = PACK.quiz.questions;
        const count = Math.max(1, Math.min(bank.length, Number(quizState.selectedCount) || bank.length));
        quizState.selectedCount = count;
        quizState.activeQuestions = shuffleArray(bank).slice(0, count);
        quizState.currentIndex = 0;
        quizState.answers = {};
        quizState.revealed = {};
        quizState.filter = "all";
        quizState.confirmFinish = false;
        quizState.phase = "active";
      }

      function finalizeQuizResults() {
        quizState.confirmFinish = false;
        const qs = quizState.activeQuestions;
        let score = 0;
        qs.forEach((q) => {
          if (isAnswerCorrect(q, quizState.answers[q.id])) score += 1;
        });
        progress.quizResults = {
          correct: score,
          total: qs.length,
          percent: qs.length > 0 ? Math.round((score / qs.length) * 100) : 0,
          completedAt: new Date().toISOString(),
          quizBankSignature: getCurrentQuizBankSignature(),
          questionIds: qs.map((q) => String(q.id)).sort(),
        };
        saveProgress();
        quizState.phase = "results";
      }

      function renderQuiz(main) {
        if (!PACK.quiz || PACK.quiz.questions.length === 0) return;
        const bank = PACK.quiz.questions;
        const totalBank = bank.length;
        if (quizState.selectedCount > totalBank) quizState.selectedCount = totalBank;
        if (quizState.selectedCount < 1) quizState.selectedCount = 1;

        if (quizState.phase === "setup") {
          const presets = [5, 10, 15, 20];
          const presetsHtml = presets.map((n) => {
            const disabled = n > totalBank;
            const isActive = !disabled && quizState.selectedCount === n;
            return '<button type="button" class="quiz-chip' + (isActive ? " active" : "") + '" data-qcount="' + n + '"' + (disabled ? " disabled" : "") + '>' + toFa(n) + ' سؤال</button>';
          }).join("") +
            '<button type="button" class="quiz-chip' + (quizState.selectedCount === totalBank ? " active" : "") + '" data-qcount="' + totalBank + '">همه (' + toFa(totalBank) + ')</button>';

          main.innerHTML =
            '<div class="quiz-shell">' +
              '<div class="card quiz-setup-card">' +
                '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">' +
                  '<div>' +
                    '<h1 style="font-size:19px;font-weight:800;color:var(--avana-teal-dark);">' + escapeHtmlClient(PACK.quiz.title || "آزمون تعاملی") + '</h1>' +
                    '<div style="font-size:12.5px;color:var(--avana-text-muted);margin-top:4px;">بانک سؤالات موجود: ' + toFa(totalBank) + ' سؤال (انتخاب و ترتیب تصادفی در هر نوبت)</div>' +
                  '</div>' +
                  (getValidQuizResults() ? '<span class="meta-pill">آخرین نتیجه: ' + toFa(getValidQuizResults().percent) + '٪</span>' : '') +
                '</div>' +

                '<div class="quiz-setting-group">' +
                  '<label class="quiz-setting-label" for="quizCountInput">۱. تعداد سؤالات تصادفی</label>' +
                  '<div class="quiz-count-row">' +
                    presetsHtml +
                    '<input type="number" id="quizCountInput" class="quiz-count-input" min="1" max="' + totalBank + '" value="' + quizState.selectedCount + '" aria-label="تعداد سؤالات دلخواه">' +
                    '<span style="font-size:12px;color:var(--avana-text-muted);">از ' + toFa(totalBank) + ' سؤال</span>' +
                  '</div>' +
                '</div>' +

                '<div class="quiz-setting-group">' +
                  '<span class="quiz-setting-label">۲. شیوه نمایش پاسخ صحیح</span>' +
                  '<div class="quiz-mode-grid">' +
                    '<button type="button" class="quiz-mode-card' + (quizState.feedbackMode === "immediate" ? " active" : "") + '" data-fmode="immediate">' +
                      '<div class="quiz-mode-title">نمایش پاسخ بلافاصله</div>' +
                      '<div class="quiz-mode-desc">پس از ثبت پاسخ هر سؤال، درستی یا نادرستی، پاسخ صحیح و توضیحات بلافاصله نمایش داده می‌شود.</div>' +
                    '</button>' +
                    '<button type="button" class="quiz-mode-card' + (quizState.feedbackMode === "end" ? " active" : "") + '" data-fmode="end">' +
                      '<div class="quiz-mode-title">نمایش پاسخ در پایان آزمون</div>' +
                      '<div class="quiz-mode-desc">ابتدا به تمام سؤالات پاسخ می‌دهید و پس از اتمام آزمون، کارنامه و پاسخ‌های صحیح نمایش داده می‌شوند.</div>' +
                    '</button>' +
                  '</div>' +
                '</div>' +

                '<div style="margin-top:26px;display:flex;justify-content:flex-end;">' +
                  '<button type="button" class="btn btn-primary" id="quizStartBtn" style="padding:11px 24px;font-size:14px;">شروع آزمون (' + toFa(quizState.selectedCount) + ' سؤال)</button>' +
                '</div>' +
              '</div>' +
            '</div>';

          main.querySelectorAll("[data-qcount]").forEach((btn) => {
            btn.addEventListener("click", () => {
              const val = Number(btn.getAttribute("data-qcount"));
              quizState.selectedCount = Math.max(1, Math.min(totalBank, val));
              renderQuiz(main);
            });
          });

          const countInput = document.getElementById("quizCountInput");
          if (countInput) {
            countInput.addEventListener("input", (e) => {
              const rawVal = Number(e.target.value);
              if (!isNaN(rawVal) && rawVal >= 1) {
                quizState.selectedCount = Math.max(1, Math.min(totalBank, rawVal));
                const startBtn = document.getElementById("quizStartBtn");
                if (startBtn) startBtn.textContent = "شروع آزمون (" + toFa(quizState.selectedCount) + " سؤال)";
              }
            });
            countInput.addEventListener("change", (e) => {
              const rawVal = Number(e.target.value);
              quizState.selectedCount = Math.max(1, Math.min(totalBank, isNaN(rawVal) ? 1 : rawVal));
              renderQuiz(main);
            });
          }

          main.querySelectorAll("[data-fmode]").forEach((btn) => {
            btn.addEventListener("click", () => {
              quizState.feedbackMode = btn.getAttribute("data-fmode") === "end" ? "end" : "immediate";
              renderQuiz(main);
            });
          });

          document.getElementById("quizStartBtn").addEventListener("click", () => {
            startNewQuizSession();
            renderQuiz(main);
            if (typeof window.scrollTo === "function") window.scrollTo(0, 0);
          });
          return;
        }

        if (quizState.phase === "active") {
          const questions = quizState.activeQuestions;
          const total = questions.length;
          if (quizState.currentIndex >= total) quizState.currentIndex = 0;
          const q = questions[quizState.currentIndex];
          const userVal = quizState.answers[q.id] || "";
          const hasAnswer = String(userVal).trim().length > 0;
          const isImmediate = quizState.feedbackMode === "immediate";
          const isRevealed = isImmediate && Boolean(quizState.revealed[q.id]);
          const answeredCount = questions.filter((item) => String(quizState.answers[item.id] || "").trim().length > 0).length;
          const pct = Math.round(((quizState.currentIndex + 1) / total) * 100);

          const dotsHtml = questions.map((item, idx) => {
            const ans = String(quizState.answers[item.id] || "").trim().length > 0;
            const rev = isImmediate && Boolean(quizState.revealed[item.id]);
            let cls = "quiz-dot";
            if (idx === quizState.currentIndex) cls += " current";
            if (rev) {
              cls += isAnswerCorrect(item, quizState.answers[item.id]) ? " is-correct" : " is-wrong";
            } else if (ans) {
              cls += " answered";
            }
            return '<button type="button" class="' + cls + '" data-qjump="' + idx + '" title="سؤال ' + toFa(idx + 1) + '">' + toFa(idx + 1) + '</button>';
          }).join("");

          let inputHtml = "";
          if (q.questionType === "fill_blank") {
            inputHtml = '<input type="text" class="search-input" id="quizFillInput" style="padding:11px 14px;" value="' + escapeHtmlClient(userVal) + '"' + (isRevealed ? " disabled" : "") + ' placeholder="پاسخ خود را بنویسید...">';
          } else {
            inputHtml = q.choicesHtml.map((c) => {
              const isSelected = userVal === c.text;
              const isCorrectChoice = c.text === q.correctAnswerText;
              let cls = "quiz-option";
              if (!isRevealed && isSelected) cls += " selected";
              if (isRevealed) {
                if (isCorrectChoice) cls += " correct";
                else if (isSelected && !isCorrectChoice) cls += " wrong";
              }
              return '<button type="button" class="' + cls + '" data-choice="' + escapeHtmlClient(c.text) + '"' + (isRevealed ? " disabled" : "") + '>' + c.html + '</button>';
            }).join("");
          }

          let feedbackHtml = "";
          if (isRevealed) {
            const correct = isAnswerCorrect(q, userVal);
            feedbackHtml =
              '<div class="quiz-feedback-box ' + (correct ? "is-correct" : "is-wrong") + '">' +
                '<div style="font-weight:800;margin-bottom:4px;color:' + (correct ? "var(--avana-success)" : "var(--avana-error)") + ';">' +
                  (correct ? "✓ پاسخ شما صحیح است" : "✕ پاسخ شما نادرست است") +
                '</div>' +
                '<div><strong>پاسخ صحیح:</strong> <span class="rich-content quiz-answer-inline">' + renderQuizAnswerHtml(q, q.correctAnswerText) + '</span></div>' +
                (q.explanationHtml ? '<div class="rich-content" style="margin-top:8px;color:var(--avana-text-sec);">' + q.explanationHtml + '</div>' : '') +
              '</div>';
          }

          const isLast = quizState.currentIndex === total - 1;
          let rightActions = "";
          if (isImmediate) {
            if (!isRevealed) {
              rightActions = '<button type="button" class="btn btn-primary" id="quizCheckBtn"' + (hasAnswer ? "" : " disabled") + '>ثبت پاسخ</button>';
            } else if (!isLast) {
              rightActions = '<button type="button" class="btn btn-primary" id="quizNextBtn">سؤال بعدی</button>';
            } else {
              rightActions = '<button type="button" class="btn btn-primary" id="quizFinishBtn">مشاهده نتیجه نهایی</button>';
            }
          } else {
            rightActions =
              (!isLast ? '<button type="button" class="btn" id="quizNextBtn">سؤال بعدی</button>' : '') +
              '<button type="button" class="btn btn-primary" id="quizFinishBtn">پایان و ثبت آزمون</button>';
          }

          const unansweredCountActive = total - answeredCount;
          const confirmHtml = quizState.confirmFinish && !isImmediate && unansweredCountActive > 0
            ? '<div class="quiz-confirm-box" role="alertdialog" aria-modal="false" aria-label="تأیید پایان آزمون">' +
                '<div class="quiz-confirm-title">توجه: سؤال‌های بی‌پاسخ باقی مانده‌اند</div>' +
                '<div>شما هنوز <strong>' + toFa(unansweredCountActive) + '</strong> سؤال را بی‌پاسخ گذاشته‌اید. آیا از پایان و ثبت آزمون مطمئن هستید؟</div>' +
                '<div class="quiz-confirm-actions">' +
                  '<button type="button" class="btn" id="quizCancelFinishBtn">بازگشت به آزمون</button>' +
                  '<button type="button" class="btn btn-primary" id="quizConfirmFinishBtn">تأیید و ثبت آزمون</button>' +
                '</div>' +
              '</div>'
            : "";

          main.innerHTML =
            '<div class="quiz-shell">' +
              '<div class="quiz-active-top">' +
                '<div class="quiz-progress-head">' +
                  '<span>سؤال ' + toFa(quizState.currentIndex + 1) + ' از ' + toFa(total) + '</span>' +
                  '<span style="font-size:12px;color:var(--avana-text-muted);">پاسخ‌داده‌شده: ' + toFa(answeredCount) + ' از ' + toFa(total) + ' • ' + (isImmediate ? "نمایش پاسخ بلافاصله" : "نمایش پاسخ در پایان") + '</span>' +
                '</div>' +
                '<div class="progress-bar-wrap" style="margin-top:0;height:7px;"><div class="progress-bar-fill" style="width:' + pct + '%"></div></div>' +
                '<div class="quiz-nav-dots">' + dotsHtml + '</div>' +
              '</div>' +
              '<div class="card">' +
                '<div class="rich-content" style="font-weight:700;font-size:15.5px;margin-bottom:16px;">' + q.questionHtml + '</div>' +
                '<div>' + inputHtml + '</div>' +
                feedbackHtml +
                '<div class="quiz-action-bar">' +
                  '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
                    '<button type="button" class="btn" id="quizPrevBtn"' + (quizState.currentIndex === 0 ? " disabled" : "") + '>سؤال قبلی</button>' +
                    '<button type="button" class="btn btn-ghost" id="quizBackSetupBtn">تنظیمات آزمون</button>' +
                  '</div>' +
                  '<div style="display:flex;gap:8px;flex-wrap:wrap;">' + rightActions + '</div>' +
                '</div>' +
                confirmHtml +
              '</div>' +
            '</div>';

          main.querySelectorAll("[data-qjump]").forEach((btn) => {
            btn.addEventListener("click", () => {
              quizState.currentIndex = Number(btn.getAttribute("data-qjump"));
              renderQuiz(main);
            });
          });

          main.querySelectorAll("[data-choice]").forEach((btn) => {
            btn.addEventListener("click", () => {
              if (isRevealed) return;
              quizState.answers[q.id] = btn.getAttribute("data-choice");
              renderQuiz(main);
            });
          });

          const fillInput = document.getElementById("quizFillInput");
          if (fillInput) {
            fillInput.addEventListener("input", (e) => {
              quizState.answers[q.id] = e.target.value;
              const checkBtn = document.getElementById("quizCheckBtn");
              if (checkBtn) checkBtn.disabled = String(e.target.value).trim().length === 0;
            });
          }

          const checkBtn = document.getElementById("quizCheckBtn");
          if (checkBtn) {
            checkBtn.addEventListener("click", () => {
              if (String(quizState.answers[q.id] || "").trim().length === 0) return;
              quizState.revealed[q.id] = true;
              renderQuiz(main);
            });
          }

          const prevBtn = document.getElementById("quizPrevBtn");
          if (prevBtn && quizState.currentIndex > 0) {
            prevBtn.addEventListener("click", () => {
              quizState.currentIndex -= 1;
              renderQuiz(main);
            });
          }

          const nextBtn = document.getElementById("quizNextBtn");
          if (nextBtn && quizState.currentIndex < total - 1) {
            nextBtn.addEventListener("click", () => {
              quizState.currentIndex += 1;
              renderQuiz(main);
            });
          }

          const finishBtn = document.getElementById("quizFinishBtn");
          if (finishBtn) {
            finishBtn.setAttribute("aria-haspopup", "dialog");
            finishBtn.setAttribute("aria-expanded", quizState.confirmFinish ? "true" : "false");
            finishBtn.addEventListener("click", () => {
              const liveAnsweredCount = quizState.activeQuestions.filter(
                (item) => String(quizState.answers[item.id] || "").trim().length > 0,
              ).length;
              const liveUnansweredCount = total - liveAnsweredCount;
              if (!isImmediate && liveUnansweredCount > 0) {
                quizState.confirmFinish = true;
                renderQuiz(main);
                const cancelEl = document.getElementById("quizCancelFinishBtn");
                if (cancelEl) cancelEl.focus();
                return;
              }
              finalizeQuizResults();
              renderQuiz(main);
            });
          }

          const cancelFinishBtn = document.getElementById("quizCancelFinishBtn");
          if (cancelFinishBtn) {
            cancelFinishBtn.addEventListener("click", () => {
              quizState.confirmFinish = false;
              renderQuiz(main);
              const triggerEl = document.getElementById("quizFinishBtn");
              if (triggerEl) triggerEl.focus();
            });
          }

          const confirmFinishBtn = document.getElementById("quizConfirmFinishBtn");
          if (confirmFinishBtn) {
            confirmFinishBtn.addEventListener("click", () => {
              finalizeQuizResults();
              renderQuiz(main);
            });
          }

          if (!window.__avanaQuizEscBound) {
            window.__avanaQuizEscBound = true;
            document.addEventListener("keydown", (ev) => {
              if (ev.key === "Escape" && activeSection === "quiz" && quizState.phase === "active" && quizState.confirmFinish) {
                ev.preventDefault();
                quizState.confirmFinish = false;
                renderQuiz(document.getElementById("packMain"));
                const triggerEl = document.getElementById("quizFinishBtn");
                if (triggerEl) triggerEl.focus();
              }
            });
          }

          document.getElementById("quizBackSetupBtn").addEventListener("click", () => {
            quizState.confirmFinish = false;
            quizState.phase = "setup";
            renderQuiz(main);
          });
          return;
        }

        // Results Phase
        const questions = quizState.activeQuestions;
        let correctCount = 0;
        let unansweredCount = 0;
        questions.forEach((q) => {
          const val = String(quizState.answers[q.id] || "").trim();
          if (!val) unansweredCount += 1;
          else if (isAnswerCorrect(q, val)) correctCount += 1;
        });
        const wrongCount = questions.length - correctCount - unansweredCount;
        const percent = questions.length > 0 ? Math.round((correctCount / questions.length) * 100) : 0;

        const filteredQuestions = questions
          .map((q, idx) => ({ q, idx }))
          .filter(({ q }) => {
            const val = String(quizState.answers[q.id] || "").trim();
            if (quizState.filter === "wrong") return val.length > 0 && !isAnswerCorrect(q, val);
            if (quizState.filter === "unanswered") return val.length === 0;
            return true;
          });

        const reviewCardsHtml = filteredQuestions.map(({ q, idx }) => {
          const userVal = String(quizState.answers[q.id] || "").trim();
          const isUnanswered = userVal.length === 0;
          const isCorrect = !isUnanswered && isAnswerCorrect(q, userVal);

          const choicesReviewHtml = q.questionType === "fill_blank"
            ? '<div style="font-size:13.5px;margin-bottom:8px;"><strong>پاسخ شما:</strong> ' + (isUnanswered ? '<span style="color:var(--avana-text-muted);">بدون پاسخ</span>' : '<span class="rich-content quiz-answer-inline">' + renderQuizAnswerHtml(q, userVal) + '</span>') + '</div>'
            : q.choicesHtml.map((c) => {
                const isSelected = userVal === c.text;
                const isRight = c.text === q.correctAnswerText;
                let cls = "quiz-option";
                if (isRight) cls += " correct";
                else if (isSelected && !isRight) cls += " wrong";
                return '<div class="' + cls + '" style="cursor:default;">' + c.html + '</div>';
              }).join("");

          const statusBadge = isCorrect
            ? '<span style="color:var(--avana-success);font-weight:800;">✓ صحیح</span>'
            : isUnanswered
              ? '<span style="color:var(--avana-warning);font-weight:800;">— بدون پاسخ</span>'
              : '<span style="color:var(--avana-error);font-weight:800;">✕ اشتباه</span>';

          return '<div class="card" style="margin-bottom:14px;">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;color:var(--avana-text-muted);margin-bottom:8px;">' +
              '<span>سؤال ' + toFa(idx + 1) + '</span>' +
              statusBadge +
            '</div>' +
            '<div class="rich-content" style="font-weight:700;margin-bottom:12px;">' + q.questionHtml + '</div>' +
            choicesReviewHtml +
            '<div class="quiz-feedback-box">' +
              '<div><strong>پاسخ شما:</strong> ' + (isUnanswered ? '<span style="color:var(--avana-text-muted);">پاسخ داده نشده</span>' : '<span class="rich-content quiz-answer-inline">' + renderQuizAnswerHtml(q, userVal) + '</span>') + '</div>' +
              '<div style="margin-top:4px;"><strong>پاسخ صحیح:</strong> <span class="rich-content quiz-answer-inline">' + renderQuizAnswerHtml(q, q.correctAnswerText) + '</span></div>' +
              (q.explanationHtml ? '<div class="rich-content" style="margin-top:8px;color:var(--avana-text-sec);">' + q.explanationHtml + '</div>' : '') +
            '</div>' +
          '</div>';
        }).join("");

        main.innerHTML =
          '<div class="quiz-shell">' +
            '<div class="card" style="margin-bottom:18px;background:var(--avana-teal-soft);border-color:var(--avana-teal);">' +
              '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;">' +
                '<div>' +
                  '<div style="font-size:18px;font-weight:800;color:var(--avana-teal-dark);">نتیجه آزمون: ' + toFa(correctCount) + ' از ' + toFa(questions.length) + ' (' + toFa(percent) + '٪)</div>' +
                  '<div style="font-size:12.5px;color:var(--avana-text-sec);margin-top:6px;">صحیح: ' + toFa(correctCount) + ' • اشتباه: ' + toFa(wrongCount) + ' • بدون پاسخ: ' + toFa(unansweredCount) + '</div>' +
                '</div>' +
                '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
                  '<button type="button" class="btn" id="quizResultsSetupBtn">تغییر تنظیمات</button>' +
                  '<button type="button" class="btn btn-primary" id="quizRetryBtn">شروع مجدد (تصادفی)</button>' +
                '</div>' +
              '</div>' +
              '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:16px;padding-top:14px;border-top:1px solid rgba(0,128,128,0.18);">' +
                '<button type="button" class="quiz-chip' + (quizState.filter === "all" ? " active" : "") + '" data-rfilter="all">همه (' + toFa(questions.length) + ')</button>' +
                '<button type="button" class="quiz-chip' + (quizState.filter === "wrong" ? " active" : "") + '" data-rfilter="wrong">اشتباه (' + toFa(wrongCount) + ')</button>' +
                '<button type="button" class="quiz-chip' + (quizState.filter === "unanswered" ? " active" : "") + '" data-rfilter="unanswered">بدون پاسخ (' + toFa(unansweredCount) + ')</button>' +
              '</div>' +
            '</div>' +
            (reviewCardsHtml || '<div class="card" style="text-align:center;color:var(--avana-text-muted);">موردی در این فیلتر وجود ندارد.</div>') +
          '</div>';

        main.querySelectorAll("[data-rfilter]").forEach((btn) => {
          btn.addEventListener("click", () => {
            quizState.filter = btn.getAttribute("data-rfilter") || "all";
            renderQuiz(main);
          });
        });

        document.getElementById("quizRetryBtn").addEventListener("click", () => {
          startNewQuizSession();
          renderQuiz(main);
        });

        document.getElementById("quizResultsSetupBtn").addEventListener("click", () => {
          quizState.phase = "setup";
          renderQuiz(main);
        });
      }

      function renderListBlock(title, items, variantClass) {
        if (!items || items.length === 0) return "";
        return '<div class="summary-block' + (variantClass ? " " + variantClass : "") + '">' +
          '<div class="summary-block-title">' + title + '</div>' +
          '<ul class="summary-list rich-content">' + items.map((h) => '<li>' + h + '</li>').join("") + '</ul>' +
        '</div>';
      }

      function renderReviewSummary(main) {
        if (!PACK.reviewSummary) return;
        const rs = PACK.reviewSummary;
        const sectionsHtml = rs.sections.map((sec, idx) => {
          const compsHtml = sec.comparisons.length > 0
            ? '<div class="summary-block">' +
                '<div class="summary-block-title">مقایسه‌های کلیدی</div>' +
                sec.comparisons.map((c) => {
                  if (c.kind === "text") return '<div class="comparison-card rich-content">' + c.html + '</div>';
                  const axesHtml = c.axes.length > 0
                    ? '<ul class="summary-list" style="margin-top:8px;">' + c.axes.map((a) => '<li><strong>' + escapeHtmlClient(a.criterion) + ':</strong> ' + escapeHtmlClient(a.valueA) + ' در برابر ' + escapeHtmlClient(a.valueB) + '</li>').join("") + '</ul>'
                    : '';
                  return '<div class="comparison-card">' +
                    '<strong style="color:var(--avana-teal-dark);">' + escapeHtmlClient(c.conceptA) + ' در برابر ' + escapeHtmlClient(c.conceptB) + '</strong>' +
                    '<div style="margin-top:6px;">' + escapeHtmlClient(c.keyDifferences) + '</div>' +
                    axesHtml +
                  '</div>';
                }).join("") +
              '</div>'
            : "";

          return '<section class="summary-section">' +
            '<h2 class="summary-section-title">' + toFa(idx + 1) + '. ' + escapeHtmlClient(sec.title) + '</h2>' +
            renderListBlock("نکات کلیدی", sec.keyPointsHtml) +
            renderListBlock("مکانیزم‌ها", sec.mechanismsHtml) +
            renderListBlock("دسته‌بندی‌ها", sec.classificationsHtml) +
            compsHtml +
            renderListBlock("نکات حفظی", sec.memorizationPointsHtml, "is-memory") +
            renderListBlock("نکات امتحانی", sec.examPointsHtml, "is-exam") +
          '</section>';
        }).join("");

        main.innerHTML =
          '<div class="summary-shell">' +
            '<div class="summary-hero-card">' +
              '<h1 style="font-size:20px;font-weight:800;color:var(--avana-teal-dark);line-height:1.45;">' + escapeHtmlClient(rs.title) + '</h1>' +
              '<div style="font-size:12.5px;color:var(--avana-text-muted);margin:6px 0 14px;">زمان مطالعه تخمینی: ' + toFa(rs.estimatedReadingMinutes) + ' دقیقه</div>' +
              '<div class="rich-content">' + rs.overviewHtml + '</div>' +
            '</div>' +
            sectionsHtml +
            (rs.finalTakeawaysHtml.length > 0 ? '<section class="summary-section">' + renderListBlock("جمع‌بندی نهایی", rs.finalTakeawaysHtml) + '</section>' : '') +
          '</div>';
      }

      function renderMindMap(main) {
        if (!PACK.mindMapHtml) return;
        document.body.classList.add("mindmap-active");
        main.classList.add("full-bleed");
        const iframe = document.createElement("iframe");
        iframe.className = "mindmap-frame";
        iframe.title = "نقشه ذهنی تعاملی AVANA";
        iframe.setAttribute("sandbox", "allow-scripts");
        iframe.srcdoc = PACK.mindMapHtml;
        main.innerHTML = "";
        main.appendChild(iframe);
        if (typeof window.scrollTo === "function") window.scrollTo(0, 0);
      }

      function renderMain() {
        const main = document.getElementById("packMain");
        document.body.classList.remove("mindmap-active");
        main.classList.remove("full-bleed");
        if (activeSection === "intro") return renderIntro(main);
        if (activeSection === "lesson") return renderLesson(main);
        if (activeSection === "flashcards") return renderFlashcards(main);
        if (activeSection === "quiz") return renderQuiz(main);
        if (activeSection === "review_summary") return renderReviewSummary(main);
        if (activeSection === "mind_map") return renderMindMap(main);
        return renderIntro(main);
      }

      document.getElementById("brandHomeBtn").addEventListener("click", () => navigate("intro"));
      renderNav();
      renderMain();
      }

      ${encryptedBlock
        ? `window.__AVANA_BOOT_PROTECTED_PACK__ = bootAvanaPack;`
        : `const dataEl = document.getElementById("avana-pack-data");
      if (!dataEl) {
        document.getElementById("packMain").innerHTML = "<div class='card'>محتوای بسته قفل یا در دسترس نیست.</div>";
        return;
      }
      bootAvanaPack(JSON.parse(dataEl.textContent || "{}"));`}
    })();
  </script>${protectedClientScript}
</body>
</html>`;
}
