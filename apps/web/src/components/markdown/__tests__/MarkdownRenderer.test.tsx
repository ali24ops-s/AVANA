import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MarkdownRenderer, RichContent, normalizeRichContent } from "../MarkdownRenderer.js";
import { normalizeEducationalContent } from "@avana/domain";

describe("RichContent & MarkdownRenderer Math & Markdown Suite", () => {
  it("renders basic Markdown elements (headings, bold, lists)", () => {
    const markdown = `# عنوان اصلی\n\nمتن با فرمت **پررنگ** و *ایتالیک*.\n\n- مورد ۱\n- مورد ۲`;
    const { container } = render(<RichContent content={markdown} />);

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("عنوان اصلی");
    expect(screen.getByText("پررنگ")).toBeInTheDocument();
    expect(screen.getByText("مورد ۱")).toBeInTheDocument();
    expect(container.querySelector("ul")).toBeInTheDocument();
  });

  it("renders inline math ($T_4$ and $T_3$) using KaTeX without raw dollar signs", () => {
    const text = "نسبت $T_4$ به $T_3$ در تیروگلوبولین حدود ۵ به ۱ است.";
    const { container } = render(<RichContent content={text} />);

    // Must not contain raw unparsed $T_4$ or $T_3$ in text
    expect(container.textContent).not.toContain("$T_4$");
    expect(container.textContent).not.toContain("$T_3$");

    // KaTeX spans must be rendered
    const katexElements = container.querySelectorAll(".katex");
    expect(katexElements.length).toBe(2);
  });

  it("renders superscript ($Ca^{2+}$) and subscript ($H_2O$)", () => {
    const text = "غلظت یون $Ca^{2+}$ و مولکول $H_2O$ در سلول مهم است.";
    const { container } = render(<RichContent content={text} />);

    expect(container.textContent).not.toContain("$Ca^{2+}$");
    expect(container.textContent).not.toContain("$H_2O$");
    expect(container.querySelectorAll(".katex").length).toBe(2);
  });

  it("renders Greek letters ($\\alpha_1$ and $\\beta_1$)", () => {
    const text = "گیرنده $\\beta_1$ و $\\alpha_1$ در تنظیم فشار خون نقش دارند.";
    const { container } = render(<RichContent content={text} />);

    expect(container.textContent).not.toContain("$\\beta_1$");
    expect(container.textContent).not.toContain("$\\alpha_1$");
    expect(container.querySelectorAll(".katex").length).toBe(2);
  });

  it("renders fractions in inline and block math ($\frac{CL}{V_d}$ and $$\\frac{CL}{V_d}$$)", () => {
    const text = "کسر خطی $\\frac{CL}{V_d}$ و فرمول بلوکی:\n\n$$\nCL = \\frac{U \\times V}{P}\n$$";
    const { container } = render(<RichContent content={text} />);

    expect(container.querySelector(".katex-display")).toBeInTheDocument();
    expect(container.querySelectorAll(".katex").length).toBeGreaterThanOrEqual(2);
  });

  it("safely supports alternative delimiters \\(...\\) and \\[...\\]", () => {
    const text = "فرمول خطی \\(T_4\\) و بلوکی:\n\n\\[ \\frac{a}{b} \\]";
    const { container } = render(<RichContent content={text} />);

    expect(container.textContent).not.toContain("\\(T_4\\)");
    expect(container.querySelectorAll(".katex").length).toBe(2);
  });

  it("does NOT render math inside inline code or code blocks", () => {
    const text = "کد درون‌خطی `$T_4$` و بلوک کد:\n\n```text\n$T_4$\n$$\\frac{a}{b}$$\n```";
    const { container } = render(<RichContent content={text} />);

    // The code elements should contain literal text without katex processing
    const codeElements = container.querySelectorAll("code");
    expect(codeElements.length).toBe(2);
    expect(codeElements[0].textContent).toBe("$T_4$");
    expect(codeElements[1].textContent).toContain("$T_4$");
    expect(container.querySelectorAll(".katex").length).toBe(0);
  });

  it("does NOT treat single currency dollar amounts as math ($100)", () => {
    const text = "قیمت محصول $100 است و همچنین The price is $100.";
    const { container } = render(<RichContent content={text} />);

    expect(container.textContent).toContain("100");
    expect(container.querySelectorAll(".katex").length).toBe(0);
  });

  it("handles malformed LaTeX gracefully without crashing the UI", () => {
    const text = "فرمول ناقص $T_4 و متن پس از آن.";
    expect(() => {
      render(<RichContent content={text} />);
    }).not.toThrow();
  });

  it("handles null, undefined, and empty string safely", () => {
    const { container: c1 } = render(<RichContent content={null} />);
    expect(c1).toBeEmptyDOMElement();

    const { container: c2 } = render(<RichContent content={undefined} />);
    expect(c2).toBeEmptyDOMElement();

    const { container: c3 } = render(<RichContent content="" />);
    expect(c3).toBeEmptyDOMElement();
  });

  it("renders inline mode properly without wrapping in a block paragraph", () => {
    const text = "گزینه اول با فرمول $T_4$";
    const { container } = render(<RichContent content={text} inline />);

    const inlineSpan = container.querySelector(".rich-content-inline");
    expect(inlineSpan).toBeInTheDocument();
    // Inline mode should not contain a <p> tag
    expect(container.querySelector("p")).toBeNull();
    expect(container.querySelectorAll(".katex").length).toBe(1);
  });

  it("supports MarkdownRenderer as a backward-compatible alias", () => {
    const text = "هورمون $T_4$ از تیروئید آزاد می‌شود.";
    const { container } = render(<MarkdownRenderer content={text} />);

    expect(container.querySelectorAll(".katex").length).toBe(1);
    expect(container.textContent).not.toContain("$T_4$");
  });

  it("verifies the exact primary user sample with multiple inline occurrences", () => {
    const exactUserText =
      "نسبت $T_4$ به $T_3$ در تیروگلوبولین حدود ۵ به ۱ است؛ بنابراین عمده هورمون آزادشده از تیروئید، تیروکسین ($T_4$) است.";
    const { container } = render(<RichContent content={exactUserText} />);

    // Must not contain raw unparsed $T_4$ or $T_3$
    expect(container.textContent).not.toContain("$T_4$");
    expect(container.textContent).not.toContain("$T_3$");

    // Exactly 3 KaTeX elements (T_4, T_3, and second T_4)
    const katexEls = container.querySelectorAll(".katex");
    expect(katexEls.length).toBe(3);

    // Verify KaTeX internal DOM structure exists
    expect(container.querySelector(".katex-html")).toBeInTheDocument();
    expect(container.querySelectorAll(".msupsub").length).toBeGreaterThanOrEqual(3);
  });

  it("verifies combined medical and pharmacology formulas", () => {
    const pharmaText = [
      "گیرنده $\\beta_1$ باعث افزایش cAMP میشود.",
      "غلظت یون $Ca^{2+}$ افزایش مییابد.",
      "غلظت دارو $C_p$ با زمان کاهش مییابد.",
      "حجم توزیع از رابطه $V_d = \\frac{Dose}{C_0}$ بهدست میآید.",
      "کلیرانس دارو:",
      "$$",
      "CL = \\frac{U \\times V}{P}",
      "$$",
      "دوز مؤثر $10^{-3}$ mol/L است.",
      "در فارماکوکینتیک، رابطه $V_d = \\frac{Dose}{C_0}$ اهمیت زیادی دارد.",
    ].join("\n\n");

    const { container } = render(<RichContent content={pharmaText} />);

    // No raw unparsed syntax
    expect(container.textContent).not.toContain("$\\beta_1$");
    expect(container.textContent).not.toContain("$Ca^{2+}$");
    expect(container.textContent).not.toContain("$C_p$");
    expect(container.textContent).not.toContain("$V_d = \\frac{Dose}{C_0}$");
    expect(container.textContent).not.toContain("$10^{-3}$");

    // KaTeX block formula must exist
    expect(container.querySelector(".katex-display")).toBeInTheDocument();
    // At least 7 KaTeX elements
    expect(container.querySelectorAll(".katex").length).toBeGreaterThanOrEqual(7);
  });

  it("verifies multiple currency values ($50, $100) alongside math ($T_4)", () => {
    const text = "قیمت دارو $100 است و هزینه حدود $50 تا $100 است ولی هورمون $T_4$ رایگان است.";
    const { container } = render(<RichContent content={text} />);

    // Currency must remain visible as plain dollar amount
    expect(container.textContent).toContain("$100");
    expect(container.textContent).toContain("$50");

    // $T_4$ must be rendered as math
    expect(container.textContent).not.toContain("$T_4$");
    expect(container.querySelectorAll(".katex").length).toBe(1);
  });

  it("verifies long complex formula rendering and container overflow structure", () => {
    const longFormula = "$$\nCL = \\frac{Dose}{AUC} = \\frac{k_e \\times V_d \\times \\text{Bioavailability}}{\\text{Clearance}_{\\text{renal}} + \\text{Clearance}_{\\text{hepatic}}}\n$$";
    const { container } = render(<RichContent content={longFormula} />);

    const displayBlock = container.querySelector(".katex-display");
    expect(displayBlock).toBeInTheDocument();
    expect(container.querySelectorAll(".katex").length).toBeGreaterThanOrEqual(1);
  });

  it("renders math seamlessly inside custom-colored parent containers without hardcoded color overrides", () => {
    const text = "نسبت $T_4$ به $T_3$ در تیروگلوبولین حدود ۵ به ۱ است.";
    const { container } = render(
      <div className="text-amber-300">
        <RichContent content={text} />
      </div>
    );

    const katexEls = container.querySelectorAll(".katex");
    expect(katexEls.length).toBe(2);
    // KaTeX spans must NOT have hardcoded text-teal or green color classes
    katexEls.forEach((el) => {
      expect(el.className).not.toContain("text-teal");
      expect(el.className).not.toContain("text-emerald");
      expect(el.className).not.toContain("text-green");
    });
  });

  it("renders display math $$E = mc^2$$ with katex-display structure", () => {
    const text = "$$\nE = mc^2\n$$";
    const { container } = render(<RichContent content={text} />);

    const displayBlock = container.querySelector(".katex-display");
    expect(displayBlock).toBeInTheDocument();
    const katex = container.querySelector(".katex");
    expect(katex).toBeInTheDocument();
    expect(container.textContent).not.toContain("$$");
  });

  it("renders plain scientific identifiers (hsp40, hsp70, FKBP5, ACTH, GH, COX-2) without code blocks or math", () => {
    const text = "پروتئین‌های hsp40، hsp70 و FKBP5 و هورمون‌های ACTH، GH، TSH و LH و آنزیم COX-2 تنظیم می‌شوند.";
    const { container } = render(<RichContent content={text} />);

    expect(container.textContent).toContain("hsp40، hsp70 و FKBP5");
    expect(container.textContent).toContain("ACTH، GH، TSH و LH");
    expect(container.textContent).toContain("COX-2");
    expect(container.querySelectorAll("code").length).toBe(0);
    expect(container.querySelectorAll(".katex").length).toBe(0);
  });

  it("renders text inside mathematical expressions ($V_{\\text{max}}$) with KaTeX text mode", () => {
    const text = "سرعت بیشینه واکنش $V_{\\text{max}}$ و کلیرانس $\\text{CL} = \\frac{\\text{Dose}}{\\text{AUC}}$ است.";
    const { container } = render(<RichContent content={text} />);

    expect(container.querySelectorAll(".katex").length).toBe(2);
    expect(container.textContent).not.toContain("extmax");
    expect(container.textContent).not.toContain("extCL");
  });

  it("safely recovers legacy tab-corrupted acronyms (\\t ext{ACTH}, \\t ext{GH}, \\t ext{COX-2}) outside math into clean plain text", () => {
    const legacyText = "هورمون‌های \text{ACTH}، هورمون رشد (\text{GH})، \text{TSH}، \text{LH} و مهارکننده \text{COX-2} را بررسی کنید.";
    const { container } = render(<RichContent content={legacyText} />);

    expect(container.textContent).toContain("هورمون‌های ACTH، هورمون رشد (GH)، TSH، LH و مهارکننده COX-2");
    expect(container.textContent).not.toContain("extACTH");
    expect(container.textContent).not.toContain("extGH");
    expect(container.textContent).not.toContain("extCOX");
    expect(container.textContent).not.toContain("extTSH");
    expect(container.textContent).not.toContain("extLH");
    expect(container.querySelectorAll(".katex").length).toBe(0);
  });

  it("unwraps biomedical tokens in backticks (`hsp40`, `hsp70`, `FKBP5`, `ACTH`, `cAMP`, `COX-2`) to plain text", () => {
    const text = "پروتئین‌های `hsp40`، `hsp70` و `FKBP5` و هورمون‌های `ACTH`، `GH`، `TSH` و `LH` و آنزیم `COX-2` و پیام‌رسان `cAMP` و آنزیم `ACE` نقش دارند.";
    const { container } = render(<RichContent content={text} />);

    expect(container.textContent).toContain("hsp40، hsp70 و FKBP5");
    expect(container.textContent).toContain("ACTH، GH، TSH و LH");
    expect(container.textContent).toContain("COX-2 و پیام‌رسان cAMP و آنزیم ACE");
    // All of these should be unwrapped to plain text, so NO <code> tags should exist
    expect(container.querySelectorAll("code").length).toBe(0);
  });

  it("strictly preserves real programming code and commands in backticks (`npm install`, `JSON.parse()`, `useState()`, `const x = 10`)", () => {
    const text = "دستور `npm install` را بزنید و از `JSON.parse(data)` یا هووک `useState()` و مقدار `const x = 10` استفاده کنید.";
    const { container } = render(<RichContent content={text} />);

    const codeElements = container.querySelectorAll("code");
    expect(codeElements.length).toBe(4);
    expect(codeElements[0].textContent).toBe("npm install");
    expect(codeElements[1].textContent).toBe("JSON.parse(data)");
    expect(codeElements[2].textContent).toBe("useState()");
    expect(codeElements[3].textContent).toBe("const x = 10");
  });

  it("strictly preserves fenced code blocks (```ts ... ```) and math alongside unwrapped scientific terms", () => {
    const text = [
      "پروتئین `hsp70` و فرمول $T_4$ و $V_{\\text{max}}$ در کد زیر استفاده شده‌اند:",
      "",
      "```ts",
      "const x = 10;",
      "```",
    ].join("\n");

    const { container } = render(<RichContent content={text} />);

    // `hsp70` is unwrapped to plain text, so code block inside pre is the only code tag
    const codeTags = container.querySelectorAll("code");
    expect(codeTags.length).toBe(1);
    expect(codeTags[0].textContent).toContain("const x = 10;");

    // Math is properly rendered
    expect(container.querySelectorAll(".katex").length).toBe(2);
    expect(container.textContent).toContain("hsp70");
  });

  describe("Lesson Callouts Parsing & Rendering Suite", () => {
    it("renders all 4 callout types correctly when enableLessonCallouts is true", () => {
      const lessonMarkdown = [
        "⚠️ اشتباه رایج: این دارو نباید در بیماران آسمی مصرف شود.",
        "",
        "🧠 برای فهم بهتر: نیمه‌عمر بیولوژیکی با کلیرانس رابطه معکوس دارد.",
        "",
        "📌 نکته آموزشی: جذب دارو با معده خالی افزایش می‌یابد.",
        "",
        "💊 کاربرد دارویی نوین: مهارکننده‌های SGLT2 در نارسایی قلبی کاربرد دارند.",
      ].join("\n\n");

      const { container } = render(
        <MarkdownRenderer content={lessonMarkdown} enableLessonCallouts />
      );

      const callouts = container.querySelectorAll(".lesson-callout");
      expect(callouts.length).toBe(4);

      // Verify all 4 types
      expect(container.querySelector('[data-callout-type="common-mistake"]')).toBeInTheDocument();
      expect(container.querySelector('[data-callout-type="understanding"]')).toBeInTheDocument();
      expect(container.querySelector('[data-callout-type="educational-tip"]')).toBeInTheDocument();
      expect(container.querySelector('[data-callout-type="drug-application"]')).toBeInTheDocument();

      // Verify titles are clean text without emojis
      expect(screen.getByText("اشتباه رایج")).toBeInTheDocument();
      expect(screen.getByText("برای فهم بهتر")).toBeInTheDocument();
      expect(screen.getByText("نکته آموزشی")).toBeInTheDocument();
      expect(screen.getByText("کاربرد دارویی نوین")).toBeInTheDocument();

      // Verify no raw emojis exist in the rendered DOM text
      expect(container.textContent).not.toContain("⚠️");
      expect(container.textContent).not.toContain("🧠");
      expect(container.textContent).not.toContain("📌");
      expect(container.textContent).not.toContain("💊");

      // Verify body content is preserved
      expect(screen.getByText("این دارو نباید در بیماران آسمی مصرف شود.")).toBeInTheDocument();
      expect(screen.getByText("نیمه‌عمر بیولوژیکی با کلیرانس رابطه معکوس دارد.")).toBeInTheDocument();
      expect(screen.getByText("جذب دارو با معده خالی افزایش می‌یابد.")).toBeInTheDocument();
      expect(screen.getByText("مهارکننده‌های SGLT2 در نارسایی قلبی کاربرد دارند.")).toBeInTheDocument();
    });

    it("does NOT parse callouts when enableLessonCallouts is false or omitted (default scope)", () => {
      const text = "⚠️ اشتباه رایج: این یک اشتباه متداول است.";
      const { container } = render(<MarkdownRenderer content={text} />);

      // Must not render a lesson-callout container
      expect(container.querySelector(".lesson-callout")).not.toBeInTheDocument();
      expect(container.querySelector('[data-callout-type="common-mistake"]')).not.toBeInTheDocument();

      // Text is rendered as normal paragraph text
      expect(container.textContent).toContain("اشتباه رایج");
    });

    it("prevents false positives when trigger appears in the middle of a sentence", () => {
      const text = "در این درس درباره ⚠️ اشتباه رایج: مصرف خودسرانه آنتی‌بیوتیک‌ها صحبت می‌کنیم.";
      const { container } = render(
        <MarkdownRenderer content={text} enableLessonCallouts />
      );

      // Must NOT be converted to a callout box
      expect(container.querySelector(".lesson-callout")).not.toBeInTheDocument();
      expect(container.textContent).toContain("در این درس درباره");
    });

    it("prevents false positives when phrase is part of natural speech without emoji or colon", () => {
      const text = "اشتباه رایج دانشجویان در محاسبه دوز داروها ناشی از عدم توجه به وزن بیمار است.";
      const { container } = render(
        <MarkdownRenderer content={text} enableLessonCallouts />
      );

      // Must NOT be converted to a callout box
      expect(container.querySelector(".lesson-callout")).not.toBeInTheDocument();
      expect(container.textContent).toContain("اشتباه رایج دانشجویان");
    });

    it("handles whitespace and punctuation variations in callout triggers", () => {
      const text = [
        "⚠️  اشتباه رایج : متن تستی اول",
        "",
        "🧠   برای فهم بهتر: متن تستی دوم",
        "",
        "📌 نکته آموزشی: متن تستی سوم",
        "",
        "💊 کاربرد دارویی نوین : متن تستی چهارم",
      ].join("\n\n");

      const { container } = render(
        <MarkdownRenderer content={text} enableLessonCallouts />
      );

      const callouts = container.querySelectorAll(".lesson-callout");
      expect(callouts.length).toBe(4);
      expect(screen.getByText("متن تستی اول")).toBeInTheDocument();
      expect(screen.getByText("متن تستی دوم")).toBeInTheDocument();
      expect(screen.getByText("متن تستی سوم")).toBeInTheDocument();
      expect(screen.getByText("متن تستی چهارم")).toBeInTheDocument();
    });

    it("handles bold formatting around callout triggers (**⚠️ اشتباه رایج:**)", () => {
      const text = [
        "**⚠️ اشتباه رایج:** بسیاری از دانشجویان پروپرانولول را اشتباه می‌گیرند.",
        "",
        "⚠️ **برای فهم بهتر:** این مفهوم را با نمودار یاد بگیرید.",
      ].join("\n\n");

      const { container } = render(
        <MarkdownRenderer content={text} enableLessonCallouts />
      );

      const callouts = container.querySelectorAll(".lesson-callout");
      expect(callouts.length).toBe(2);
      expect(container.querySelector('[data-callout-type="common-mistake"]')).toBeInTheDocument();
      expect(container.querySelector('[data-callout-type="understanding"]')).toBeInTheDocument();
      expect(screen.getByText("بسیاری از دانشجویان پروپرانولول را اشتباه می‌گیرند.")).toBeInTheDocument();
      expect(screen.getByText("این مفهوم را با نمودار یاد بگیرید.")).toBeInTheDocument();
    });

    it("handles standalone title line followed by explanation paragraph", () => {
      const text = [
        "⚠️ اشتباه رایج:",
        "",
        "بسیاری از دانشجویان فرمول کلیرانس را با حجم توزیع اشتباه محاسبه می‌کنند.",
      ].join("\n\n");

      const { container } = render(
        <MarkdownRenderer content={text} enableLessonCallouts />
      );

      const callout = container.querySelector('[data-callout-type="common-mistake"]');
      expect(callout).toBeInTheDocument();
      expect(screen.getByText("اشتباه رایج")).toBeInTheDocument();
      expect(screen.getByText("بسیاری از دانشجویان فرمول کلیرانس را با حجم توزیع اشتباه محاسبه می‌کنند.")).toBeInTheDocument();
    });

    it("supports blockquote callout format (> ⚠️ اشتباه رایج: ...)", () => {
      const text = [
        "> ⚠️ اشتباه رایج:",
        "> این مورد را با داروی دیگر اشتباه نگیرید.",
        ">",
        "> نکته دیگر اینکه دوز نگهدارنده باید تعدیل شود.",
      ].join("\n");

      const { container } = render(
        <MarkdownRenderer content={text} enableLessonCallouts />
      );

      const callout = container.querySelector('[data-callout-type="common-mistake"]');
      expect(callout).toBeInTheDocument();
      expect(screen.getByText("این مورد را با داروی دیگر اشتباه نگیرید.")).toBeInTheDocument();
      expect(screen.getByText("نکته دیگر اینکه دوز نگهدارنده باید تعدیل شود.")).toBeInTheDocument();
    });

    it("preserves rich markdown (bold, italic, lists, code, links) and LaTeX inside Callout", () => {
      const text = [
        "🧠 برای فهم بهتر: بررسی دقیق داروی **پروپرانولول** با فرمول $T_4$ و $CL = \\frac{V_d}{t_{1/2}}$:",
        "",
        "- نکته ۱: اثر بر گیرنده $\\beta_1$",
        "- نکته ۲: به دستور `npm test` یا لینک [راهنما](https://example.com) دقت کنید.",
        "",
        "$$\\text{AUC} = \\frac{D}{CL}$$",
      ].join("\n");

      const { container } = render(
        <MarkdownRenderer content={text} enableLessonCallouts />
      );

      const callout = container.querySelector('[data-callout-type="understanding"]');
      expect(callout).toBeInTheDocument();

      // Bold inside callout
      const strongEl = callout?.querySelector("strong");
      expect(strongEl?.textContent).toBe("پروپرانولول");

      // Math rendered with KaTeX inside callout
      const katexElements = callout?.querySelectorAll(".katex");
      expect(katexElements && katexElements.length).toBeGreaterThanOrEqual(3);

      // Code inside callout
      const codeEl = callout?.querySelector("code");
      expect(codeEl?.textContent).toBe("npm test");

      // Link inside callout
      const linkEl = callout?.querySelector("a");
      expect(linkEl).toHaveAttribute("href", "https://example.com");
      expect(linkEl?.textContent).toBe("راهنما");

      // List inside callout
      const listEl = callout?.querySelector("ul");
      expect(listEl).toBeInTheDocument();
    });

    it("does not break standard blockquotes or normal markdown when enableLessonCallouts is true", () => {
      const text = [
        "# سرتیتر اصلی",
        "",
        "> این یک نقل‌قول معمولی است و نباید به کال‌اوت تبدیل شود.",
        "",
        "متن عادی پاراگراف با فرمول $T_3$.",
      ].join("\n\n");

      const { container } = render(
        <MarkdownRenderer content={text} enableLessonCallouts />
      );

      expect(container.querySelector(".lesson-callout")).not.toBeInTheDocument();
      expect(container.querySelector("blockquote")).toBeInTheDocument();
      expect(container.querySelector("h1")?.textContent).toBe("سرتیتر اصلی");
      expect(container.querySelectorAll(".katex").length).toBe(1);
    });

    it("ensures RTL direction, compact container classes, and no horizontal overflow classes", () => {
      const text = "💊 کاربرد دارویی نوین: داروی جدید در درمان آریتمی قلبی موثر است.";
      const { container } = render(
        <MarkdownRenderer content={text} enableLessonCallouts />
      );

      const callout = container.querySelector('[data-callout-type="drug-application"]');
      expect(callout).toHaveAttribute("dir", "rtl");
      expect(callout).toHaveClass("w-full");
      expect(callout).toHaveClass("callout-ultra");
      expect(callout).toHaveClass("border-r-[2.5px]");
      expect(callout).toHaveClass("bg-transparent");
      // Ultra minimal density & spacing
      expect(callout).toHaveClass("pr-3.5");
      expect(callout).toHaveClass("py-1");
      expect(callout).toHaveClass("my-3");
      // Ultra minimal title and icon
      const icon = callout?.querySelector("svg");
      expect(icon).toHaveClass("w-3.5");
      expect(icon).toHaveClass("h-3.5");
      // Ultra minimal body typography
      const bodyWrapper = callout?.querySelector("div:last-child");
      expect(bodyWrapper).toHaveClass("text-[14px]");
      expect(bodyWrapper).toHaveClass("leading-[1.95]");
      expect(bodyWrapper).toHaveClass("space-y-1.5");
      expect(bodyWrapper).toHaveClass("[&>p]:!mb-0");
      expect(bodyWrapper).toHaveClass("[&>*:last-child]:!mb-0");
    });

    it("ensures balanced top-and-bottom vertical spacing in single and multi-paragraph callouts", () => {
      const multiParagraphCallout = [
        "> **نکته کلیدی:** پاراگراف اول از توضیحات آموزشی درباره مکانیسم دارو.",
        ">",
        "> پاراگراف دوم برای شفاف‌سازی بیشتر و جمع‌بندی موضوع.",
      ].join("\n");

      const { container } = render(
        <MarkdownRenderer content={multiParagraphCallout} enableLessonCallouts />
      );

      const callout = container.querySelector('[data-callout-type="key-point"]');
      expect(callout).toBeInTheDocument();
      // Balanced minimal vertical padding (py-1 sm:py-1.5)
      expect(callout).toHaveClass("py-1");
      expect(callout).toHaveClass("sm:py-1.5");
      // Paragraph margin reset and last-child bottom margin elimination
      const bodyWrapper = callout?.querySelector("div:last-child");
      expect(bodyWrapper).toHaveClass("[&>*:first-child]:!mt-0");
      expect(bodyWrapper).toHaveClass("[&>*:last-child]:!mb-0");
      expect(bodyWrapper).toHaveClass("[&>p]:!mb-0");
    });

    it("handles Persian zero-width non-joiner (ZWNJ / نیم‌فاصله) correctly", () => {
      const text = [
        "⚠️ اشتباه‌رایج: نیم‌فاصله در عنوان نباید مانع تشخیص شود.",
        "",
        "🧠 برای‌فهم‌بهتر: مفهوم دوم با نیم‌فاصله.",
        "",
        "📌 نکته‌آموزشی: مفهوم سوم با نیم‌فاصله.",
        "",
        "💊 کاربرد‌دارویی‌نوین: مفهوم چهارم با نیم‌فاصله.",
      ].join("\n\n");

      const { container } = render(
        <MarkdownRenderer content={text} enableLessonCallouts />
      );

      const callouts = container.querySelectorAll(".lesson-callout");
      expect(callouts.length).toBe(4);
    });

    it("renders multiple interleaved callouts and headings in a full lesson structure", () => {
      const fullLesson = [
        "# فصل اول: فارماکولوژی قلب",
        "",
        "متن مقدماتی درسنامه برای دانشجویان.",
        "",
        "⚠️ اشتباه رایج: اشتباه گرفتن بتابلوکرها با مهارکننده‌های ACE.",
        "",
        "## بخش دوم: مکانیسم اثر",
        "",
        "توضیحات مربوط به آنزیم مبدل آنژیوتانسین.",
        "",
        "🧠 برای فهم بهتر:",
        "مهار آنزیم سبب اتساع عروق می‌شود.",
        "",
        "📌 نکته آموزشی: قرص کاپتوپریل نیم ساعت قبل از غذا مصرف شود.",
      ].join("\n\n");

      const { container } = render(
        <MarkdownRenderer content={fullLesson} enableLessonCallouts />
      );

      expect(container.querySelectorAll("h1").length).toBe(1);
      expect(container.querySelectorAll("h2").length).toBe(1);
      expect(container.querySelectorAll(".lesson-callout").length).toBe(3);
    });

    it("safely handles inline mode when content has callout text", () => {
      const text = "⚠️ اشتباه رایج: متن تستی در حالت این‌لاین";
      const { container } = render(<MarkdownRenderer content={text} inline />);
      expect(container.querySelector(".rich-content-inline")).toBeInTheDocument();
    });

    it("correctly fixes Bug 1: eliminates extra stray closing parenthesis after inline math in callouts", () => {
      const bug1Input = "📌 نکته آموزشی: فرم فعال ویتامین D یعنی $1,25(OH)_2D$) است.";
      const { container } = render(
        <MarkdownRenderer content={bug1Input} enableLessonCallouts />
      );

      const callout = container.querySelector('[data-callout-type="educational-tip"]');
      expect(callout).toBeInTheDocument();
      expect(callout?.querySelector(".katex")).toBeInTheDocument();
      // Must not contain stray closing parenthesis outside math
      expect(callout?.textContent).not.toContain("D$)");
      expect(callout?.textContent).not.toContain("D)");
      expect(callout?.textContent).toContain("فرم فعال ویتامین D یعنی");
    });

    it("preserves intentional outer parentheses enclosing math expressions", () => {
      const parenthesizedInput = "📌 نکته آموزشی: فرم فعال (یعنی $1,25(OH)_2D$) در کلیه ساخته می‌شود.";
      const { container } = render(
        <MarkdownRenderer content={parenthesizedInput} enableLessonCallouts />
      );

      const callout = container.querySelector('[data-callout-type="educational-tip"]');
      expect(callout).toBeInTheDocument();
      expect(callout?.querySelector(".katex")).toBeInTheDocument();
      expect(callout?.textContent).toContain("(یعنی");
      expect(callout?.textContent).toContain("در کلیه ساخته می‌شود.");
    });

    it("correctly fixes Bug 2: renders 💡 توضیح تکمیلی and variants as supplementary callout box", () => {
      const variants = [
        "💡 توضیح تکمیلی: این یک نکته اضافی برای درک بهتر مکانیسم است.",
        "توضیح تکمیلی: نکته تکمیلی بدون ایموجی.",
        "💡 اطلاعات تکمیلی: اطلاعات دارویی بیشتر.",
        "نکته تکمیلی: نکته جانبی.",
      ];

      for (const text of variants) {
        const { container } = render(
          <MarkdownRenderer content={text} enableLessonCallouts />
        );

        const callout = container.querySelector('[data-callout-type="supplementary"]');
        expect(callout).toBeInTheDocument();
        expect(container.textContent).not.toContain("💡");
        expect(callout?.textContent).toContain("توضیح تکمیلی");
      }
    });

    it("correctly fixes Bug 3: parses LaTeX formulas with comma decimals and text commands inside parenthetical paragraphs", () => {
      const bug3Input =
        "ویتامین D (از طریق متابولیت فعال خود، یعنی $1,25\\text{-dihydroxyvitamin D}$ یا همان کلسیتریول) به جذب کلسیم کمک می‌کند.";
      const { container } = render(
        <MarkdownRenderer content={bug3Input} enableLessonCallouts />
      );

      // Must render KaTeX for the formula
      expect(container.querySelector(".katex")).toBeInTheDocument();
      // Must not leave raw unrendered dollar syntax
      expect(container.textContent).not.toContain("$1,25");
      expect(container.textContent).not.toContain("\\$1,25");
      // Outer parentheses must be intact
      expect(container.textContent).toContain("ویتامین D (از طریق متابولیت فعال خود، یعنی");
      expect(container.textContent).toContain("یا همان کلسیتریول) به جذب کلسیم کمک می‌کند.");
    });

    it("verifies all 5 Callout types render clean Persian titles without emojis", () => {
      const allFive = [
        "⚠️ اشتباه رایج: نباید با داروی بتا بلوکر مصرف شود.",
        "🧠 برای فهم بهتر: مسیر سیگنالینگ وابسته به کلسیم است.",
        "📌 نکته آموزشی: دوز دارو صبح‌ها میل شود.",
        "💊 کاربرد دارویی نوین: در درمان بیماری‌های خودایمنی کاربرد دارد.",
        "💡 توضیح تکمیلی: متابولیت ثانویه در کبد غیرفعال می‌شود.",
      ].join("\n\n");

      const { container } = render(
        <MarkdownRenderer content={allFive} enableLessonCallouts />
      );

      const callouts = container.querySelectorAll(".lesson-callout");
      expect(callouts.length).toBe(5);

      expect(screen.getByText("اشتباه رایج")).toBeInTheDocument();
      expect(screen.getByText("برای فهم بهتر")).toBeInTheDocument();
      expect(screen.getByText("نکته آموزشی")).toBeInTheDocument();
      expect(screen.getByText("کاربرد دارویی نوین")).toBeInTheDocument();
      expect(screen.getByText("توضیح تکمیلی")).toBeInTheDocument();

      expect(container.textContent).not.toContain("⚠️");
      expect(container.textContent).not.toContain("🧠");
      expect(container.textContent).not.toContain("📌");
      expect(container.textContent).not.toContain("💊");
      expect(container.textContent).not.toContain("💡");
    });

    describe("Regression: Callout Extra Asterisks (**) Elimination", () => {
      it("renders Sample 1 'درباره سناریوی بالینی (Case Study)' without extra ** in textContent", () => {
        const rawInput = "> **نکته بالینی: درباره سناریوی بالینی (Case Study):** در بیمار با نارسایی قلبی و برونکواسپاسم، تجویز بتابلاکر غیراختصاصی منع مصرف دارد.";
        const normalized = normalizeEducationalContent(rawInput);

        const { container } = render(
          <MarkdownRenderer content={normalized} enableLessonCallouts />
        );

        const callout = container.querySelector('[data-callout-type="clinical-point"]');
        expect(callout).toBeInTheDocument();
        expect(screen.getByText("نکته بالینی")).toBeInTheDocument();
        expect(container.textContent).not.toContain("**");
        expect(container.textContent).not.toContain("Study):**");
        expect(container.textContent).toContain("درباره سناریوی بالینی (Case Study): در بیمار با نارسایی قلبی");
      });

      it("renders Sample 2 'در ارتباط با کمبود آنزیمی' without extra ** in textContent", () => {
        const rawInput = "**نکته آموزشی: در ارتباط با کمبود آنزیمی:** کمبود آنزیم G6PD باعث حساسیت به داروهای اکسیدان می‌شود.";
        const normalized = normalizeEducationalContent(rawInput);

        const { container } = render(
          <MarkdownRenderer content={normalized} enableLessonCallouts />
        );

        const callout = container.querySelector('[data-callout-type="educational-tip"]');
        expect(callout).toBeInTheDocument();
        expect(screen.getByText("نکته آموزشی")).toBeInTheDocument();
        expect(container.textContent).not.toContain("**");
        expect(container.textContent).not.toContain("آنزیمی:**");
        expect(container.textContent).toContain("در ارتباط با کمبود آنزیمی: کمبود آنزیم G6PD");
      });

      it("renders Sample 3 '(آندروژنهای آدرنال)' without extra ** in textContent", () => {
        const rawInput1 = "> **نکته کلیدی: (آندروژنهای آدرنال):** ترشح DHEA توسط ACTH کنترل می‌شود.";
        const rawInput2 = "> **نکته کلیدی (آندروژنهای آدرنال):** ترشح DHEA توسط ACTH کنترل می‌شود.";

        const norm1 = normalizeEducationalContent(rawInput1);
        const norm2 = normalizeEducationalContent(rawInput2);

        const { container: c1 } = render(
          <MarkdownRenderer content={norm1} enableLessonCallouts />
        );
        expect(c1.querySelector('[data-callout-type="key-point"]')).toBeInTheDocument();
        expect(c1.textContent).not.toContain("**");
        expect(c1.textContent).not.toContain("آدرنال):**");
        expect(c1.textContent).toContain("(آندروژنهای آدرنال): ترشح DHEA توسط ACTH کنترل می‌شود.");

        const { container: c2 } = render(
          <MarkdownRenderer content={norm2} enableLessonCallouts />
        );
        expect(c2.querySelector('[data-callout-type="key-point"]')).toBeInTheDocument();
        expect(c2.textContent).not.toContain("**");
        expect(c2.textContent).not.toContain("آدرنال):**");
        expect(c2.textContent).toContain("(آندروژنهای آدرنال): ترشح DHEA توسط ACTH کنترل می‌شود.");
      });

      it("renders canonical Callout (> **نکته مهم:** متن) cleanly with zero ** artifacts", () => {
        const canonical = "> **نکته مهم:** این یک متن آموزشی استاندارد است.";
        const normalized = normalizeEducationalContent(canonical);

        const { container } = render(
          <MarkdownRenderer content={normalized} enableLessonCallouts />
        );

        const callout = container.querySelector('[data-callout-type="important"]');
        expect(callout).toBeInTheDocument();
        expect(screen.getByText("نکته مهم")).toBeInTheDocument();
        expect(container.textContent).not.toContain("**");
        expect(container.textContent).toContain("این یک متن آموزشی استاندارد است.");
      });

      it("preserves legitimate Markdown bold tags inside Callout body", () => {
        const input = "> **نکته بالینی: درباره سناریوی بالینی (Case Study):** داروی **پروپرانولول** یک **بتابلاکر غیراختصاصی** است.";
        const normalized = normalizeEducationalContent(input);

        const { container } = render(
          <MarkdownRenderer content={normalized} enableLessonCallouts />
        );

        const callout = container.querySelector('[data-callout-type="clinical-point"]');
        expect(callout).toBeInTheDocument();
        expect(container.textContent).not.toContain("**");

        const strongElements = callout?.querySelectorAll("strong");
        expect(strongElements && strongElements.length).toBeGreaterThanOrEqual(2);
        expect(callout?.textContent).toContain("پروپرانولول");
        expect(callout?.textContent).toContain("بتابلاکر غیراختصاصی");
      });

      it("Rule 1 & 2: bolds title before colon, leaves normal text after colon as plain text", () => {
        const input = "نکته بالینی: این یک متن توضیحی کاملاً عادی است.";
        const { container } = render(
          <MarkdownRenderer content={input} enableLessonCallouts />
        );

        const callout = container.querySelector('[data-callout-type="clinical-point"]');
        expect(callout).toBeInTheDocument();

        // 1. Title before colon is bold (header has font-bold and title text)
        const titleSpan = callout?.querySelector("span.font-bold");
        expect(titleSpan).toBeInTheDocument();
        expect(titleSpan?.textContent).toBe("نکته بالینی");

        // 2. Body text after colon is normal (NO <strong> tags in body)
        const bodyWrapper = callout?.querySelector("div:last-child");
        expect(bodyWrapper?.querySelectorAll("strong").length).toBe(0);
        expect(bodyWrapper?.textContent).toContain("این یک متن توضیحی کاملاً عادی است.");
      });

      it("Rule 3 & 4: preserves single and multiple independent bold tags after colon", () => {
        const singleBold = "نکته بالینی: این دارو برای **بیماران پرخطر** توصیه میشود.";
        const { container: c1 } = render(
          <MarkdownRenderer content={singleBold} enableLessonCallouts />
        );
        const callout1 = c1.querySelector('[data-callout-type="clinical-point"]');
        const body1 = callout1?.querySelector("div:last-child");
        const strongs1 = body1?.querySelectorAll("strong");
        expect(strongs1?.length).toBe(1);
        expect(strongs1?.[0].textContent).toBe("بیماران پرخطر");
        expect(body1?.textContent).toContain("این دارو برای بیماران پرخطر توصیه میشود.");
        expect(c1.textContent).not.toContain("**");

        const multipleBolds = "> **نکته بالینی:** داروی **پروپرانولول** یک **بتابلاکر غیراختصاصی** است و برای **آسم** منع مصرف دارد.";
        const { container: c2 } = render(
          <MarkdownRenderer content={multipleBolds} enableLessonCallouts />
        );
        const callout2 = c2.querySelector('[data-callout-type="clinical-point"]');
        const body2 = callout2?.querySelector("div:last-child");
        const strongs2 = body2?.querySelectorAll("strong");
        expect(strongs2?.length).toBe(3);
        expect(strongs2?.[0].textContent).toBe("پروپرانولول");
        expect(strongs2?.[1].textContent).toBe("بتابلاکر غیراختصاصی");
        expect(strongs2?.[2].textContent).toBe("آسم");
        expect(c2.textContent).not.toContain("**");
      });

      it("Rule 5 & 6: pre-bolded titles (**نکته بالینی:** or **نکته بالینی: متن**) do not create nested bold and zero raw ** leaks", () => {
        const preBolded1 = "**نکته بالینی: متن توضیحی**";
        const { container: c1 } = render(
          <MarkdownRenderer content={preBolded1} enableLessonCallouts />
        );
        const callout1 = c1.querySelector('[data-callout-type="clinical-point"]');
        expect(callout1).toBeInTheDocument();
        expect(c1.textContent).not.toContain("**");
        expect(c1.textContent).not.toContain("****");
        const body1 = callout1?.querySelector("div:last-child");
        // Body text was not explicitly bolded, so it should be plain text
        expect(body1?.querySelectorAll("strong").length).toBe(0);
        expect(body1?.textContent).toContain("متن توضیحی");

        const preBoldedWithInnerBold = "**نکته بالینی: این دارو برای **بیماران پرخطر** توصیه میشود.**";
        const { container: c2 } = render(
          <MarkdownRenderer content={preBoldedWithInnerBold} enableLessonCallouts />
        );
        const callout2 = c2.querySelector('[data-callout-type="clinical-point"]');
        expect(callout2).toBeInTheDocument();
        expect(c2.textContent).not.toContain("**");
        const body2 = callout2?.querySelector("div:last-child");
        expect(body2?.textContent).toContain("این دارو برای بیماران پرخطر توصیه میشود.");
      });
    });
  });

  describe("Scientific Content & Notation Invariant Suite ($T_4$, $T_3$, Formulas)", () => {
    it("preserves exact semantic tokens in normalizeRichContent: $T_4$, $T_3$, $C_{max}$, $1,25(OH)_2D$", () => {
      const input = "م تبدیل محیطی $T_4$ به $T_3$ را مهار میکنند";
      const normalized = normalizeRichContent(input);
      expect(normalized).toBe("م تبدیل محیطی $T_4$ به $T_3$ را مهار میکنند");

      expect(normalizeRichContent("$T_4$")).toBe("$T_4$");
      expect(normalizeRichContent("$T_3$")).toBe("$T_3$");
      expect(normalizeRichContent("$T_4 \\to T_3$")).toBe("$T_4 \\to T_3$");
      expect(normalizeRichContent("$T_4$ به $T_3$ تبدیل میشود.")).toBe("$T_4$ به $T_3$ تبدیل میشود.");
      expect(normalizeRichContent("$C_{max}$")).toBe("$C_{max}$");
      expect(normalizeRichContent("$T_4/T_3$")).toBe("$T_4/T_3$");
      expect(normalizeRichContent("$1,25(OH)_2D$")).toBe("$1,25(OH)_2D$");
    });

    it("renders 'م تبدیل محیطی $T_4$ به $T_3$ را مهار میکنند' preserving both $T_4$ and $T_3$ as distinct KaTeX elements", () => {
      const input = "م تبدیل محیطی $T_4$ به $T_3$ را مهار میکنند";
      const { container } = render(<MarkdownRenderer content={input} />);

      const katexElements = container.querySelectorAll(".katex");
      expect(katexElements.length).toBe(2);

      // Verify the first KaTeX element is T_4
      expect(katexElements[0].textContent).toContain("T");
      expect(katexElements[0].textContent).toContain("4");

      // Verify the second KaTeX element is T_3
      expect(katexElements[1].textContent).toContain("T");
      expect(katexElements[1].textContent).toContain("3");

      // Verify text around the formulas is preserved
      expect(container.textContent).toContain("م تبدیل محیطی");
      expect(container.textContent).toContain("به");
      expect(container.textContent).toContain("را مهار میکنند");
    });

    it("renders isolated $T_4$ and $T_3$ without cross-contamination or semantic alteration", () => {
      const { container: c4 } = render(<MarkdownRenderer content="$T_4$" />);
      const k4 = c4.querySelectorAll(".katex");
      expect(k4.length).toBe(1);
      expect(k4[0].textContent).toContain("4");
      expect(k4[0].textContent).not.toContain("3");

      const { container: c3 } = render(<MarkdownRenderer content="$T_3$" />);
      const k3 = c3.querySelectorAll(".katex");
      expect(k3.length).toBe(1);
      expect(k3[0].textContent).toContain("3");
      expect(k3[0].textContent).not.toContain("4");
    });

    it("renders $T_4 \\to T_3$ and $T_4/T_3$ formulas accurately in KaTeX", () => {
      const { container: cArrow } = render(<MarkdownRenderer content="$T_4 \\to T_3$" />);
      expect(cArrow.querySelectorAll(".katex").length).toBe(1);
      expect(cArrow.textContent).not.toContain("$T_4 \\to T_3$");

      const { container: cRatio } = render(<MarkdownRenderer content="نسبت $T_4/T_3$ در تیروئید" />);
      expect(cRatio.querySelectorAll(".katex").length).toBe(1);
      expect(cRatio.textContent).toContain("نسبت");
      expect(cRatio.textContent).toContain("در تیروئید");
    });
  });

  describe("Zero-Emoji Semantic Callout & Canonical Variant Suite", () => {
    it("renders all canonical zero-emoji callout variants with correct UI box and data attributes", () => {
      const canonicalMarkdown = [
        "> **هشدار:** در بیماران با سابقه برونکواسپاسم شدید با احتیاط مصرف شود.",
        "",
        "> **اشتباه رایج:** این دارو نباید با مهارکننده‌های ACE اشتباه گرفته شود.",
        "",
        "> **نکته مهم:** پایش عملکرد کلیه پیش از آغاز درمان الزامی است.",
        "",
        "> **نکته بالینی:** دوز اولیه باید با کمترین مقدار ممکن شروع شود.",
        "",
        "> **منع مصرف:** در شوک قلبی (Cardiogenic shock) منع مصرف مطلق دارد.",
        "",
        "> **نکته کلیدی:** انتخابی بودن گیرنده بتا-۱ در دوزهای بالا کاهش می‌یابد.",
        "",
        "> **نکته آموزشی:** جهت کاهش عوارض گوارشی بعد از غذا میل شود.",
        "",
        "> **برای فهم بهتر:** این اثر مشابه ترمز گرفتن در سراشیبی تند است.",
        "",
        "> **توضیح تکمیلی:** این اثرات در مدل‌های حیوانی نیز مشاهده شده است.",
      ].join("\n\n");

      const { container } = render(
        <MarkdownRenderer content={canonicalMarkdown} enableLessonCallouts />
      );

      const callouts = container.querySelectorAll(".lesson-callout");
      expect(callouts.length).toBe(9);

      expect(container.querySelector('[data-callout-type="warning"]')).toBeInTheDocument();
      expect(container.querySelector('[data-callout-type="common-mistake"]')).toBeInTheDocument();
      expect(container.querySelector('[data-callout-type="important"]')).toBeInTheDocument();
      expect(container.querySelector('[data-callout-type="clinical-point"]')).toBeInTheDocument();
      expect(container.querySelector('[data-callout-type="contraindication"]')).toBeInTheDocument();
      expect(container.querySelector('[data-callout-type="key-point"]')).toBeInTheDocument();
      expect(container.querySelector('[data-callout-type="educational-tip"]')).toBeInTheDocument();
      expect(container.querySelector('[data-callout-type="understanding"]')).toBeInTheDocument();
      expect(container.querySelector('[data-callout-type="supplementary"]')).toBeInTheDocument();

      // Ensure zero emojis exist anywhere in the rendered container
      expect(container.textContent).not.toMatch(/(?:⚠️|🚨|❗|❌|✅|💡|📌|💊|⛔|🚫|🔑|⭐|🧠|✨|🔴|🟢)/u);
    });

    it("recovers user bug scenario with full medical text and no emoji in rendered output", () => {
      const bugScenario =
        "⚠️ اشتباه رایج در بیماران مبتلا به آسم یا نارسایی قلبی شدید: اگر بتابلاکرها به دلیل برونکواسپاسم یا نارسایی قلبی شدید منع مصرف داشته باشند، برای کنترل تاکیکاردی و فشارخون میتوان از دیلتیازم (Diltiazem) استفاده کرد.";

      const { container } = render(
        <MarkdownRenderer content={bugScenario} enableLessonCallouts />
      );

      const callout = container.querySelector('[data-callout-type="common-mistake"]');
      expect(callout).toBeInTheDocument();
      expect(screen.getByText("اشتباه رایج")).toBeInTheDocument();
      expect(container.textContent).toContain("دیلتیازم (Diltiazem)");
      expect(container.textContent).not.toContain("⚠️");
    });
  });

  describe("GFM Table UI & Lesson Table Regression Suite", () => {
    it("renders markdown tables with clean wrapper, subtle shadow, rounded card and RTL direction", () => {
      const markdownTable = [
        "متن قبل از جدول.",
        "",
        "| نام دارو | دوز استاندارد | سطح شواهد |",
        "| :--- | :--- | :--- |",
        "| کاپتوپریل | ۱۲.۵ میلی‌گرم | A |",
        "| انالاپریل | ۵ میلی‌گرم | A |",
        "",
        "متن بعد از جدول.",
      ].join("\n");

      const { container } = render(
        <MarkdownRenderer content={markdownTable} enableLessonCallouts />
      );

      const tableEl = container.querySelector("table");
      expect(tableEl).toBeInTheDocument();
      expect(tableEl).toHaveAttribute("dir", "rtl");
      expect(tableEl).toHaveClass("border-collapse");
      expect(tableEl).toHaveClass("w-full");

      // Outer wrapper styling
      const wrapperDiv = tableEl?.parentElement;
      expect(wrapperDiv).toBeInTheDocument();
      expect(wrapperDiv).toHaveClass("rounded-card");
      expect(wrapperDiv).toHaveClass("shadow-xs");
      expect(wrapperDiv).toHaveClass("overflow-x-auto");
      expect(wrapperDiv).toHaveClass("my-3.5");
      expect(wrapperDiv).toHaveClass("sm:my-4");
      expect(wrapperDiv).not.toHaveClass("shadow-ambient");

      // Headers and data rows
      const thElements = container.querySelectorAll("th");
      expect(thElements.length).toBe(3);
      expect(thElements[0].textContent).toBe("نام دارو");
      expect(thElements[1].textContent).toBe("دوز استاندارد");
      expect(thElements[2].textContent).toBe("سطح شواهد");

      const tdElements = container.querySelectorAll("td");
      expect(tdElements.length).toBe(6);
      expect(tdElements[0].textContent).toBe("کاپتوپریل");
      expect(tdElements[1].textContent).toBe("۱۲.۵ میلی‌گرم");
      expect(tdElements[2].textContent).toBe("A");
    });

    it("renders medical lesson table with math formulas and bold text inside cells", () => {
      const pharmaTable = [
        "| هورمون | نسبت ترشح | فرمول |",
        "| --- | --- | --- |",
        "| **تیروکسین** | $T_4$ | $V_d = \\frac{D}{C_0}$ |",
      ].join("\n");

      const { container } = render(<MarkdownRenderer content={pharmaTable} />);

      const tableEl = container.querySelector("table");
      expect(tableEl).toBeInTheDocument();
      expect(container.querySelector("strong")?.textContent).toBe("تیروکسین");
      expect(container.querySelectorAll(".katex").length).toBeGreaterThanOrEqual(2);
    });

    it("renders multiline Persian text inside table cells with RTL direction, unicode isolation and right alignment", () => {
      const multilineTable = [
        "| رده دارویی | کاربرد بالینی و دستور مصرف | نکات کلیدی |",
        "| :--- | :--- | :--- |",
        "| مهارکننده ACE | داروی کاپتوپریل برای درمان نارسایی قلبی با کسر تخلیه پایین (HFrEF) تجویز می‌شود و باید با دوز اولیه کم شروع شود تا از افت فشار خون وضعیتی جلوگیری شود. | پایش دقیق سطح سرمی پتاسیم و کراتینین بیمار الزامی است. |",
        "| مسدودکننده گیرنده آنژیوتانسین (ARB) | داروی لوزارتان در بیماران دارای سرفه ناشی از مهارکننده آنزیم مبدل آنژیوتانسین به عنوان جایگزین خط اول تجویز می‌شود. | منع مصرف مطلق در دوران بارداری دارد. |",
      ].join("\n");

      const { container } = render(<MarkdownRenderer content={multilineTable} />);

      const tableEl = container.querySelector("table");
      expect(tableEl).toBeInTheDocument();
      expect(tableEl).toHaveAttribute("dir", "rtl");
      expect(tableEl).toHaveClass("text-right");

      const thElements = container.querySelectorAll("th");
      thElements.forEach((th) => {
        expect(th).toHaveAttribute("dir", "rtl");
        expect(th).toHaveClass("text-right");
        expect(th).toHaveClass("[unicode-bidi:isolate]");
      });

      const tdElements = container.querySelectorAll("td");
      expect(tdElements.length).toBe(6);
      tdElements.forEach((td) => {
        expect(td).toHaveAttribute("dir", "rtl");
        expect(td).toHaveClass("text-right");
        expect(td).toHaveClass("break-words");
        expect(td).toHaveClass("[unicode-bidi:isolate]");
      });

      // Verify Persian content inside multiline cell
      expect(tdElements[1].textContent).toContain("داروی کاپتوپریل برای درمان نارسایی قلبی");
      expect(tdElements[1].textContent).toContain("جلوگیری شود.");
    });

    it("preserves mixed Persian, English tokens, numbers and LaTeX formulas inside table cells without breaking RTL alignment", () => {
      const mixedTable = [
        "| دارو | اندیکاسیون بالینی | دوز و فرمول |",
        "| :--- | :--- | :--- |",
        "| Lisinopril | بیماران با Stage 3 CKD و فشار خون بالای 140/90 mmHg | دوز اولیه $2.5 \\text{ mg}$ روزانه با $GFR > 30$ |",
      ].join("\n");

      const { container } = render(<MarkdownRenderer content={mixedTable} />);

      const tdElements = container.querySelectorAll("td");
      expect(tdElements.length).toBe(3);

      // Cell 0: English drug name
      expect(tdElements[0].textContent).toContain("Lisinopril");
      expect(tdElements[0]).toHaveAttribute("dir", "rtl");

      // Cell 1: Mixed Persian + English + Numbers
      expect(tdElements[1].textContent).toContain("بیماران با Stage 3 CKD و فشار خون بالای 140/90 mmHg");
      expect(tdElements[1]).toHaveAttribute("dir", "rtl");
      expect(tdElements[1]).toHaveClass("[unicode-bidi:isolate]");

      // Cell 2: Mixed with KaTeX math formulas
      expect(tdElements[2].textContent).toContain("دوز اولیه");
      expect(tdElements[2].querySelectorAll(".katex").length).toBeGreaterThanOrEqual(1);
      expect(tdElements[2]).toHaveAttribute("dir", "rtl");
      expect(tdElements[2]).toHaveClass("[unicode-bidi:isolate]");
    });

    it("respects LTR direction mode when explicitly configured", () => {
      const ltrTable = [
        "| Drug | Indication | Dosage |",
        "| :--- | :--- | :--- |",
        "| Captopril | Heart Failure | 6.25 mg tid |",
      ].join("\n");

      const { container } = render(<MarkdownRenderer content={ltrTable} dir="ltr" />);

      const tableEl = container.querySelector("table");
      expect(tableEl).toHaveAttribute("dir", "ltr");
      expect(tableEl).toHaveClass("text-left");

      const thElements = container.querySelectorAll("th");
      thElements.forEach((th) => {
        expect(th).toHaveAttribute("dir", "ltr");
        expect(th).toHaveClass("text-left");
      });

      const tdElements = container.querySelectorAll("td");
      tdElements.forEach((td) => {
        expect(td).toHaveAttribute("dir", "ltr");
        expect(td).toHaveClass("text-left");
      });
    });
  });

  describe("Sprint Audit Regression & Educational Rendering Invariant Suite", () => {
    it("1. unwraps medical drug name 'Lisinopril' from backticks without terminal code box", () => {
      const text = "داروی `Lisinopril` از مهارکننده‌های ACE است.";
      const { container } = render(<MarkdownRenderer content={text} />);

      expect(container.textContent).toContain("Lisinopril");
      // Must be plain text, NOT rendered as <code> tag
      expect(container.querySelector("code")).toBeNull();
    });

    it("2. unwraps biomedical acronym 'GFR' and 'Stage 3 CKD' from backticks", () => {
      const text = "در بیماران با `Stage 3 CKD` و `GFR` کمتر از ۳۰ نیاز به تعدیل دوز است.";
      const { container } = render(<MarkdownRenderer content={text} />);

      expect(container.textContent).toContain("Stage 3 CKD");
      expect(container.textContent).toContain("GFR");
      expect(container.querySelector("code")).toBeNull();
    });

    it("3. unwraps dosages and units ('10 mg/kg') from backticks", () => {
      const text = "دوز دارو `10 mg/kg` به صورت منقسم تجویز می‌شود.";
      const { container } = render(<MarkdownRenderer content={text} />);

      expect(container.textContent).toContain("10 mg/kg");
      expect(container.querySelector("code")).toBeNull();
    });

    it("4. strictly preserves real programming code (const x = 10;) wrapped in code styling", () => {
      const text = "کد جاوااسکریپت `const x = 10;` را مشاهده کنید.";
      const { container } = render(<MarkdownRenderer content={text} />);

      const codeEl = container.querySelector("code");
      expect(codeEl).toBeInTheDocument();
      expect(codeEl?.textContent).toBe("const x = 10;");
      expect(codeEl).toHaveClass("bg-slate-100");
    });

    it("5. renders code blocks in clean light-first style without harsh black background in light mode", () => {
      const text = "```json\n{\n  \"dose\": \"10mg\"\n}\n```";
      const { container } = render(<MarkdownRenderer content={text} />);

      const preEl = container.querySelector("pre");
      expect(preEl).toBeInTheDocument();
      expect(preEl).toHaveClass("bg-slate-100/90");
      expect(preEl).toHaveClass("rounded-card");
      expect(preEl).not.toHaveClass("bg-slate-900/90");
    });

    it("6. renders standard Unicode arrows (→, ←, ↔, ⇒, ⇐, ⇌, ↑, ↓)", () => {
      const text = "فشار خون بالا → افزایش پس‌بار ⇒ نارسایی قلبی و واکنش A ⇌ B";
      const { container } = render(<MarkdownRenderer content={text} />);

      expect(container.textContent).toContain("→");
      expect(container.textContent).toContain("⇒");
      expect(container.textContent).toContain("⇌");
    });

    it("7. renders Dingbat typography arrows (➔, ➡, ➜, ➢, ➤) seamlessly", () => {
      const text = "مرحله ۱ ➔ مرحله ۲ ➡ مرحله ۳ ➜ نتیجه نهایی ➢ بررسی ➤ پایان";
      const { container } = render(<MarkdownRenderer content={text} />);

      expect(container.textContent).toContain("➔");
      expect(container.textContent).toContain("➡");
      expect(container.textContent).toContain("➜");
      expect(container.textContent).toContain("➢");
      expect(container.textContent).toContain("➤");
    });

    it("8. preserves Persian Zero Width Joiner (ZWJ / \\u200D)", () => {
      const text = "می‌شود\u200D در متون فارسی با اتصال مجازی";
      const { container } = render(<MarkdownRenderer content={text} />);

      expect(container.textContent).toContain("\u200D");
    });

    it("9. renders Persian + English + Arrow without breaking text order", () => {
      const text = "افزایش فشار خون → افزایش afterload → نارسایی بطن چپ";
      const { container } = render(<MarkdownRenderer content={text} />);

      expect(container.textContent).toContain("افزایش فشار خون");
      expect(container.textContent).toContain("afterload");
      expect(container.textContent).toContain("نارسایی بطن چپ");
    });

    it("10. safely normalizes raw un-delimited LaTeX arrows and symbols outside math ($...$)", () => {
      const text = "دارو \\rightarrow گیرنده و افزایش فشار \\uparrow و کاهش \\downarrow و علامت \\pm 5";
      const { container } = render(<MarkdownRenderer content={text} />);

      expect(container.textContent).toContain("دارو → گیرنده");
      expect(container.textContent).toContain("افزایش فشار ↑");
      expect(container.textContent).toContain("کاهش ↓");
      expect(container.textContent).toContain("± 5");
      expect(container.textContent).not.toContain("\\rightarrow");
      expect(container.textContent).not.toContain("\\uparrow");
    });

    it("11. renders 'نکته بالینی' callout correctly", () => {
      const text = "> **نکته بالینی:** مصرف متوپرولول در آسم منع مصرف دارد.";
      const { container } = render(
        <MarkdownRenderer content={text} enableLessonCallouts />
      );

      const callout = container.querySelector('[data-callout-type="clinical-point"]');
      expect(callout).toBeInTheDocument();
      expect(container.textContent).toContain("نکته بالینی");
    });

    it("12. renders legacy emoji '💡 نکته بالینی:' callout without prefix collision", () => {
      const rawText = "> 💡 **نکته بالینی:** دوز را به آرامی تیتره کنید.";
      const normalized = normalizeEducationalContent(rawText);
      const { container } = render(
        <MarkdownRenderer content={normalized} enableLessonCallouts />
      );

      const callout = container.querySelector('[data-callout-type="clinical-point"]');
      expect(callout).toBeInTheDocument();
      expect(container.textContent).not.toContain("💡");
      expect(container.textContent).toContain("دوز را به آرامی تیتره کنید.");
      expect(container.textContent).not.toContain("بالینی: دوز");
    });

    it("13. gracefully handles malformed/unbalanced backticks without desynchronizing", () => {
      const text = "متن با یک بک‌تیک تک ` بازمانده و فرمول $T_4$ در ادامه";
      const { container } = render(<MarkdownRenderer content={text} />);

      expect(container.textContent).toContain("متن با یک بک‌تیک تک");
      expect(container.querySelectorAll(".katex").length).toBe(1);
    });

    it("14. renders table with arrows inside cells cleanly", () => {
      const tableText = [
        "| فرایند | جهت اثر |",
        "| :--- | :--- |",
        "| تجویز بتابلاکر | ↓ ضربان قلب ➔ ↓ برون‌ده |",
      ].join("\n");

      const { container } = render(<MarkdownRenderer content={tableText} />);

      const td = container.querySelectorAll("td");
      expect(td[1].textContent).toContain("↓ ضربان قلب ➔ ↓ برون‌ده");
    });

    it("15. renders inline math alongside plain text arrows", () => {
      const text = "غلظت $C_{max}$ در زمان $T_{max}$ حاصل می‌شود → اثر درمانی";
      const { container } = render(<MarkdownRenderer content={text} />);

      expect(container.querySelectorAll(".katex").length).toBe(2);
      expect(container.textContent).toContain("→ اثر درمانی");
    });

    it("16. renders block math with LaTeX arrows properly", () => {
      const text = "$$\nA \\to B \\Rightarrow C\n$$";
      const { container } = render(<MarkdownRenderer content={text} />);

      expect(container.querySelector(".katex-display")).toBeInTheDocument();
    });
  });

  describe("Chemical Structure Markdown Integration & Zero-Regression Suite", () => {
    it("1. renders YAML-style ```chemical block into ChemicalStructureBlock", async () => {
      const markdown = [
        "# شیمی دارویی بی‌حس‌کننده‌ها",
        "",
        "```chemical",
        "name: لیدوکائین (Lidocaine)",
        "smiles: CCN(CC)CC(=O)Nc1c(C)cccc1C",
        "formula: C14H22N2O",
        "weight: 234.34",
        "class: بی‌حس‌کننده موضعی",
        "sar:",
        "  - پیوند آمیدی: مقاومت بیشتر در برابر استرازها",
        "```",
      ].join("\n");

      const { container } = render(<MarkdownRenderer content={markdown} />);

      expect(await screen.findByText("لیدوکائین (Lidocaine)")).toBeInTheDocument();
      expect(await screen.findByText("C14H22N2O")).toBeInTheDocument();
      expect(await screen.findByText(/پیوند آمیدی/)).toBeInTheDocument();
      expect(container.querySelector("svg")).toBeInTheDocument();
    });

    it("2. renders JSON-style ```chemical block", async () => {
      const jsonMarkdown = [
        "```chemical",
        JSON.stringify({
          compoundName: "پروکائین (Procaine)",
          smiles: "CCN(CC)CCOC(=O)c1ccc(N)cc1",
          formula: "C13H20N2O2",
          molecularWeight: 236.31,
          drugClass: "استری",
        }),
        "```",
      ].join("\n");

      render(<MarkdownRenderer content={jsonMarkdown} />);

      expect(await screen.findByText("پروکائین (Procaine)")).toBeInTheDocument();
      expect(await screen.findByText("C13H20N2O2")).toBeInTheDocument();
    });

    it("3. renders raw ```smiles block", async () => {
      const smilesMarkdown = [
        "```smiles",
        "CCN(CC)CC(=O)Nc1c(C)cccc1C # لیدوکائین",
        "```",
      ].join("\n");

      render(<MarkdownRenderer content={smilesMarkdown} />);

      expect(await screen.findByText("لیدوکائین")).toBeInTheDocument();
    });

    it("4. preserves standard programming code blocks without converting to chemical (ZERO REGRESSION)", () => {
      const codeMarkdown = [
        "```typescript",
        "const x: number = 42;",
        "console.log(x);",
        "```",
        "",
        "```python",
        "def hello():",
        "    return 'world'",
        "```",
        "",
        "کد درون خطی `npm install` و فرمول $T_4$",
      ].join("\n");

      const { container } = render(<MarkdownRenderer content={codeMarkdown} />);

      expect(container.textContent).toContain("const x: number = 42;");
      expect(container.textContent).toContain("def hello():");
      expect(container.textContent).toContain("npm install");
      expect(container.querySelectorAll("pre").length).toBe(2);
      expect(container.querySelectorAll(".katex").length).toBe(1);
    });

    it("5. renders callouts, GFM tables, and math alongside chemical structures cleanly", async () => {
      const complexDoc = [
        "> **نکته کلیدی:** لیدوکائین نمونه بارز بی‌حس‌کننده آمیدی است.",
        "",
        "```chemical",
        "name: لیدوکائین (Lidocaine)",
        "smiles: CCN(CC)CC(=O)Nc1c(C)cccc1C",
        "formula: C14H22N2O",
        "weight: 234.34",
        "```",
        "",
        "| دارو | دسته | نیمه‌عمر |",
        "| :--- | :--- | :--- |",
        "| لیدوکائین | آمید | $1.5\\text{ hr}$ |",
      ].join("\n");

      const { container } = render(
        <MarkdownRenderer content={complexDoc} enableLessonCallouts />,
      );

      expect(screen.getByText("نکته کلیدی")).toBeInTheDocument();
      expect(await screen.findByText("لیدوکائین (Lidocaine)")).toBeInTheDocument();
      expect(container.querySelector("table")).toBeInTheDocument();
      expect(container.querySelectorAll(".katex").length).toBeGreaterThan(0);
    });
  });

  describe("Architectural AI Content Normalization & Newline Suite", () => {
    it("1. converts escaped newlines (\\n and \\r\\n) into real newlines outside code and math", () => {
      const input = "خط اول\\nخط دوم\\r\\n\\n- مورد ۱\\n- مورد ۲";
      const normalized = normalizeRichContent(input);
      expect(normalized).toBe("خط اول\nخط دوم\n\n- مورد ۱\n- مورد ۲");
    });

    it("2. preserves programming code blocks containing literal \\n without normalization", () => {
      const input = "متن عادی\\n\n```javascript\nconst str = \"hello\\nworld\";\n```";
      const normalized = normalizeRichContent(input);
      expect(normalized).toContain("const str = \"hello\\nworld\";");
    });

    it("3. preserves LaTeX math commands starting with \\n (e.g. \\nabla, \\neq, \\nu, \\notin)", () => {
      const input = "معادله $\\nabla \\cdot E = \\frac{\\rho}{\\varepsilon_0}$ و $A \\neq B$ و $\\nu$";
      const normalized = normalizeRichContent(input);
      expect(normalized).toContain("\\nabla");
      expect(normalized).toContain("\\neq");
      expect(normalized).toContain("\\nu");
    });

    it("4. unwraps JSON string literal wrappers and normalizes escaped quotes", () => {
      const input = "\"متن آزمایشی با \\\"نقل قول\\\" و \\n سطر دوم\"";
      const normalized = normalizeRichContent(input);
      expect(normalized).toBe("متن آزمایشی با \"نقل قول\" و \n سطر دوم");
    });

    it("5. normalizes escaped tabs (\\t) outside code", () => {
      const input = "متن قبل\\tمتن بعد";
      const normalized = normalizeRichContent(input);
      expect(normalized).toBe("متن قبل متن بعد");
    });

    it("6. converts literal \\newline outside math to actual newline", () => {
      const input = "خط اول \\newline خط دوم";
      const normalized = normalizeRichContent(input);
      expect(normalized).toBe("خط اول \n خط دوم");
    });
  });

  describe("Bidirectional & Biomedical Notation Suite", () => {
    it("1. renders mixed Persian and English biomedical terms with bidi isolation", () => {
      const text = "دوز اولیه Lisinopril در بیماران با Stage 3 CKD مقدار 10 mg/kg است.";
      const { container } = render(<RichContent content={text} />);

      expect(container.textContent).toContain("Lisinopril");
      expect(container.textContent).toContain("Stage 3 CKD");
      expect(container.textContent).toContain("10 mg/kg");
      expect(container.querySelector(".rich-content-full")).toHaveAttribute("dir", "rtl");
    });

    it("2. renders Greek letters and subscript chemistry formulas ($CO_2$, $\\alpha$, $\\beta$)", () => {
      const text = "تولید $CO_2$ و فعال‌سازی گیرنده $\\alpha_2$ و $\\beta_1$ در بدن.";
      const { container } = render(<RichContent content={text} />);

      const katexElements = container.querySelectorAll(".katex");
      expect(katexElements.length).toBe(3);
    });

    it("3. isolates directionality on table cells and list items", () => {
      const markdown = "| دارو | دوز |\n| :--- | :--- |\n| Propranolol | 40 mg/day |\n\n- مصرف Metformin در CKD";
      const { container } = render(<RichContent content={markdown} />);

      const th = container.querySelector("th");
      expect(th?.className).toContain("[unicode-bidi:isolate]");
      const td = container.querySelector("td");
      expect(td?.className).toContain("[unicode-bidi:isolate]");
      const li = container.querySelector("li");
      expect(li?.className).toContain("[unicode-bidi:isolate]");
    });
  });

  describe("Inline Mode Invariant Suite", () => {
    it("1. renders single line content cleanly as inline span", () => {
      const { container } = render(<RichContent content="متن کوتاه درون‌خطی" inline />);
      const inlineSpan = container.querySelector(".rich-content-inline");
      expect(inlineSpan).toBeInTheDocument();
      expect(inlineSpan?.textContent).toBe("متن کوتاه درون‌خطی");
    });

    it("2. preserves linebreaks in multiline inline content without silent collapsing", () => {
      const multiline = "سطر اول درون‌خطی\nسطر دوم درون‌خطی";
      const { container } = render(<RichContent content={multiline} inline />);
      const pSpan = container.querySelector(".rich-content-inline p, .rich-content-inline span");
      expect(pSpan).toBeInTheDocument();
      expect(container.textContent).toContain("سطر اول درون‌خطی");
      expect(container.textContent).toContain("سطر دوم درون‌خطی");
    });

    it("3. renders LaTeX math in inline mode", () => {
      const text = "هورمون $T_4$ و $T_3$ درون متن";
      const { container } = render(<RichContent content={text} inline />);
      expect(container.querySelectorAll(".katex").length).toBe(2);
    });
  });

  describe("Educational View Invariant Integration Suite", () => {
    it("1. renders multiline Flashcard front and back with lists and math formulas", () => {
      const front = "مکانیسم اثر داروهای **ACE Inhibitor** چیست؟\n- مهار تبدیل $T_4$ یا آنژیوتانسین";
      const back = "۱. مهار آنزیم ACE\n۲. کاهش ترشح آلدوسترون و یون $Na^+$\n۳. افزایش غلظت برادی‌کینین (Bradykinin)";

      const { container: frontContainer } = render(<RichContent content={front} />);
      const { container: backContainer } = render(<RichContent content={back} />);

      expect(frontContainer.querySelectorAll(".katex").length).toBe(1);
      expect(frontContainer.querySelector("ul")).toBeInTheDocument();
      expect(backContainer.querySelectorAll(".katex").length).toBe(1);
      expect(backContainer.textContent).toContain("Bradykinin");
    });

    it("2. renders Quiz questions, choices, and explanations with math and bidi", () => {
      const question = "کدام هورمون مستقیماً ترشح $T_4$ را از تیروئید تحریک می‌کند؟";
      const choiceA = "هورمون $TSH$ هیپوفیز قدامی";
      const choiceB = "داروی Lisinopril با دوز 10 mg/kg";
      const explanation = "توضیح: هورمون TSH ترشح $T_4$ و $T_3$ را تنظیم می‌کند.\\n\\nنکته تست: $TSH$ دقیق‌ترین مارکر عملکرد تیروئید است.";

      const { container: qContainer } = render(<RichContent content={question} />);
      const { container: cAContainer } = render(<RichContent inline content={choiceA} />);
      const { container: cBContainer } = render(<RichContent inline content={choiceB} />);
      const { container: expContainer } = render(<RichContent content={explanation} />);

      expect(qContainer.querySelectorAll(".katex").length).toBe(1);
      expect(cAContainer.querySelectorAll(".katex").length).toBe(1);
      expect(cBContainer.textContent).toContain("Lisinopril");
      expect(expContainer.querySelectorAll(".katex").length).toBe(3);
      expect(expContainer.textContent).toContain("نکته تست:");
    });

    it("3. renders Review Summary categories and comparisons with full formatting", () => {
      const overview = "خلاصه مروری:\\n- نکته ۱: اثر بر گیرنده $\\beta_1$\\n- نکته ۲: متابولیسم کبدی با آنزیم CYP3A4";
      const comparisonA = "داروی $T_4$ (لووتیروکسین)";
      const comparisonB = "داروی $T_3$ (لیوتیرونین)";
      const diff = "نیمه‌عمر $T_4$ حدود ۷ روز است در مقایسه با ۱ روز برای $T_3$.";

      const { container: ovContainer } = render(<RichContent content={overview} />);
      const { container: compAContainer } = render(<RichContent inline content={comparisonA} />);
      const { container: compBContainer } = render(<RichContent inline content={comparisonB} />);
      const { container: diffContainer } = render(<RichContent inline content={diff} />);

      expect(ovContainer.querySelectorAll(".katex").length).toBe(1);
      expect(ovContainer.querySelector("ul")).toBeInTheDocument();
      expect(compAContainer.querySelectorAll(".katex").length).toBe(1);
      expect(compBContainer.querySelectorAll(".katex").length).toBe(1);
      expect(diffContainer.querySelectorAll(".katex").length).toBe(2);
    });
  });

  describe("Real-World Educational Content Display Issues Suite", () => {
    it("Problem 1: unwraps raw JSON lesson content into markdown heading and text", () => {
      const rawJson = JSON.stringify({
        kind: "session",
        title: "جلسه ۲: خواص فیزیکی و اهمیت تجاری آلکین‌ها",
        contentMarkdown: "# جلسه ۲: خواص فیزیکی و اهمیت تجاری آلکین‌ها\n\nآلکین‌ها هیدروکربن‌های سیرنشده هستند.",
      });

      const { container } = render(<RichContent content={rawJson} />);

      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("جلسه ۲: خواص فیزیکی و اهمیت تجاری آلکین‌ها");
      expect(screen.getByText("آلکین‌ها هیدروکربن‌های سیرنشده هستند.")).toBeInTheDocument();
      expect(container.textContent).not.toContain('"kind": "session"');
    });

    it("Problem 2: renders chemistry reaction equations with subscripts and \\text properly without character wrapping or corruption", () => {
      const chemistryEquation = "$$\n\\text{CaC}_2 + 2\\text{H}_2\\text{O} \\longrightarrow \\text{HC}\\equiv\\text{CH} + \\text{Ca(OH)}_2\n$$";
      const { container } = render(<RichContent content={chemistryEquation} />);

      const katexDisplay = container.querySelector(".katex-display");
      expect(katexDisplay).toBeInTheDocument();
      expect(container.querySelectorAll(".katex").length).toBeGreaterThan(0);
      expect(container.textContent).not.toContain("textCaC");
    });

    it("Problem 3: renders decimals and LaTeX unit formula ($0.77 \\text{ g/cm}^3$) without delimiter corruption", () => {
      const text = "0.62 تا $0.77 \\text{ g/cm}^3$";
      const { container } = render(<RichContent content={text} />);

      expect(container.textContent).toContain("0.62 تا");
      const katexElement = container.querySelector(".katex");
      expect(katexElement).toBeInTheDocument();
      expect(container.textContent).not.toContain("$0.77");
    });
  });

  describe("Verification Audit: Exact Reported Fixtures & False-Positive Guard Suite", () => {
    it("Fixture 1: renders full lesson with chemistry reaction, decimals, and LaTeX formula without corruption", () => {
      const fixture1 = `# جلسه ۲: خواص فیزیکی و اهمیت تجاری آلکین‌ها
## نقطه جوش و چگالی
نقاط جوش آلکین‌ها تقریباً مشابه آلکان‌ها و آلکن‌هایی با اسکلت کربنی مشابه است.
چگالی آنها نیز معمولاً کمتر از آب است، بین
0.62 تا $0.77 \\text{ g/cm}^3$.
$$
\\mathrm{CaC_2 + 2H_2O \\rightarrow HC\\equiv CH + Ca(OH)_2}
$$`;

      const { container } = render(<RichContent content={fixture1} />);

      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("جلسه ۲: خواص فیزیکی و اهمیت تجاری آلکین‌ها");
      expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("نقطه جوش و چگالی");
      expect(container.textContent).toContain("0.62 تا");
      expect(container.querySelector(".katex-display")).toBeInTheDocument();
      expect(container.querySelectorAll(".katex").length).toBeGreaterThanOrEqual(2);
      expect(container.textContent).not.toContain("textCaC");
      expect(container.textContent).not.toContain("$0.77");
    });

    it("Fixture 2: unwraps raw JSON object payload cleanly into educational markdown", () => {
      const fixture2 = JSON.stringify({
        kind: "session",
        title: "جلسه ۲: خواص فیزیکی و اهمیت تجاری آلکین‌ها",
        contentMarkdown: "# جلسه ۲: خواص فیزیکی و اهمیت تجاری آلکین‌ها",
      });

      const { container } = render(<RichContent content={fixture2} />);

      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("جلسه ۲: خواص فیزیکی و اهمیت تجاری آلکین‌ها");
      expect(container.textContent).not.toContain('"kind": "session"');
      expect(container.textContent).not.toContain('"contentMarkdown"');
    });

    it("Fixture 3: unwraps raw JSON object with citationChunkIds metadata cleanly", () => {
      const fixture3 = JSON.stringify({
        kind: "session",
        title: "جلسه ۲",
        contentMarkdown: "# جلسه ۲",
        citationChunkIds: [
          "6945baa6-20b8-4ea3-89f8-8ba26f731440",
          "5de9a319-ed47-40c0-b2e8-c1fa7238faf3",
        ],
      });

      const { container } = render(<RichContent content={fixture3} />);

      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("جلسه ۲");
      expect(container.textContent).not.toContain("citationChunkIds");
      expect(container.textContent).not.toContain("6945baa6-20b8-4ea3-89f8-8ba26f731440");
    });

    it("False-Positive Guard 1: strictly preserves in-text educational drug UUIDs without stripping", () => {
      const inTextUuid = "شناسه دارویی 6945baa6-20b8-4ea3-89f8-8ba26f731440 در سامانه ثبت شده است.";
      const { container } = render(<RichContent content={inTextUuid} />);

      expect(container.textContent).toContain("شناسه دارویی 6945baa6-20b8-4ea3-89f8-8ba26f731440 در سامانه ثبت شده است.");
    });

    it("False-Positive Guard 2: does NOT treat standalone price ($0.77) as LaTeX math", () => {
      const priceText = "قیمت دارو $0.77 است.";
      const { container } = render(<RichContent content={priceText} />);

      expect(container.textContent).toContain("0.77");
      expect(container.querySelectorAll(".katex").length).toBe(0);
    });

    it("False-Positive Guard 3: strictly preserves legitimate math ($E = mc^2$)", () => {
      const mathText = "فرمول معروف انیشتین $E = mc^2$ است.";
      const { container } = render(<RichContent content={mathText} />);

      expect(container.querySelectorAll(".katex").length).toBe(1);
      expect(container.textContent).not.toContain("$E = mc^2$");
    });

    it("Backward Compatibility Matrix: 10 input varieties render correctly without regression", () => {
      // 1. Healthy legacy markdown
      const c1 = render(<RichContent content="# عنوان درس\n\nمتن ساده فارسی بدون فرمول." />).container;
      expect(c1.querySelector("h1")?.textContent).toBe("عنوان درس");

      // 2. Inline math
      const c2 = render(<RichContent content="غلظت یون $Ca^{2+}$ در سلول" />).container;
      expect(c2.querySelectorAll(".katex").length).toBe(1);

      // 3. Block math
      const c3 = render(<RichContent content={"فرمول کلیرانس:\n\n$$\nCL = \\frac{Dose}{AUC}\n$$"} />).container;
      expect(c3.querySelector(".katex-display")).toBeInTheDocument();

      // 4. Mixed Persian + English
      const c4 = render(<RichContent content="داروی Lisinopril برای درمان Stage 3 CKD با دوز 10 mg/kg تجویز می‌شود." />).container;
      expect(c4.textContent).toContain("Lisinopril");
      expect(c4.textContent).toContain("10 mg/kg");

      // 5. Plain text with no math
      const c5 = render(<RichContent content="یک متن کاملاً معمولی بدون هیچ فرمولی." />).container;
      expect(c5.textContent).toContain("یک متن کاملاً معمولی بدون هیچ فرمولی.");

      // 6. New JSON session format
      const c6 = render(<RichContent content='{"kind":"session","title":"سشن جدید","contentMarkdown":"# سشن جدید\\n\\nمحتوا"}' />).container;
      expect(c6.querySelector("h1")?.textContent).toBe("سشن جدید");

      // 7. Legacy JSON session format with sessions array
      const c7 = render(<RichContent content='{"sessions":[{"index":0,"title":"سشن قدیم","contentMarkdown":"# سشن قدیم"}]}' />).container;
      expect(c7.querySelector("h1")?.textContent).toBe("سشن قدیم");

      // 8. Malformed JSON with contentMarkdown
      const c8 = render(<RichContent content='{"kind":"session","title":"ناقص","contentMarkdown":"# تیتر سالم در جی‌سان ناقص","citationChunkIds":' />).container;
      expect(c8.querySelector("h1")?.textContent).toBe("تیتر سالم در جی‌سان ناقص");

      // 9. Plain text that happens to start with {
      const c9 = render(<RichContent content="{ این یک متن پرانتزی ساده است }" />).container;
      expect(c9.textContent).toContain("{ این یک متن پرانتزی ساده است }");

      // 10. Normal text with regular UUID in paragraph
      const c10 = render(<RichContent content="کد رهگیری: e4b6c8a2-1d3f-4e5a-8b7c-9d0e1f2a3b4c را یادداشت کنید." />).container;
      expect(c10.textContent).toContain("e4b6c8a2-1d3f-4e5a-8b7c-9d0e1f2a3b4c");
    });
  });

  describe("LaTeX Plain-Text Unwrapped & Math Isolation Regression Suite", () => {
    it("1. unwraps \\text{Stage 3} outside math into clean 'Stage 3' without literal text or slashes", () => {
      const text = "داروی Lisinopril در بیماران \\text{Stage 3} تجویز می‌شود.";
      const { container } = render(<RichContent content={text} />);

      expect(container.textContent).toContain("داروی Lisinopril در بیماران Stage 3 تجویز می‌شود.");
      expect(container.textContent).not.toContain("\\text");
      expect(container.textContent).not.toContain("text{");
    });

    it("2. unwraps \\text{10 mg} outside math into clean '10 mg'", () => {
      const text = "دوز دارو برابر \\text{10 mg} در روز است.";
      const { container } = render(<RichContent content={text} />);

      expect(container.textContent).toContain("دوز دارو برابر 10 mg در روز است.");
      expect(container.textContent).not.toContain("\\text");
      expect(container.textContent).not.toContain("text{");
    });

    it("3. unwraps \\text{کلسیم} outside math into clean 'کلسیم'", () => {
      const text = "غلظت یون \\text{کلسیم} در سرم پایش شود.";
      const { container } = render(<RichContent content={text} />);

      expect(container.textContent).toContain("غلظت یون کلسیم در سرم پایش شود.");
      expect(container.textContent).not.toContain("\\text");
      expect(container.textContent).not.toContain("text{");
    });

    it("4. unwraps \\text{mg/dL} outside math into clean 'mg/dL'", () => {
      const text = "واحد غلظت به صورت \\text{mg/dL} گزارش می‌شود.";
      const { container } = render(<RichContent content={text} />);

      expect(container.textContent).toContain("واحد غلظت به صورت mg/dL گزارش می‌شود.");
      expect(container.textContent).not.toContain("\\text");
      expect(container.textContent).not.toContain("text{");
    });

    it("5. does NOT show literal word 'text' for unclosed \\text{ g/cm}^3 outside math", () => {
      const text = "چگالی محاسبه شده برابر \\text{ g/cm}^3 است.";
      const { container } = render(<RichContent content={text} />);

      expect(container.textContent).toContain("چگالی محاسبه شده برابر  g/cm^3 است.");
      expect(container.textContent).not.toContain("text");
    });

    it("6. strictly preserves \\text{...} inside math ($...$ and $$...$$) for KaTeX rendering", () => {
      const mathText = "فرمول $\\text{CaC}_2$ و مرحله $\\text{Stage 3}$ و دوز $\\text{10 mg}$ و یون $\\text{کلسیم}$ در محیط ریاضی:";
      const { container } = render(<RichContent content={mathText} />);

      const katexElements = container.querySelectorAll(".katex");
      expect(katexElements.length).toBe(4);
      expect(container.textContent).not.toContain("$\\text");
    });

    it("7. strictly preserves normal educational English sentences containing the word 'text'", () => {
      const normalText = "This is text in the lesson. Please read the textbook carefully.";
      const { container } = render(<RichContent content={normalText} />);

      expect(container.textContent).toContain("This is text in the lesson. Please read the textbook carefully.");
    });
  });

  describe("Chemical Fallback & Resilience Suite", () => {
    it("renders ChemicalFallbackBlock when chemical code block cannot be parsed instead of raw inline code", async () => {
      const malformedChemical = [
        "در زیر ساختاری نامعتبر آمده است:",
        "```chemical",
        "invalid_key_without_structure_or_smiles: hello",
        "```",
        "متن پس از ساختار.",
      ].join("\n");

      const { findByTestId } = render(
        <MarkdownRenderer content={malformedChemical} />
      );

      const fallback = await findByTestId("chemical-fallback-block");
      expect(fallback).toBeInTheDocument();
      expect(fallback).toHaveAttribute("data-raw-language", "chemical");
      expect(fallback.textContent).toContain("ساختار مولکولی");
      expect(fallback.textContent).toContain("اطلاعات ساختار یا فرمول شیمیایی به صورت متن فنی ذخیره شده است.");
    });

    it("renders ChemicalFallbackBlock when reaction code block cannot be parsed", async () => {
      const malformedReaction = [
        "در زیر واکنشی نامعتبر آمده است:",
        "```reaction",
        "broken_reaction_payload: ???",
        "```",
      ].join("\n");

      const { findByTestId } = render(
        <MarkdownRenderer content={malformedReaction} />
      );

      const fallback = await findByTestId("chemical-fallback-block");
      expect(fallback).toBeInTheDocument();
      expect(fallback).toHaveAttribute("data-raw-language", "reaction");
      expect(fallback.textContent).toContain("واکنش یا نمودار شیمیایی");
    });
  });

  describe("Biomedical Math Formulas & False-Positive Guard Suite", () => {
    it("1. renders required biomedical formulas ($\\beta_1$, $\\alpha_2$, $Na^+$, $K^+$, $EC_{50}$) as KaTeX without raw dollar signs", () => {
      const text = "گیرنده‌های $\\beta_1$ و $\\alpha_2$ با پمپ $Na^+$ و $K^+$ تبادل دارند و مقدار $EC_{50}$ تعیین شد.";
      const { container } = render(<RichContent content={text} inline />);

      const katexElements = container.querySelectorAll(".katex");
      expect(katexElements.length).toBe(5);

      // Verify no raw LaTeX delimiters remain
      expect(container.textContent).not.toContain("$\\beta_1$");
      expect(container.textContent).not.toContain("$\\alpha_2$");
      expect(container.textContent).not.toContain("$Na^+$");
      expect(container.textContent).not.toContain("$K^+$");
      expect(container.textContent).not.toContain("$EC_{50}$");

      // Verify Persian text intact
      expect(container.textContent).toContain("گیرنده‌های");
      expect(container.textContent).toContain("تبادل دارند");
      expect(container.textContent).toContain("تعیین شد.");
    });

    it("2. renders formulas in mixed Persian and English educational context with subscripts and superscripts", () => {
      const text = "In cardiology, $\\beta_1$ stimulation increases cAMP, whereas $\\alpha_2$ decreases it. Ions: $Na^+$ and $K^+$. Potency parameter: $EC_{50}$.";
      const { container } = render(<RichContent content={text} />);

      const katexElements = container.querySelectorAll(".katex");
      expect(katexElements.length).toBe(5);
      expect(container.textContent).toContain("In cardiology,");
      expect(container.textContent).toContain("stimulation increases cAMP");
    });

    it("3. strictly preserves standalone currency ($100, $100 USD) without treating as math", () => {
      const text = "قیمت دوره $100 یا $100 USD است.";
      const { container } = render(<RichContent content={text} inline />);

      expect(container.querySelectorAll(".katex").length).toBe(0);
      expect(container.textContent).toContain("$100");
    });

    it("4. strictly preserves inline code (`$100`, `$\\beta_1$`) without math rendering", () => {
      const text = "کد درون‌خطی `$100` و متغیر `$\\beta_1$` در فایل تنظیمات.";
      const { container } = render(<RichContent content={text} inline />);

      expect(container.querySelectorAll(".katex").length).toBe(0);
      const codeElements = container.querySelectorAll("code");
      expect(codeElements.length).toBe(2);
      expect(codeElements[0].textContent).toBe("$100");
      expect(codeElements[1].textContent).toBe("$\\beta_1$");
    });

    it("5. strictly preserves URLs and identifiers without unintended math transformation", () => {
      const text = "لینک مستندات: https://avana.ir/api/v1/courses/$id و شناسه doc-9b1deb4d.";
      const { container } = render(<RichContent content={text} inline />);

      expect(container.querySelectorAll(".katex").length).toBe(0);
      expect(container.textContent).toContain("https://avana.ir/api/v1/courses/$id");
      expect(container.textContent).toContain("doc-9b1deb4d");
    });

    it("6. correctly renders numeric math expressions like $1.17$ and $0.12$ without currency corruption", () => {
      const text = "چگالی محلول $1.17$ و ضریب معادل سدیم کلرید $0.12$ تعیین شده است.";
      const { container } = render(<RichContent content={text} />);

      const katexElements = container.querySelectorAll(".katex");
      expect(katexElements.length).toBe(2);
      expect(container.textContent).not.toContain("\\$1.17");
      expect(container.textContent).not.toContain("\\$0.12");
      expect(container.textContent).toContain("چگالی محلول");
      expect(container.textContent).toContain("تعیین شده است.");
    });

    it("7. correctly renders arithmetic equations ($6.0 + 3.0 = 9.0$ and $39 + 35.5 = 74.5$)", () => {
      const text = "مجموع اعداد HLB حاصل برابر است با $6.0 + 3.0 = 9.0$ و وزن مولکولی $39 + 35.5 = 74.5$ است.";
      const { container } = render(<RichContent content={text} />);

      const katexElements = container.querySelectorAll(".katex");
      expect(katexElements.length).toBe(2);
      expect(container.textContent).not.toContain("\\$6.0");
      expect(container.textContent).not.toContain("\\$39");
    });

    it("8. safely fixes hyphenation hints in math mode ($0.2\\-\\mu m$)", () => {
      const text = "فیلتراسیون از طریق فیلتر $0.2\\-\\mu m$ انجام می‌شود.";
      const { container } = render(<RichContent content={text} />);

      const katexElements = container.querySelectorAll(".katex");
      expect(katexElements.length).toBe(1);
      expect(container.textContent).toContain("فیلتراسیون از طریق فیلتر");
    });

    it("9. renders block math ($$...$$) alongside multiple inline formulas and Persian text", () => {
      const text = `فشار اسمزی با رابطه زیر محاسبه می‌شود:

$$
\\pi V = i n_2 RT
$$

که در آن $\\pi$ فشار اسمزی و $i$ ضریب وان‌ت‌هوف است. اگر دوز دارو $0.5$ گرم و حجم $30$ میلی‌لیتر باشد، مقدار معادل سدیم کلرید $0.12$ است.`;
      const { container } = render(<RichContent content={text} />);

      expect(container.querySelector(".katex-display")).toBeInTheDocument();
      const katexElements = container.querySelectorAll(".katex");
      expect(katexElements.length).toBeGreaterThanOrEqual(5);
      expect(container.textContent).toContain("فشار اسمزی با رابطه زیر");
      expect(container.textContent).toContain("ضریب وان‌ت‌هوف است");
    });
  });

  describe("Pharmacotherapy 4 Content Normalization & Resilience Suite", () => {
    it("1. unescapes literal \\n before uppercase medical terms (e.g. \\nESI, \\nGFR, \\nACE)", () => {
      const text = "ارزیابی اولیه:\\nESI سطح ۲\\nGFR کمتر از ۶۰\\nACE inhibitor تجویز شد.";
      const normalized = normalizeRichContent(text);
      expect(normalized).toBe("ارزیابی اولیه:\nESI سطح ۲\nGFR کمتر از ۶۰\nACE inhibitor تجویز شد.");
    });

    it("2. converts biological \\ce{...} tags (BRCA1, IDH1, FLT3, ER-\\alpha, TNF-\\alpha) to clean text", () => {
      const text = "جهش در ژن \\ce{BRCA1} و \\ce{BRCA2} و همچنین \\ce{IDH1} و گیرنده \\ce{ER-\\alpha} و سایتوکین \\ce{TNF-\\alpha}.";
      const normalized = normalizeRichContent(text);
      expect(normalized).toContain("BRCA1");
      expect(normalized).toContain("BRCA2");
      expect(normalized).toContain("IDH1");
      expect(normalized).toContain("ER-α");
      expect(normalized).toContain("TNF-α");
      expect(normalized).not.toContain("\\ce{");
    });

    it("3. converts chemical \\ce{...} ions into KaTeX math ($...$)", () => {
      const text = "سطح سرمی \\ce{HCO3^-} و \\ce{Cl^-} و \\ce{Na+} و \\ce{K+} بررسی شد.";
      const normalized = normalizeRichContent(text);
      expect(normalized).toContain("$\\text{HCO}_3^-$");
      expect(normalized).toContain("$\\text{Cl}^-$");
      expect(normalized).toContain("$\\text{Na}^+$");
      expect(normalized).toContain("$\\text{K}^+$");
      expect(normalized).not.toContain("\\ce{");

      const { container } = render(<RichContent content={text} />);
      const katexElements = container.querySelectorAll(".katex");
      expect(katexElements.length).toBe(4);
    });

    it("4. strips model EOF leak artifacts (```[EOF]klaros-io/...)", () => {
      const text = "متن پایانی جلسه```[EOF]klaros-io/k2/k1/internal/config";
      const normalized = normalizeRichContent(text);
      expect(normalized).toBe("متن پایانی جلسه");
      expect(normalized).not.toContain("[EOF]");
    });

    it("5. normalizes Persian keyboard dash typo '---j' to horizontal rule '---'", () => {
      const text = "بخش اول\n\n---j\n\nبخش دوم";
      const normalized = normalizeRichContent(text);
      expect(normalized).toBe("بخش اول\n\n---\n\nبخش دوم");
    });

    it("6. converts standalone Greek letters and operators outside math (\\alpha, \\beta, \\ge, \\approx)", () => {
      const text = "گیرنده \\alpha-1 و \\beta-2 با دوز \\ge 10 میلی‌گرم و اثربخشی \\approx 90%.";
      const normalized = normalizeRichContent(text);
      expect(normalized).toContain("α-1");
      expect(normalized).toContain("β-2");
      expect(normalized).toContain("≥ 10");
      expect(normalized).toContain("≈ 90%");
      expect(normalized).not.toContain("\\alpha");
      expect(normalized).not.toContain("\\beta");
      expect(normalized).not.toContain("\\ge");
      expect(normalized).not.toContain("\\approx");
    });
  });

  describe("Horizontal Rules, Setext Prevention & Preprocessing Parity (Phase 1)", () => {
    it("renders --- immediately after paragraph as <hr> instead of <h2>", () => {
      const { container } = render(
        <RichContent content={"پاراگراف اول فارسی\n---\nپاراگراف دوم"} />,
      );
      expect(container.querySelectorAll("hr")).toHaveLength(1);
      expect(container.querySelectorAll("h2")).toHaveLength(0);
    });

    it("removes decorative ---, ***, and ___ immediately preceding ATX headings", () => {
      const { container } = render(
        <RichContent content={"متن اول\n\n---\n## تیتر دوم\n\n***\n### تیتر سوم"} />,
      );
      expect(container.querySelectorAll("hr")).toHaveLength(0);
      expect(container.querySelectorAll("h2")).toHaveLength(1);
      expect(container.querySelectorAll("h3")).toHaveLength(1);
    });

    it("renders indented/invisible-char ***, ___, and consecutive HRs as <hr>", () => {
      const { container } = render(
        <RichContent content={"    ***\n\n\u200C___\u200F\n\n---\n---"} />,
      );
      expect(container.querySelectorAll("hr")).toHaveLength(4);
      expect(container.querySelectorAll("pre")).toHaveLength(0);
    });

    it("renders standalone single-line $$ math $$ as display math (.katex-display)", () => {
      const { container } = render(
        <RichContent content={"متن فارسی\n\n$$CL = \\frac{0.693 \\cdot V_d}{t_{1/2}}$$"} />,
      );
      expect(container.querySelectorAll(".katex-display")).toHaveLength(1);
    });
  });

  describe("KaTeX 10-Case Math & Chemistry Matrix (Phase 2)", () => {
    it("renders all 10 required formula categories cleanly without KaTeX errors", () => {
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
        "$$\\text{CL} = \\frac{k_1 V_1 + k_2 V_2 + k_3 V_3 + k_4 V_4 + k_5 V_5 + k_6 V_6}{1 + K_a C_1 + K_b C_2 + K_c C_3 + K_d C_4}$$",
        "",
        "غلظت پلاسمایی $\\frac{C_0}{2}$ پس از نیمه‌عمر $t_{1/2}$ در پاراگراف فارسی:",
        "",
        "| دارو | فرمول |",
        "| --- | --- |",
        "| متفورمین | $t_{1/2} = \\frac{0.693 \\cdot V_d}{CL}$ |",
      ].join("\n");

      const { container } = render(<RichContent content={md} />);
      expect(container.querySelectorAll(".katex-error")).toHaveLength(0);
      expect(container.querySelectorAll(".katex-display")).toHaveLength(7);
      expect(container.querySelectorAll(".mfrac").length).toBeGreaterThanOrEqual(7);
      expect(container.querySelectorAll(".sqrt").length).toBeGreaterThanOrEqual(1);
      expect(container.querySelectorAll("table .katex")).toHaveLength(1);
    });
  });
});
