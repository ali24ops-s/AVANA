import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { JSDOM } from "jsdom";
import { buildAvanaPackHtml, normalizeAvanaPackData, normalizePackLessonMarkdown, type AvanaPackRawInput } from "./pack-html-template.js";
import { markdownToSafeHtml } from "../admin/pdf-template.js";

function createSamplePack(questionCount = 8): AvanaPackRawInput {
  const questions = Array.from({ length: questionCount }, (_, idx) => ({
    id: `q-${idx + 1}`,
    question: `سؤال شماره ${idx + 1}: کدام گزینه صحیح است؟`,
    questionType: "multiple_choice" as const,
    difficulty: "medium",
    choices: [`گزینه الف ${idx + 1}`, `گزینه ب ${idx + 1}`, `گزینه ج ${idx + 1}`],
    correctAnswerText: `گزینه الف ${idx + 1}`,
    explanation: `توضیح آموزشی برای سؤال ${idx + 1}.`,
  }));

  return {
    packId: "pack-test-1",
    documentId: "doc-1",
    courseId: "course-1",
    title: "بسته آموزشی فارماکولوژی",
    courseTitle: "فارماکولوژی بالینی",
    generatedAt: "2026-12-15T00:00:00.000Z",
    lesson: {
      title: "فصل اول: اصول داروشناسی",
      sessions: [
        {
          id: "s-1",
          title: "مقدمه و فارماکوکینتیک",
          estimatedMinutes: 10,
          contentMarkdown: [
            "## جذب دارو",
            "",
            "متن آموزشی درباره **Pharmacokinetics** و جذب داروها.",
            "",
            "> [!EDUCATIONAL-TIP]",
            "> فراهمی زیستی (*Bioavailability*) در تجویز وریدی برابر با ۱۰۰٪ است.",
            "",
            "> [!COMMON-MISTAKE]",
            "> برداشت اشتباه: تمام داروها از سد خونی مغزی عبور می‌کنند.",
            ">",
            "> توضیح صحیح: فقط داروهای محلول در چربی یا دارای ناقل اختصاصی عبور می‌کنند.",
            "",
            "> [!SUPPLEMENTARY]",
            "> توضیح تکمیلی برای مطالعه عمیق‌تر.",
          ].join("\n"),
        },
        {
          id: "s-2",
          title: "توزیع و متابولیسم",
          estimatedMinutes: 12,
          contentMarkdown: "## متابولیسم کبدی\n\nمتن جلسه دوم درباره آنزیم‌های CYP450.",
        },
        {
          id: "s-3",
          title: "دفع کلیوی",
          estimatedMinutes: 8,
          contentMarkdown: "## فیلتراسیون گلومرولی\n\nمتن جلسه سوم.",
        },
      ],
    },
    quiz: {
      title: "آزمون فصل اول",
      questions,
    },
    flashcards: [
      { id: "fc-1", question: "پرسش ۱", answer: "پاسخ ۱", difficulty: "easy" },
      { id: "fc-2", question: "پرسش ۲", answer: "پاسخ ۲", difficulty: "medium" },
      { id: "fc-3", question: "پرسش ۳", answer: "پاسخ ۳", difficulty: "hard" },
      { id: "fc-4", question: "پرسش ۴", answer: "پاسخ ۴", difficulty: "medium" },
    ],
    reviewSummary: {
      title: "خلاصه مروری فصل اول",
      estimatedReadingMinutes: 6,
      overview: "مرور سریع مفاهیم فارماکوکینتیک.",
      sections: [
        {
          title: "مفاهیم پایه",
          keyPoints: ["جذب دارو به pH محیط وابسته است."],
          mechanisms: ["انتشار غیرفعال از غشای لیپیدی."],
          classifications: ["داروهای اسیدی و بازی ضعیف."],
          comparisons: [
            {
              conceptA: "تجزیه مرتبه صفر",
              conceptB: "تجزیه مرتبه اول",
              keyDifferences: "در مرتبه صفر مقدار ثابت و در مرتبه اول درصد ثابت حذف می‌شود.",
              axes: [
                { criterion: "نیمه‌عمر", valueA: "متغیر", valueB: "ثابت" },
              ],
            },
          ],
          memorizationPoints: ["فرمول کلیرانس: CL = Rate / Cp"],
          examPoints: ["تغییر pH ادرار در مسمومیت با سالیسیلات‌ها نکته پرتکرار است."],
        },
      ],
      finalTakeaways: ["همیشه نیمه‌عمر و حجم توزیع را هم‌زمان بررسی کنید."],
    },
  };
}

