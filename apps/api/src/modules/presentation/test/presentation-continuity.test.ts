import { describe, it, expect } from "vitest";
import {
  PresentationPromptBuilder,
  SPEAKER_GENERATION_PROMPT_VERSION,
  calculateSlideTargetDuration,
} from "../presentation-prompt-builder.js";
import type { SlideReferenceContextSnapshot } from "@avana/domain";

describe("Presentation Speech Continuity & Bounded Context", () => {
  const emptySnapshot: SlideReferenceContextSnapshot = {
    status: "valid_empty",
    chunks: [],
    totalChunks: 0,
    referenceIds: [],
  };

  const dummySlide = {
    slideIndex: 1,
    title: "مقدمه بر نارسایی قلبی و پاتوفیزیولوژی",
    rawText: "تعریف نارسایی قلبی\nشیوع بیماری\nدسته‌بندی بالینی NYHA",
    speakerNotes: "با نام خدا شروع شود",
    visualSummary: null,
  };

  const projectContext = {
    title: "مدیریت جامع نارسایی قلبی در بالین",
    academicLevel: "advanced" as const,
    tone: "formal_scientific" as const,
    elaborationDepth: "balanced" as const,
    targetDurationMinutes: 30,
    totalSlides: 15,
  };

  it("Slide 1 (First Slide): enables concise greeting and topic introduction", () => {
    const { userPrompt, promptVersion } = PresentationPromptBuilder.buildSpeakerPrompt({
      slide: dummySlide,
      project: projectContext,
      snapshot: emptySnapshot,
      allSlidesOutline: [
        { slideIndex: 1, title: "مقدمه بر نارسایی قلبی" },
        { slideIndex: 2, title: "اتیولوژی و ریسک‌فاکتورها" },
        { slideIndex: 15, title: "جمع‌بندی و نتیجه‌گیری" },
      ],
    });

    expect(promptVersion).toBe(SPEAKER_GENERATION_PROMPT_VERSION);
    expect(userPrompt).toContain("[Position: FIRST / OPENING]");
    expect(userPrompt).toContain("شروع: در صورت تناسب با لحن، با سلام و خوشامدگویی رسمی و کوتاه به مخاطبان آغاز کنید");
    expect(userPrompt).toContain("موضوع اصلی ارائه («مدیریت جامع نارسایی قلبی در بالین») و هدف کلی تدریس را در ابتدای کلام معرفی نمایید");
    expect(userPrompt).not.toContain("ممنوعیت اکید سلام");
  });

  it("Slide 2..14 (Middle Slides): strictly forbids greetings, lecturer re-intro, and clichés", () => {
    const middleSlide = {
      ...dummySlide,
      slideIndex: 5,
      title: "درمان‌های دارویی خط اول نارسایی قلبی",
      rawText: "مهارکننده‌های SGLT2\nبتابلوکرها\nآنتاگونیست‌های گیرنده آلدوسترون",
    };

    const { userPrompt } = PresentationPromptBuilder.buildSpeakerPrompt({
      slide: middleSlide,
      project: projectContext,
      snapshot: emptySnapshot,
      previousSlideSummary: "اسلاید ۴: مهارکننده‌های ACE و ARNI در بهبود پیش‌آگهی بیماران HFrEF",
      coveredKeyConcepts: ["تعریف NYHA", "کاهش کسر تخلیه‌ای EF", "مهارکننده‌های RAAS"],
      nextSlideTitle: "روش‌های پایش دوز دارو و عوارض جانبی",
      allSlidesOutline: [
        { slideIndex: 1, title: "مقدمه" },
        { slideIndex: 4, title: "مهارکننده‌های ACE و ARNI" },
        { slideIndex: 5, title: "درمان‌های دارویی خط اول" },
        { slideIndex: 6, title: "پایش دوز دارو" },
      ],
    });

    expect(userPrompt).toContain("[Position: MIDDLE / CONTINUATION]");
    expect(userPrompt).toContain("ممنوعیت اکید سلام: هرگز مجدداً با سلام («سلام»، «درود»، «عرض ادب»، «خوش آمدید») شروع نکنید");
    expect(userPrompt).toContain("ممنوعیت معرفی مجدد: نام خود، نام مدرس، یا معرفی تکراری موضوع را ابداً بازگو نکنید");
    expect(userPrompt).toContain("پرهیز از عبارات تکراری و کلیشه‌ای: از تکرار فرمول‌های قالبی مانند «در ادامه به بررسی...» یا «حال می‌پردازیم به...» در همه اسلایدها اکیداً اجتناب کنید");
    expect(userPrompt).toContain("Previous Slide Context: اسلاید ۴: مهارکننده‌های ACE و ARNI");
    expect(userPrompt).toContain("Next Slide Topic (weave a natural verbal transition at the end of speechText): روش‌های پایش دوز دارو و عوارض جانبی");
    expect(userPrompt).toContain("Preceding Concepts Already Covered (DO NOT REPEAT DEFINITIONS): تعریف NYHA | کاهش کسر تخلیه‌ای EF | مهارکننده‌های RAAS");
  });

  it("Slide 15 (Final Slide): provides overarching synthesis and polite closing", () => {
    const finalSlide = {
      ...dummySlide,
      slideIndex: 15,
      title: "جمع‌بندی، نکات کلیدی و نتیجه‌گیری",
      rawText: "مرور نکات بالینی مهم\nتوصیه‌های آینده‌پژوهانه",
    };

    const { userPrompt } = PresentationPromptBuilder.buildSpeakerPrompt({
      slide: finalSlide,
      project: projectContext,
      snapshot: emptySnapshot,
      previousSlideSummary: "اسلاید ۱۴: افق‌های جدید در درمان دارویی نارسایی قلبی",
      nextSlideTitle: "اسلاید فرضی بعدی",
      allSlidesOutline: [
        { slideIndex: 1, title: "مقدمه" },
        { slideIndex: 15, title: "جمع‌بندی و نتیجه‌گیری" },
      ],
    });

    expect(userPrompt).toContain("[Position: FINAL / CONCLUDING]");
    expect(userPrompt).toContain("ممنوعیت سلام یا شروع جدید: هرگز با سلام یا طرح مبحث جدید آغاز نکنید");
    expect(userPrompt).toContain("پیام کلیدی، دستاوردها و نتیجه‌گیری نهایی کل مباحث تدریس‌شده را به شکل منسجم و اثرگذار جمع‌بندی کنید");
    expect(userPrompt).toContain("تشکر موقر از توجه مخاطبان و در صورت تناسب، دعوت به پرسش و پاسخ، سخنرانی را پایان دهید");
    expect(userPrompt).toContain("هیچ انتقال مصنوعی به اسلاید بعدی تولید نکنید");
    expect(userPrompt).not.toContain("Next Slide Topic");
  });

  it("Bounded Context: enforces strict truncation on previous slide speech and concepts to avoid token ballooning", () => {
    const veryLongPreviousExcerpt = "الف".repeat(1500);
    const manyConcepts = Array.from({ length: 30 }, (_, i) => `مفهوم کلیدی شماره ${i + 1}`);

    const middleSlide = {
      ...dummySlide,
      slideIndex: 8,
      title: "تست کنترل حجم کانتکست ورودی",
    };

    const { userPrompt } = PresentationPromptBuilder.buildSpeakerPrompt({
      slide: middleSlide,
      project: { ...projectContext, totalSlides: 20 },
      snapshot: emptySnapshot,
      previousSlideSummary: veryLongPreviousExcerpt,
      coveredKeyConcepts: manyConcepts,
    });

    // The raw 1500-char string is truncated to 350 chars with '...'
    expect(userPrompt).not.toContain(veryLongPreviousExcerpt);
    expect(userPrompt).toContain(veryLongPreviousExcerpt.slice(0, 350) + "...");

    // Verify concepts are limited to top 6
    expect(userPrompt).toContain("مفهوم کلیدی شماره 1");
    expect(userPrompt).toContain("مفهوم کلیدی شماره 6");
    expect(userPrompt).not.toContain("مفهوم کلیدی شماره 10");
  });

  describe("Dynamic Slide Timing Allocation & Academic Level Directives", () => {
    const sumAllocated = (minutes: number, totalSlides: number, lengths?: number[]) => {
      const outline = Array.from({ length: totalSlides }, (_, idx) => ({
        slideIndex: idx + 1,
        title: `اسلاید ${idx + 1}`,
        contentLength: lengths ? lengths[idx] : idx === 0 || idx === totalSlides - 1 ? 60 : 150,
      }));
      const allocations = outline.map((s) =>
        calculateSlideTargetDuration({
          targetDurationMinutes: minutes,
          totalSlides,
          slideIndex: s.slideIndex,
          slideContentLength: s.contentLength,
          allSlidesOutline: outline,
        }),
      );
      const sumSeconds = allocations.reduce((acc, a) => acc + a.targetSeconds, 0);
      return { allocations, sumSeconds };
    };

    it("preserves exact targetDurationMinutes * 60 across all boundary decks (5m/3s, 5m/30s, 30m/3s, 30m/20s)", () => {
      // 5 min, 3 slides => exactly 300s
      const case1 = sumAllocated(5, 3);
      expect(case1.sumSeconds).toBe(300);

      // 5 min, 30 slides => exactly 300s and flagged as tight schedule
      const case2 = sumAllocated(5, 30);
      expect(case2.sumSeconds).toBe(300);
      expect(case2.allocations[0].isTightSchedule).toBe(true);

      // 30 min, 3 slides => exactly 1800s
      const case3 = sumAllocated(30, 3);
      expect(case3.sumSeconds).toBe(1800);
      expect(case3.allocations[1].targetSeconds).toBeGreaterThan(case3.allocations[0].targetSeconds);

      // 30 min, 20 slides => exactly 1800s
      const case4 = sumAllocated(30, 20);
      expect(case4.sumSeconds).toBe(1800);
      expect(case4.allocations[0].isTightSchedule).toBe(false);
    });

    it("gives dense body slides more time than sparse slides and opening/closing less than body while keeping exact sum", () => {
      const outline = [
        { slideIndex: 1, title: "مقدمه", contentLength: 50 },
        { slideIndex: 2, title: "اسلاید کم‌متن", contentLength: 40 },
        { slideIndex: 3, title: "اسلاید پرمحتوا", contentLength: 450 },
        { slideIndex: 4, title: "جمع‌بندی", contentLength: 60 },
      ];

      const allocs = outline.map((s) =>
        calculateSlideTargetDuration({
          targetDurationMinutes: 10,
          totalSlides: 4,
          slideIndex: s.slideIndex,
          slideContentLength: s.contentLength,
          allSlidesOutline: outline,
        }),
      );

      expect(allocs.reduce((acc, a) => acc + a.targetSeconds, 0)).toBe(600);
      expect(allocs[2].targetSeconds).toBeGreaterThan(allocs[1].targetSeconds);
      expect(allocs[2].targetWordCount).toBeGreaterThan(allocs[1].targetWordCount);
      expect(allocs[0].targetSeconds).toBeLessThan(allocs[2].targetSeconds);
      expect(allocs[3].targetSeconds).toBeLessThan(allocs[2].targetSeconds);
    });

    it("includes tailored pedagogical instructions for introductory, intermediate, and advanced levels", () => {
      const introPrompt = PresentationPromptBuilder.buildSpeakerPrompt({
        slide: dummySlide,
        project: { ...projectContext, academicLevel: "introductory" },
        snapshot: emptySnapshot,
      }).userPrompt;

      const interPrompt = PresentationPromptBuilder.buildSpeakerPrompt({
        slide: dummySlide,
        project: { ...projectContext, academicLevel: "intermediate" },
        snapshot: emptySnapshot,
      }).userPrompt;

      const advPrompt = PresentationPromptBuilder.buildSpeakerPrompt({
        slide: dummySlide,
        project: { ...projectContext, academicLevel: "advanced" },
        snapshot: emptySnapshot,
      }).userPrompt;

      expect(introPrompt).toContain("سطح علمی مخاطبان (مقدماتی)");
      expect(introPrompt).toContain("اصطلاحات تخصصی");
      expect(interPrompt).toContain("سطح علمی مخاطبان (متوسط دانشگاهی)");
      expect(advPrompt).toContain("سطح علمی مخاطبان (پیشرفته)");
      expect(advPrompt).toContain("جزئیات علمی دقیق");
    });
  });
});
