import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  hardenMindMapHtml,
  sanitizePackHtml,
  type DecryptedAvanaPackPayload,
} from "../lib/protected-pack/packViewerController";
import { PackLessonViewer } from "../components/pack-viewer/PackLessonViewer";
import { PackFlashcardViewer } from "../components/pack-viewer/PackFlashcardViewer";
import { PackQuizViewer } from "../components/pack-viewer/PackQuizViewer";
import { PackReviewSummaryViewer } from "../components/pack-viewer/PackReviewSummaryViewer";
import { PackMindMapViewer } from "../components/pack-viewer/PackMindMapViewer";
import { PackViewerShellPage } from "../pages/PackViewerShellPage";

vi.mock("../providers/AuthProvider.js", () => ({
  PACK_VIEWER_USER_ID_KEY: "avana_pack_viewer_user_id",
  useAuth: () => ({
    isAuthenticated: true,
    isLoading: false,
    user: { id: "user-viewer-1" },
  }),
}));

const MOCK_LIST_ITEM = {
  licenseId: "11111111-1111-4111-8111-111111111111",
  packId: "22222222-2222-4222-8222-222222222222",
  packTitle: "بسته زیست‌شناسی سلولی",
  courseTitle: "زیست دهم",
  status: "active" as const,
  activatedAt: "2026-12-15T10:00:00Z",
  createdAt: "2026-12-15T09:50:00Z",
  hasEnvelope: true,
};

const CORRUPTED_LIST_ITEM = {
  licenseId: "33333333-3333-4333-8333-333333333333",
  packId: "44444444-4444-4444-8444-444444444444",
  packTitle: "بسته خراب",
  courseTitle: null,
  status: "corrupted" as const,
  activatedAt: null,
  createdAt: "2026-12-15T08:00:00Z",
  hasEnvelope: false,
  errorMessage: "اطلاعات کلید دستگاه نامعتبر یا آسیب‌دیده است.",
};

const FULL_PACK: DecryptedAvanaPackPayload = {
  version: 1,
  packId: MOCK_LIST_ITEM.packId,
  title: "بسته زیست‌شناسی سلولی",
  courseTitle: "زیست دهم",
  generatedAt: "2026-12-15T10:00:00Z",
  availableSections: [
    "lesson",
    "flashcards",
    "quiz",
    "review_summary",
    "mind_map",
  ],
  lesson: {
    title: "فصل اول: سلول",
    sessions: [
      {
        id: "s1",
        title: "ساختار غشا",
        renderedHtml: "<p>محتوای جلسه اول درباره غشای پلاسمایی</p>",
        plainText: "محتوای جلسه اول درباره غشای پلاسمایی",
        estimatedMinutes: 8,
      },
      {
        id: "s2",
        title: "اندامک‌ها",
        renderedHtml: "<p>محتوای جلسه دوم درباره میتوکندری</p>",
        plainText: "محتوای جلسه دوم درباره میتوکندری",
        estimatedMinutes: 12,
      },
    ],
  },
  flashcards: [
    {
      id: "fc1",
      questionHtml: "<p>وظیفه میتوکندری چیست؟</p>",
      answerHtml: "<p>تولید ATP</p>",
      explanationHtml: "<p>از طریق تنفس سلولی هوازی</p>",
      cardType: "definition",
      difficulty: "easy",
    },
    {
      id: "fc2",
      questionHtml: "<p>ریبوزوم چه نقشی دارد؟</p>",
      answerHtml: "<p>پروتئین‌سازی</p>",
      explanationHtml: null,
      cardType: "definition",
      difficulty: "medium",
    },
  ],
  quiz: {
    title: "آزمون سلول",
    questions: [
      {
        id: "q1",
        questionHtml: "<p>واحد انرژی سلول کدام است؟</p>",
        questionType: "multiple_choice",
        difficulty: "easy",
        choicesHtml: [
          { text: "ATP", html: "<span>ATP</span>" },
          { text: "DNA", html: "<span>DNA</span>" },
        ],
        correctAnswerText: "ATP",
        explanationHtml: "<p>ATP مولکول حامل انرژی است.</p>",
      },
    ],
  },
  reviewSummary: {
    title: "مرور سریع سلول",
    estimatedReadingMinutes: 5,
    overviewHtml: "<p>نمای کلی فصل سلول</p>",
    sections: [
      {
        title: "مقایسه پروکاریوت و یوکاریوت",
        keyPointsHtml: ["<p>یوکاریوت هسته واقعی دارد.</p>"],
        mechanismsHtml: [],
        classificationsHtml: [],
        comparisons: [
          {
            kind: "structured",
            conceptA: "پروکاریوت",
            conceptB: "یوکاریوت",
            keyDifferences: "وجود هسته غشادار",
            axes: [
              {
                criterion: "هسته",
                valueA: "ندارد",
                valueB: "دارد",
              },
            ],
          },
        ],
        memorizationPointsHtml: ["<p>باکتری‌ها پروکاریوت هستند.</p>"],
        examPointsHtml: ["<p>ریبوزوم در هر دو وجود دارد.</p>"],
      },
    ],
    finalTakeawaysHtml: ["<p>مرور کامل شد.</p>"],
  },
  mindMapHtml:
    "<!doctype html><html><body><div>نقشه ذهنی سلول</div></body></html>",
};