function mountPackDom(html: string) {
  const dom = new JSDOM(html, {
    runScripts: "dangerously",
    url: "https://avana.local/pack.html",
  });
  return dom;
}

describe("AVANA Pack HTML Template UI/UX & Educational Upgrades", () => {
  it("renders AVANA Concept C ultra-minimal callouts in pack HTML without breaking PDF callouts", () => {
    const md = "> [!KEY-POINT]\n> نکته کلیدی تستی";
    const pdfHtml = markdownToSafeHtml(md, { enableCallouts: true });
    expect(pdfHtml).toContain('class="callout callout-key-point"');

    const ultraHtml = markdownToSafeHtml(md, { enableCallouts: true, calloutVariant: "ultra" });
    expect(ultraHtml).toContain("lesson-callout callout-ultra");
    expect(ultraHtml).toContain('data-callout-type="key-point"');
    expect(ultraHtml).toContain("callout-ultra-pip");

    const html = buildAvanaPackHtml(createSamplePack());
    const dom = mountPackDom(html);
    const { document } = dom.window;

    // Navigate to lesson
    document.querySelector<HTMLButtonElement>('[data-nav="lesson"]')?.click();

    const tipCallout = document.querySelector('[data-callout-type="educational-tip"]');
    expect(tipCallout).not.toBeNull();
    expect(tipCallout?.classList.contains("callout-ultra")).toBe(true);
    expect(tipCallout?.querySelector(".callout-ultra-pip")).not.toBeNull();

    const mistakeCallout = document.querySelector('[data-callout-type="common-mistake"]');
    expect(mistakeCallout).not.toBeNull();
    expect(mistakeCallout?.textContent).toContain("✕ برداشت اشتباه:");
    expect(mistakeCallout?.textContent).toContain("✓ توضیح صحیح:");
  });

  it("renders lesson TOC closed by default with toggle next to session badge, and preserves state when toggling", () => {
    const html = buildAvanaPackHtml(createSamplePack());
    const dom = mountPackDom(html);
    const { document } = dom.window;

    document.querySelector<HTMLButtonElement>('[data-nav="lesson"]')?.click();

    // Closed by default
    const layout = document.querySelector(".lesson-layout");
    expect(layout?.classList.contains("toc-open")).toBe(false);

    // Toggle button sits in the same .lesson-article-meta row as "جلسه X از Y"
    const metaRow = document.querySelector(".lesson-article-meta");
    const toggleBtn = metaRow?.querySelector<HTMLButtonElement>("#lessonTocToggleBtn");
    expect(toggleBtn).not.toBeNull();
    expect(metaRow?.textContent).toContain("جلسه ۱ از ۳");
    expect(toggleBtn?.getAttribute("aria-expanded")).toBe("false");

    // Mark session 1 read before opening TOC
    const footerBtn = document.querySelector(".lesson-footer #toggleSessionDoneBtn") as HTMLButtonElement;
    expect(footerBtn).not.toBeNull();
    expect(footerBtn.textContent).toContain("علامت‌گذاری به عنوان مطالعه‌شده");
    footerBtn.click();

    // Open TOC — active session & read status remain intact
    toggleBtn?.click();
    expect(document.querySelector(".lesson-layout")?.classList.contains("toc-open")).toBe(true);
    expect(document.getElementById("lessonTocToggleBtn")?.getAttribute("aria-expanded")).toBe("true");
    const tocItems = document.querySelectorAll(".lesson-toc-item");
    expect(tocItems.length).toBe(3);
    expect(tocItems[0].classList.contains("active")).toBe(true);
    expect(tocItems[0].classList.contains("done")).toBe(true);
    expect(document.querySelector(".lesson-toc-course-title")?.textContent).toContain("فصل اول: اصول داروشناسی");

    // Close TOC again — read status still preserved
    document.getElementById("lessonTocToggleBtn")?.click();
    expect(document.querySelector(".lesson-layout")?.classList.contains("toc-open")).toBe(false);
    expect(document.querySelector(".lesson-footer #toggleSessionDoneBtn")?.textContent).toContain("مطالعه شد");
  });

  it("supports 3-level flashcard mastery, auto-advance, editing previous card, stats, and legacy migration", () => {
    const html = buildAvanaPackHtml(createSamplePack());
    const dom = new JSDOM(html, {
      runScripts: "dangerously",
      url: "https://avana.local/pack.html",
      beforeParse(window) {
        // Seed legacy masteredCards for fc-4 only
        window.localStorage.setItem(
          "avana_pack_progress_pack-test-1",
          JSON.stringify({
            completedSessions: [],
            reviewedCards: ["fc-4"],
            masteredCards: ["fc-4"],
            quizResults: null,
            lastSection: "flashcards",
            lastSessionIndex: 0,
          }),
        );
      },
    });
    const { document } = dom.window;

    // Initial stats: fc-4 migrated to mastered (1), others unrated (3)
    expect(document.querySelector('[data-stat="mastered"]')?.textContent).toContain("۱");
    expect(document.querySelector('[data-stat="partial"]')?.textContent).toContain("۰");
    expect(document.querySelector('[data-stat="not_mastered"]')?.textContent).toContain("۰");
    expect(document.querySelector('[data-stat="unrated"]')?.textContent).toContain("۳");

    // Flip fc-1 and mark as "عدم تسلط" -> advances to fc-2
    document.getElementById("fcFlipBox")?.click();
    document.querySelector<HTMLButtonElement>('[data-mastery="not_mastered"]')?.click();
    expect(document.body.textContent).toContain("کارت ۲ از ۴");
    expect(document.querySelector('[data-stat="not_mastered"]')?.textContent).toContain("۱");
    expect(document.querySelector('[data-stat="unrated"]')?.textContent).toContain("۲");

    // Mark fc-2 as "تسلط نسبی" -> advances to fc-3
    document.querySelector<HTMLButtonElement>('[data-mastery="partial"]')?.click();
    expect(document.body.textContent).toContain("کارت ۳ از ۴");
    expect(document.querySelector('[data-stat="partial"]')?.textContent).toContain("۱");

    // Go back to fc-2, verify saved status is shown and change it to "تسلط کامل"
    document.getElementById("fcPrevBtn")?.click();
    expect(document.body.textContent).toContain("کارت ۲ از ۴");
    expect(document.getElementById("fcCurrentStatus")?.textContent).toBe("تسلط نسبی");
    expect(document.querySelector('[data-mastery="partial"]')?.classList.contains("active")).toBe(true);

    document.querySelector<HTMLButtonElement>('[data-mastery="mastered"]')?.click();
    expect(document.querySelector('[data-stat="mastered"]')?.textContent).toContain("۲");
    expect(document.querySelector('[data-stat="partial"]')?.textContent).toContain("۰");

    // Verify localStorage persistence
    const saved = JSON.parse(dom.window.localStorage.getItem("avana_pack_progress_pack-test-1") || "{}");
    expect(saved.cardMastery["fc-1"]).toBe("not_mastered");
    expect(saved.cardMastery["fc-2"]).toBe("mastered");
    expect(saved.cardMastery["fc-4"]).toBe("mastered");
  });

  it("supports quiz setup (count clamping + random selection) and immediate feedback mode", () => {
    const html = buildAvanaPackHtml(createSamplePack(8));
    const dom = mountPackDom(html);
    const { document } = dom.window;

    document.querySelector<HTMLButtonElement>('[data-nav="quiz"]')?.click();

    // Setup phase visible
    const countInput = document.getElementById("quizCountInput") as HTMLInputElement;
    expect(countInput).not.toBeNull();
    expect(countInput.max).toBe("8");

    // Clamp > bank size to 8
    countInput.value = "50";
    countInput.dispatchEvent(new dom.window.Event("change"));
    expect((document.getElementById("quizCountInput") as HTMLInputElement).value).toBe("8");

    // Select 3 questions & immediate mode
    countInput.value = "3";
    countInput.dispatchEvent(new dom.window.Event("change"));
    document.querySelector<HTMLButtonElement>('[data-fmode="immediate"]')?.click();
    document.getElementById("quizStartBtn")?.click();

    // Active phase: 3 dots, progress "سؤال ۱ از ۳"
    expect(document.querySelectorAll(".quiz-dot").length).toBe(3);
    expect(document.querySelector(".quiz-progress-head")?.textContent).toContain("سؤال ۱ از ۳");

    // Select first choice and submit answer
    const firstChoice = document.querySelector<HTMLButtonElement>("[data-choice]");
    firstChoice?.click();
    document.getElementById("quizCheckBtn")?.click();

    // Immediate feedback shown
    const feedback = document.querySelector(".quiz-feedback-box");
    expect(feedback).not.toBeNull();
    expect(feedback?.textContent).toContain("پاسخ صحیح:");
    expect(feedback?.textContent).toContain("توضیح آموزشی برای سؤال");
  });

  it("hides answers during end-of-exam mode and reveals full review on completion", () => {
    const html = buildAvanaPackHtml(createSamplePack(6));
    const dom = mountPackDom(html);
    const { document } = dom.window;

    document.querySelector<HTMLButtonElement>('[data-nav="quiz"]')?.click();

    const countInput = document.getElementById("quizCountInput") as HTMLInputElement;
    countInput.value = "2";
    countInput.dispatchEvent(new dom.window.Event("change"));

    document.querySelector<HTMLButtonElement>('[data-fmode="end"]')?.click();
    document.getElementById("quizStartBtn")?.click();

    // Answer Q1 — no feedback box should appear
    document.querySelector<HTMLButtonElement>("[data-choice]")?.click();
    expect(document.querySelector(".quiz-feedback-box")).toBeNull();

    // Go to Q2 and answer
    document.getElementById("quizNextBtn")?.click();
    document.querySelector<HTMLButtonElement>("[data-choice]")?.click();
    expect(document.querySelector(".quiz-feedback-box")).toBeNull();

    // Finish exam
    document.getElementById("quizFinishBtn")?.click();

    // Results page shows score and 2 review cards with explanations
    expect(document.body.textContent).toContain("نتیجه آزمون:");
    expect(document.querySelectorAll(".quiz-feedback-box").length).toBe(2);
    expect(document.body.textContent).toContain("توضیح آموزشی برای سؤال");
  });

  it("renders review summary with spacious summary-shell, summary-section, and styled blocks", () => {
    const html = buildAvanaPackHtml(createSamplePack());
    const dom = mountPackDom(html);
    const { document } = dom.window;

    document.querySelector<HTMLButtonElement>('[data-nav="review_summary"]')?.click();

    expect(document.querySelector(".summary-shell")).not.toBeNull();
    expect(document.querySelector(".summary-hero-card")).not.toBeNull();
    expect(document.querySelector(".summary-section")).not.toBeNull();
    expect(document.querySelector(".summary-block.is-exam")).not.toBeNull();
    expect(document.querySelector(".summary-block.is-memory")).not.toBeNull();
    expect(html).toContain("max-width: 1320px");
    expect(html).toContain("max-width: 1120px");
    expect(html).toContain("padding: 30px 38px");
  });

  it("handles real newlines, escaped \\\\n, markdown ---, corrupted ---n, scientific hyphens, and intentional ---n safely", () => {
    const realisticLessonMarkdown = [
      "پاراگراف اول با شکست خط واقعی\nادامه همان پاراگراف و جداکننده واقعی:",
      "",
      "---",
      "",
      "پاراگراف دوم با رشته Escape شده:\\n\\n---\\n\\nادامه پس از جداکننده.",
      "",
      "---n",
      "",
      "---n### تیتر چسبیده به جداکننده خراب",
      "",
      "---nمتن فارسی چسبیده به جداکننده خراب.",
      "",
      "حلال‌های آلی مانند n-hexane و p-nitrophenyl و گیرنده α-1 بدون تغییر می‌مانند.",
      "",
      "کد خطی `---n` و شناسه `---node` و فرمول $x---n$ نباید تغییر کنند.",
      "",
      "```bash",
      "echo ---n",
      "```",
    ].join("\n");

    const normalized = normalizePackLessonMarkdown(realisticLessonMarkdown);
    expect(normalized).toContain("n-hexane");
    expect(normalized).toContain("`---n`");
    expect(normalized).toContain("$x---n$");
    expect(normalized).toContain("echo ---n");

    const pack = createSamplePack();
    pack.lesson = {
      title: "فصل تست جداکننده‌ها",
      sessions: [
        {
          id: "s-norm",
          title: "جلسه بررسی ---n",
          contentMarkdown: realisticLessonMarkdown,
          estimatedMinutes: 5,
        },
      ],
    };

    const html = buildAvanaPackHtml(pack);
    const dom = mountPackDom(html);
    const { document } = dom.window;

    document.querySelector<HTMLButtonElement>('[data-nav="lesson"]')?.click();
    const article = document.querySelector(".lesson-article-card article.rich-content");
    expect(article).not.toBeNull();

    // Corrupted ---n dividers should become <hr> (3 non-heading-adjacent dividers), not raw ---n prose
    expect(article?.querySelectorAll("hr").length).toBe(3);
    expect(article?.querySelector("h3")?.textContent).toContain("تیتر چسبیده به جداکننده خراب");

    // Scientific hyphens and intentional ---n in code/math must remain intact
    expect(article?.textContent).toContain("n-hexane");
    expect(article?.textContent).toContain("p-nitrophenyl");
    expect(article?.querySelector("code")?.textContent).toContain("---n");
    expect(article?.querySelector("pre")?.textContent).toContain("echo ---n");

    // No prose paragraph should contain raw ---n
    const paragraphs = Array.from(article?.querySelectorAll("p") || []);
    for (const p of paragraphs) {
      if (!p.querySelector("code") && !p.querySelector(".katex")) {
        expect(p.textContent).not.toContain("---n");
      }
    }
  });

  it("strips invalid ASCII control characters across all Pack text sections while preserving tabs, code, math, entities, and bilingual punctuation", () => {
    const pack = createSamplePack(1);
    pack.lesson = {
      title: "ممیزی کاراکترها و محتوای علمی",
      sessions: [
        {
          id: "s-audit",
          title: "جلسه ممیزی",
          contentMarkdown: [
            "داروی Aspirin (ASA) با دوز\t100 mg (معادل ۱۰٪) و محلول A &amp; B با pH &lt; 7 و فاصله&nbsp;نشکن.",
            "",
            "متن\u0000 دارای\u0007 کاراکتر\u001F کنترلی نامعتبر.",
            "",
            "Entity دوبار کدشده بدون دست‌کاری: A &amp;amp; B و فرمول شیمیایی $\\ce{H2O}$ و ترکیب 2,4-Dinitrophenol.",
            "",
            "شناسه عمدی `---node` و کد خطی `---n\u0007` و بلوک کد:",
            "",
            "```txt",
            "tab\there ---node",
            "```",
          ].join("\n"),
        },
      ],
    };
    pack.flashcards = [
      {
        id: "fc-ctrl",
        question: "پرسش\u0007 درباره Aspirin (ASA)",
        answer: "پاسخ\u001F با p-aminophenol",
        explanation: "توضیح\u0000 علمی",
        difficulty: "medium",
      },
    ];
    pack.quiz = {
      title: "آزمون ممیزی",
      questions: [
        {
          id: "q-ctrl",
          question: "سؤال\u0007 درباره n-hexane؟",
          questionType: "multiple_choice",
          choices: ["گزینه\u0007 اول", "گزینه دوم"],
          correctAnswerText: "گزینه دوم",
          explanation: "توضیح\u001F آزمون",
        },
      ],
    };
    pack.reviewSummary = {
      title: "خلاصه ممیزی",
      estimatedReadingMinutes: 3,
      overview: "مرور\u0007 کلی",
      sections: [
        {
          title: "بخش ممیزی",
          keyPoints: ["نکته\u0007 کلیدی"],
          mechanisms: ["مکانیسم\u001F"],
          classifications: ["دسته\u0000"],
          comparisons: ["مقایسه\u0007 متنی"],
          memorizationPoints: ["حفظی\u0007"],
          examPoints: ["امتحانی\u001F"],
        },
      ],
      finalTakeaways: ["جمع‌بندی\u0007"],
    };

    const html = buildAvanaPackHtml(pack);
    const dom = mountPackDom(html);
    const { document } = dom.window;

    // 1. Lesson HTML checks
    document.querySelector<HTMLButtonElement>('[data-nav="lesson"]')?.click();
    const lessonArticle = document.querySelector(".lesson-article-card article.rich-content");
    const lessonText = lessonArticle?.textContent || "";
    expect(lessonText).toContain("Aspirin (ASA)");
    expect(lessonText).toContain("A & B");
    expect(lessonText).toContain("pH < 7");
    expect(lessonText).toContain("A &amp; B"); // double-escaped preserved, not blindly decoded
    expect(lessonText).toContain("2,4-Dinitrophenol");
    expect(lessonText).toContain("---node");
    expect(lessonText).toContain("متن دارای کاراکتر کنترلی نامعتبر.");
    expect(lessonText).not.toContain("\u0000");
    expect(lessonText).not.toContain("\u001F");
    expect(lessonArticle?.querySelector("pre")?.textContent).toContain("tab\there ---node");

    // 2. Flashcard HTML checks
    document.querySelector<HTMLButtonElement>('[data-nav="flashcards"]')?.click();
    const fcText = document.querySelector(".fc-stage")?.textContent || "";
    expect(fcText).toContain("پرسش درباره Aspirin (ASA)");
    expect(fcText).toContain("پاسخ با p-aminophenol");
    expect(fcText).toContain("توضیح علمی");
    expect(fcText).not.toContain("\u0007");
    expect(fcText).not.toContain("\u001F");

    // 3. Quiz HTML checks (immediate mode)
    document.querySelector<HTMLButtonElement>('[data-nav="quiz"]')?.click();
    document.getElementById("quizStartBtn")?.click();
    const quizText = document.querySelector(".quiz-shell")?.textContent || "";
    expect(quizText).toContain("سؤال درباره n-hexane؟");
    expect(quizText).toContain("گزینه اول");
    expect(quizText).not.toContain("\u0007");

    // 4. Review Summary HTML checks
    document.querySelector<HTMLButtonElement>('[data-nav="review_summary"]')?.click();
    const summaryText = document.querySelector(".summary-shell")?.textContent || "";
    expect(summaryText).toContain("مرور کلی");
    expect(summaryText).toContain("نکته کلیدی");
    expect(summaryText).toContain("مقایسه متنی");
    expect(summaryText).toContain("جمع‌بندی");
    expect(summaryText).not.toContain("\u0007");
    expect(summaryText).not.toContain("\u001F");
  });

  it("intersects stored progress with current pack IDs and ignores stale or legacy quiz results without wiping localStorage", () => {
    const v2Pack = createSamplePack(2); // sessions: s-1, s-2, s-3; cards: fc-1..fc-4; quiz: q-1, q-2
    const html = buildAvanaPackHtml(v2Pack);
    const storageKey = `avana_pack_progress_${v2Pack.packId}`;

    // Case 1: Stale session/card IDs + legacy quizResults without quizBankSignature
    const legacyProgress = {
      completedSessions: ["s-1", "deleted-old-session-99"],
      reviewedCards: ["fc-1", "deleted-old-card-99"],
      masteredCards: ["fc-1", "deleted-old-card-99"],
      cardMastery: { "fc-1": "mastered", "deleted-old-card-99": "mastered" },
      quizResults: {
        correct: 10,
        total: 10,
        percent: 100,
        completedAt: "2026-12-01T00:00:00.000Z",
      },
      lastSection: "intro",
      lastSessionIndex: 0,
    };

    const dom1 = new JSDOM(html, {
      runScripts: "dangerously",
      url: "https://example.test/pack.html",
      beforeParse(win) {
        win.localStorage.setItem(storageKey, JSON.stringify(legacyProgress));
      },
    });
    const intro1 = dom1.window.document.getElementById("packMain")?.textContent || "";
    // Total = 3 sessions + 4 cards + 1 quiz = 8; Valid done = 1 session (s-1) + 1 card (fc-1) + 0 quiz = 2 => 25%
    expect(intro1).toContain("پیشرفت مطالعه: ۲۵٪");
    expect(intro1).not.toContain("بهترین نمره آزمون");
    // Raw localStorage untouched (not wiped on read)
    const rawAfter = JSON.parse(dom1.window.localStorage.getItem(storageKey) || "{}");
    expect(rawAfter.completedSessions).toContain("deleted-old-session-99");
    expect(rawAfter.quizResults?.percent).toBe(100);

    // Case 2: Mismatched quizBankSignature (quiz changed in v2) is ignored
    const mismatchedProgress = {
      ...legacyProgress,
      quizResults: {
        correct: 2,
        total: 2,
        percent: 100,
        completedAt: "2026-12-10T00:00:00.000Z",
        quizBankSignature: "q-old-1|q-old-2",
        questionIds: ["q-old-1", "q-old-2"],
      },
    };
    const dom2 = new JSDOM(html, {
      runScripts: "dangerously",
      url: "https://example.test/pack.html",
      beforeParse(win) {
        win.localStorage.setItem(storageKey, JSON.stringify(mismatchedProgress));
      },
    });
    const intro2 = dom2.window.document.getElementById("packMain")?.textContent || "";
    expect(intro2).toContain("پیشرفت مطالعه: ۲۵٪");
    expect(intro2).not.toContain("بهترین نمره آزمون");

    // Case 3: Matching v2 content-based SHA-256 quizBankSignature IS counted & displayed (3 / 8 => 38%)
    const normalizedV2 = normalizeAvanaPackData(v2Pack);
    const canonicalV2 = normalizedV2
      .quiz!.questions.map((q) =>
        JSON.stringify([
          String(q.id),
          String(q.questionType),
          String(q.questionHtml),
          q.choicesHtml.map((ch) => [String(ch.text), String(ch.html)]),
          String(q.correctAnswerText),
        ]),
      )
      .sort()
      .join("\n");
    const expectedV2Sig = `v2:${createHash("sha256").update(canonicalV2, "utf8").digest("hex")}`;

    const matchingProgress = {
      ...legacyProgress,
      quizResults: {
        correct: 1,
        total: 2,
        percent: 50,
        completedAt: "2026-12-20T00:00:00.000Z",
        quizBankSignature: expectedV2Sig,
        questionIds: ["q-1", "q-2"],
      },
    };
    const dom3 = new JSDOM(html, {
      runScripts: "dangerously",
      url: "https://example.test/pack.html",
      beforeParse(win) {
        win.localStorage.setItem(storageKey, JSON.stringify(matchingProgress));
      },
    });
    const intro3 = dom3.window.document.getElementById("packMain")?.textContent || "";
    expect(intro3).toContain("پیشرفت مطالعه: ۳۸٪");
    expect(intro3).toContain("بهترین نمره آزمون: ۵۰٪");
  });

  it("produces matching client SHA-256 quizBankSignature on reorder and different signatures on content edits", () => {
    const getClientSignature = (packInput: AvanaPackRawInput): string => {
      const html = buildAvanaPackHtml(packInput);
      const storageKey = `avana_pack_progress_${packInput.packId}`;
      const dom = new JSDOM(html, {
        runScripts: "dangerously",
        url: "https://example.test/pack.html",
      });
      const { document, localStorage } = dom.window;
      document.querySelector<HTMLButtonElement>('[data-nav="quiz"]')?.click();
      document.querySelector<HTMLButtonElement>('[data-fmode="end"]')?.click();
      document.getElementById("quizStartBtn")?.click();
      // Finish quiz (all unanswered => requires confirmation before saving quizResults)
      document.getElementById("quizFinishBtn")?.click();
      document.getElementById("quizConfirmFinishBtn")?.click();
      const saved = JSON.parse(localStorage.getItem(storageKey) || "{}");
      expect(typeof saved.quizResults?.quizBankSignature).toBe("string");
      expect(saved.quizResults.quizBankSignature).toMatch(/^v2:[0-9a-f]{64}$/);
      return saved.quizResults.quizBankSignature as string;
    };

    const basePack = createSamplePack(2);
    const baseSig = getClientSignature(basePack);

    // Cross-verify pure-JS UTF-8 SHA-256 matches Node crypto SHA-256
    const norm = normalizeAvanaPackData(basePack);
    const canonical = norm
      .quiz!.questions.map((q) =>
        JSON.stringify([
          String(q.id),
          String(q.questionType),
          String(q.questionHtml),
          q.choicesHtml.map((ch) => [String(ch.text), String(ch.html)]),
          String(q.correctAnswerText),
        ]),
      )
      .sort()
      .join("\n");
    expect(baseSig).toBe(`v2:${createHash("sha256").update(canonical, "utf8").digest("hex")}`);

    // 1. Reorder questions -> IDENTICAL signature
    const reordered: AvanaPackRawInput = {
      ...basePack,
      quiz: {
        ...basePack.quiz!,
        questions: [...basePack.quiz!.questions].reverse(),
      },
    };
    expect(getClientSignature(reordered)).toBe(baseSig);

    // 2. Edit question text (same ID) -> DIFFERENT signature
    const editedText: AvanaPackRawInput = {
      ...basePack,
      quiz: {
        ...basePack.quiz!,
        questions: basePack.quiz!.questions.map((q, i) =>
          i === 0 ? { ...q, question: `${q.question} (ویرایش‌شده)` } : q,
        ),
      },
    };
    expect(getClientSignature(editedText)).not.toBe(baseSig);

    // 3. Edit choices (same ID) -> DIFFERENT signature
    const editedChoices: AvanaPackRawInput = {
      ...basePack,
      quiz: {
        ...basePack.quiz!,
        questions: basePack.quiz!.questions.map((q, i) =>
          i === 0 ? { ...q, choices: ["گزینه جدید ۱", "گزینه جدید ۲", "گزینه جدید ۳"] } : q,
        ),
      },
    };
    expect(getClientSignature(editedChoices)).not.toBe(baseSig);

    // 4. Edit correctAnswerText (same ID) -> DIFFERENT signature
    const editedAnswer: AvanaPackRawInput = {
      ...basePack,
      quiz: {
        ...basePack.quiz!,
        questions: basePack.quiz!.questions.map((q, i) =>
          i === 0 ? { ...q, correctAnswerText: q.choices[1] } : q,
        ),
      },
    };
    expect(getClientSignature(editedAnswer)).not.toBe(baseSig);

    // 5. Edit questionType (same ID) -> DIFFERENT signature
    const editedType: AvanaPackRawInput = {
      ...basePack,
      quiz: {
        ...basePack.quiz!,
        questions: basePack.quiz!.questions.map((q, i) =>
          i === 0 ? { ...q, questionType: "true_false", choices: ["صحیح", "غلط"], correctAnswerText: "صحیح" } : q,
        ),
      },
    };
    expect(getClientSignature(editedType)).not.toBe(baseSig);

    // 6. Legacy ID-only signature stored in localStorage is rejected without deleting raw record
    const legacyIdOnlyProgress = {
      completedSessions: [],
      reviewedCards: [],
      masteredCards: [],
      cardMastery: {},
      quizResults: {
        correct: 2,
        total: 2,
        percent: 100,
        completedAt: "2026-12-01T00:00:00.000Z",
        quizBankSignature: "q-1|q-2",
      },
    };
    const key = `avana_pack_progress_${basePack.packId}`;
    const legacyDom = new JSDOM(buildAvanaPackHtml(basePack), {
      runScripts: "dangerously",
      url: "https://example.test/pack.html",
      beforeParse(win) {
        win.localStorage.setItem(key, JSON.stringify(legacyIdOnlyProgress));
      },
    });
    expect(legacyDom.window.document.getElementById("packMain")?.textContent || "").not.toContain("بهترین نمره آزمون");
    expect(JSON.parse(legacyDom.window.localStorage.getItem(key) || "{}").quizResults?.quizBankSignature).toBe("q-1|q-2");
  });

  it("styles chemical cards with LTR isolation, preserves safe raster data:image URIs, and blocks unsafe data URIs in markdownToSafeHtml", () => {
    const html = buildAvanaPackHtml(createSamplePack(2));
    expect(html).toContain(".rich-content .academic-chem-card");
    expect(html).toContain(".rich-content .chem-smiles-badge");
    expect(html).toContain(".rich-content .content-img");

    const md = [
      "![png](data:image/png;base64,iVBORw0KGgo=)",
      "![jpeg](data:image/jpeg;base64,/9j/4AAQ)",
      "![svg](data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+)",
      "![html](data:text/html,<script>alert(1)</script>)",
      "![bad](data:image/png;utf8,<script>alert(2)</script>)",
      "[badlink](data:image/png;base64,iVBORw0KGgo=)",
    ].join("\n\n");
    const rendered = markdownToSafeHtml(md, { enableCallouts: false });
    expect(rendered).toContain("data:image/png;base64,iVBORw0KGgo=");
    expect(rendered).toContain("data:image/jpeg;base64,/9j/4AAQ");
    expect(rendered).not.toContain("data:image/svg+xml");
    expect(rendered).not.toContain("data:text/html");
    expect(rendered).not.toContain("utf8");
    expect(rendered).not.toContain('href="data:');
  });

  it("requires confirmation before finishing end-of-exam quiz when unanswered questions remain", () => {
    const html = buildAvanaPackHtml(createSamplePack(3));
    const dom = mountPackDom(html);
    const { document } = dom.window;

    document.querySelector<HTMLButtonElement>('[data-nav="quiz"]')?.click();
    document.querySelector<HTMLButtonElement>('[data-fmode="end"]')?.click();
    document.getElementById("quizStartBtn")?.click();

    // Unanswered = 3 -> click finish should show confirmation dialog instead of results
    document.getElementById("quizFinishBtn")?.click();
    const dlg = document.querySelector('[role="alertdialog"]');
    expect(dlg).not.toBeNull();
    expect(dlg?.textContent).toContain("۳");

    // Cancel returns to active quiz & restores focus
    document.getElementById("quizCancelFinishBtn")?.click();
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(document.activeElement?.id).toBe("quizFinishBtn");
    expect(document.querySelectorAll(".quiz-dot").length).toBe(3);

    // Re-trigger -> focus moves into dialog -> Escape closes & restores focus
    document.getElementById("quizFinishBtn")?.click();
    expect(document.activeElement?.id).toBe("quizCancelFinishBtn");
    document.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(document.activeElement?.id).toBe("quizFinishBtn");

    // Re-trigger and confirm -> enters results
    document.getElementById("quizFinishBtn")?.click();
    document.getElementById("quizConfirmFinishBtn")?.click();
    expect(document.body.textContent).toContain("نتیجه آزمون");
  });

  it("renders chemical SMILES label with dir=ltr and wraps subtitle segments in bdi", () => {
    const chemHtml = markdownToSafeHtml(
      '```chemical\n{"compoundName":"Aspirin","smiles":"CC(=O)O"}\n```',
      { enableCallouts: false },
    );
    expect(chemHtml).toContain('class="chem-label" dir="ltr">SMILES:</span>');

    const packHtml = buildAvanaPackHtml(createSamplePack(2));
    expect(packHtml).toContain("<bdi>تولید:");
  });
});