const mocks = vi.hoisted(() => ({
  listDevicePacks: vi.fn(),
  inspectDeviceLicenseState: vi.fn(),
  unlockPackOfflineInViewer: vi.fn(),
  deleteLicenseRecord: vi.fn(),
}));

vi.mock("../lib/protected-pack/packViewerController.js", async () => {
  const actual = await vi.importActual<
    typeof import("../lib/protected-pack/packViewerController.js")
  >("../lib/protected-pack/packViewerController.js");
  return {
    ...actual,
    createBrowserIdbStore: () => ({
      deleteLicenseRecord: mocks.deleteLicenseRecord,
    }),
    listDevicePacks: mocks.listDevicePacks,
    inspectDeviceLicenseState: mocks.inspectDeviceLicenseState,
    unlockPackOfflineInViewer: mocks.unlockPackOfflineInViewer,
  };
});

describe("Pack Viewer UI & 5 Content Viewers", () => {
  it("sanitizes dangerous HTML tags, SVG XSS, CSS exfiltration, remote resources, and event handlers", () => {
    const dirty = [
      '<p onclick="alert(1)" style="color: red; background-image: url(https://evil.com/leak)">متن امن</p>',
      '<span class="katex" style="top: -0.5em;">فرمول</span>',
      '<script>alert("xss")</script>',
      '<a href="java\tscript:evil()">لینک</a>',
      '<svg><foreignObject><div>xss</div></foreignObject><animate onbegin="alert(1)"/><use href="data:image/svg+xml;base64,AA=="/></svg>',
      '<img src="https://tracker.evil.com/pixel.png" alt="track">',
      '<img src="data:image/png;base64,iVBORw0KGgo=" alt="safe">',
    ].join("");
    const clean = sanitizePackHtml(dirty);
    expect(clean).toContain("متن امن");
    expect(clean).toContain("top: -0.5em");
    expect(clean).toContain("data:image/png;base64");
    expect(clean).not.toContain("<script");
    expect(clean).not.toContain("onclick");
    expect(clean).not.toContain("javascript:");
    expect(clean).not.toContain("evil.com");
    expect(clean).not.toContain("foreignobject");
    expect(clean).not.toContain("foreignObject");
    expect(clean).not.toContain("<animate");
    expect(clean).not.toContain("<use");
    expect(clean).not.toContain("tracker.evil.com");

    const mindMapWithCsp = hardenMindMapHtml(
      "<!doctype html><html><head><title>MM</title></head><body><div>Map</div></body></html>",
    );
    expect(mindMapWithCsp).toContain("Content-Security-Policy");
    expect(mindMapWithCsp).toContain("default-src 'none'");
  });

  it("renders Lesson viewer with collapsible TOC and session switching", () => {
    render(
      <PackLessonViewer
        title={FULL_PACK.lesson!.title}
        sessions={FULL_PACK.lesson!.sessions}
      />,
    );
    expect(
      screen.getByText("محتوای جلسه اول درباره غشای پلاسمایی"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /اندامک‌ها/ }));
    expect(
      screen.getByText("محتوای جلسه دوم درباره میتوکندری"),
    ).toBeInTheDocument();
  });

  it("renders Flashcard viewer with 3D flip, mastery tracking, and navigation", () => {
    render(<PackFlashcardViewer cards={FULL_PACK.flashcards!} />);
    expect(screen.getByText(/کارت ۱ از ۲/)).toBeInTheDocument();
    expect(screen.getByText("وظیفه میتوکندری چیست؟")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /برگرداندن/ }));
    expect(screen.getByText("تولید ATP")).toBeInTheDocument();
    expect(screen.getByText("از طریق تنفس سلولی هوازی")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /کارت بعدی/ }));
    expect(screen.getByText(/کارت ۲ از ۲/)).toBeInTheDocument();
    expect(screen.getByText("ریبوزوم چه نقشی دارد؟")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "تسلط کامل" }));
    expect(screen.getByText("تسلط کامل: ۱")).toBeInTheDocument();
  });

  it("renders Quiz viewer with setup, active question, immediate feedback, and results", () => {
    render(
      <PackQuizViewer
        title={FULL_PACK.quiz!.title}
        questions={FULL_PACK.quiz!.questions}
      />,
    );
    expect(
      screen.queryByText("ATP مولکول حامل انرژی است."),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /شروع آزمون/ }));
    fireEvent.click(screen.getByRole("button", { name: "ATP" }));
    fireEvent.click(screen.getByRole("button", { name: "ثبت پاسخ" }));

    expect(screen.getByText("✓ پاسخ شما صحیح است")).toBeInTheDocument();
    expect(
      screen.getByText("ATP مولکول حامل انرژی است."),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "مشاهده نتیجه نهایی" }));
    expect(screen.getByText(/نتیجه آزمون: ۱ از ۱/)).toBeInTheDocument();
  });

  it("requires confirmation in end-of-exam mode when unanswered questions remain", () => {
    const twoQuestions = [
      FULL_PACK.quiz!.questions[0],
      {
        id: "q2",
        questionType: "multiple_choice",
        questionHtml: "<p>سؤال دوم</p>",
        choicesHtml: [
          { text: "الف", html: "الف" },
          { text: "ب", html: "ب" },
        ],
        correctAnswerText: "الف",
        explanationHtml: "",
      },
    ];
    render(
      <PackQuizViewer title="آزمون دو سؤالی" questions={twoQuestions} />,
    );

    fireEvent.click(screen.getByRole("button", { name: /نمایش پاسخ در پایان آزمون/ }));
    fireEvent.click(screen.getByRole("button", { name: /شروع آزمون/ }));
    fireEvent.click(screen.getByRole("button", { name: "پایان و ثبت آزمون" }));

    const dlg = screen.getByRole("alertdialog", { name: "تأیید پایان آزمون" });
    expect(dlg.textContent).toContain("۲");
    const cancelBtn = screen.getByRole("button", { name: "بازگشت به آزمون" });
    const finishTrigger = screen.getByRole("button", { name: "پایان و ثبت آزمون" });
    expect(document.activeElement).toBe(cancelBtn);

    fireEvent.click(cancelBtn);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(finishTrigger);

    // Answer whichever question was shuffled to index 0 -> open dialog -> press Escape -> answer preserved & focus restored
    const rightOpt =
      screen.queryByRole("button", { name: "ATP" }) ??
      screen.getByRole("button", { name: "الف" });
    fireEvent.click(rightOpt);
    fireEvent.click(finishTrigger);
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "بازگشت به آزمون" }));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(finishTrigger);
    expect(screen.getByText(/پاسخ‌داده‌شده: ۱/)).toBeInTheDocument();

    fireEvent.click(finishTrigger);
    fireEvent.click(screen.getByRole("button", { name: "تأیید و ثبت آزمون" }));
    expect(screen.getByText(/نتیجه آزمون: ۱ از ۲/)).toBeInTheDocument();
  });

  it("renders Review Summary and isolated Mind Map iframe", () => {
    const { container } = render(
      <>
        <PackReviewSummaryViewer reviewSummary={FULL_PACK.reviewSummary!} />
        <PackMindMapViewer mindMapHtml={FULL_PACK.mindMapHtml} />
      </>,
    );
    expect(screen.getByText("مرور سریع سلول")).toBeInTheDocument();
    expect(screen.getByText(/پروکاریوت در برابر یوکاریوت/)).toBeInTheDocument();
    expect(
      screen.getByText("ریبوزوم در هر دو وجود دارد."),
    ).toBeInTheDocument();

    const iframe = container.querySelector("iframe");
    expect(iframe).toBeTruthy();
    expect(iframe?.getAttribute("sandbox")).toBe("allow-scripts");
    expect(iframe?.getAttribute("srcdoc")).toContain("نقشه ذهنی سلول");
  });

  it("opens an activated pack from IndexedDB list without re-selecting file, switches sections, and clears state on Lock", async () => {
    mocks.listDevicePacks.mockResolvedValue([
      MOCK_LIST_ITEM,
      CORRUPTED_LIST_ITEM,
    ]);
    mocks.inspectDeviceLicenseState.mockResolvedValue({
      status: "active",
      record: { licenseId: MOCK_LIST_ITEM.licenseId },
      envelope: {
        formatVersion: 1,
        packId: MOCK_LIST_ITEM.packId,
        licenseId: MOCK_LIST_ITEM.licenseId,
      },
    });
    mocks.unlockPackOfflineInViewer.mockResolvedValue({
      record: { licenseId: MOCK_LIST_ITEM.licenseId },
      pack: FULL_PACK,
    });

    render(<PackViewerShellPage />);

    await waitFor(() => {
      expect(screen.getByText("بسته زیست‌شناسی سلولی")).toBeInTheDocument();
    });
    expect(screen.getByText("ناقص / نامعتبر")).toBeInTheDocument();
    expect(
      screen.getAllByRole("button", { name: "باز کردن بسته" }),
    ).toHaveLength(1);

    // Open active pack directly from list -> lands on Intro overview
    fireEvent.click(screen.getByRole("button", { name: "باز کردن بسته" }));

    await waitFor(() => {
      expect(
        screen.getByText(/بسته آموزشی یکپارچه و آفلاین آوانا/),
      ).toBeInTheDocument();
    });

    // Navigate to Lesson section
    fireEvent.click(screen.getByRole("button", { name: "درسنامه" }));
    expect(
      screen.getByText("محتوای جلسه اول درباره غشای پلاسمایی"),
    ).toBeInTheDocument();

    // Switch to Mind Map section
    fireEvent.click(screen.getByRole("button", { name: "نقشه ذهنی" }));
    expect(screen.getByTitle("نقشه ذهنی تعاملی AVANA")).toBeInTheDocument();

    // Lock clears decrypted pack from memory and returns to home
    fireEvent.click(screen.getByRole("button", { name: /قفل کردن/ }));
    await waitFor(() => {
      expect(
        screen.queryByTitle("نقشه ذهنی تعاملی AVANA"),
      ).not.toBeInTheDocument();
    });
    expect(
      screen.getByText("بسته‌های ذخیره‌شده روی این دستگاه"),
    ).toBeInTheDocument();
  });

  it("isolates pack study progress per userId, fails closed when userId is absent, and preserves legacy ownerless keys", async () => {
    const store = new Map<string, string>();
    const prevStorage = Object.getOwnPropertyDescriptor(window, "localStorage");
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
        clear: () => {
          store.clear();
        },
      },
    });
    try {
      const { loadPackStudyProgress, savePackStudyProgress } = await import(
        "../lib/protected-pack/packProgressStorage"
      );
      const packId = "pack-progress-iso-1";
      const legacyKey = `avana_pack_progress_${packId}`;
      const legacyValue = JSON.stringify({
        completedSessions: ["legacy-s1"],
        reviewedCards: [],
        masteredCards: [],
        cardMastery: {},
        quizResults: null,
        lastSection: "lesson",
        lastSessionIndex: 2,
      });
      window.localStorage.setItem(legacyKey, legacyValue);

      // Save progress for User A
      savePackStudyProgress(
        packId,
        {
          completedSessions: ["s1"],
          reviewedCards: ["c1"],
          masteredCards: ["c1"],
          cardMastery: { c1: "mastered" },
          quizResults: null,
          lastSection: "quiz",
          lastSessionIndex: 1,
        },
        "user-a",
      );

      // User A loads own progress
      expect(loadPackStudyProgress(packId, "user-a").completedSessions).toEqual([
        "s1",
      ]);
      expect(loadPackStudyProgress(packId, "user-a").lastSection).toBe("quiz");

      // User B does NOT see User A's progress or legacy key
      expect(loadPackStudyProgress(packId, "user-b").completedSessions).toEqual(
        [],
      );
      expect(loadPackStudyProgress(packId, "user-b").lastSection).toBe("intro");

      // Missing userId fails closed (neither reads legacy nor writes)
      expect(loadPackStudyProgress(packId, null).completedSessions).toEqual([]);
      savePackStudyProgress(
        packId,
        {
          completedSessions: ["anon"],
          reviewedCards: [],
          masteredCards: [],
          cardMastery: {},
          quizResults: null,
          lastSection: "flashcards",
          lastSessionIndex: 0,
        },
        null,
      );
      expect(loadPackStudyProgress(packId, null).completedSessions).toEqual([]);

      // Legacy ownerless key is preserved (not blindly deleted)
      expect(window.localStorage.getItem(legacyKey)).toBe(legacyValue);
    } finally {
      if (prevStorage) {
        Object.defineProperty(window, "localStorage", prevStorage);
      }
    }
  });
});
