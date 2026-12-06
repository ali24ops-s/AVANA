/**
 * Presentation Slide Generation Prompt Builder.
 *
 * Implements Phase 2A-2.3c Generation Prompt Construction:
 * - Slide Context: title, initial text, educational goal, speaker notes.
 * - Approved Reference Context: snapshot chunks with authoritative metadata.
 * - Anti-Hallucination & Grounding Rules: strictly prevents ID fabrications and false citations.
 * - Bilingual Output: enforces language selection (Persian / English) while preserving medical/scientific precision.
 * - Controlled Repair Prompt Builder: generates focused repair instructions for single-attempt retry.
 */

import type {
  GeneratedPresentationSlide,
  PresentationAcademicLevel,
  PresentationElaborationDepth,
  PresentationGenerationInstructions,
  PresentationProjectRecord,
  PresentationSlideRecord,
  PresentationSpeakerContent,
  PresentationTone,
  ServerCitationValidationResult,
  SlideReferenceContextSnapshot,
  SnapshotReferenceChunk,
} from "@avana/domain";

export interface BuildSlidePromptInput {
  project: Pick<
    PresentationProjectRecord,
    "title" | "academicLevel" | "tone" | "elaborationDepth" | "targetDurationMinutes" | "totalSlides"
  >;
  slide: Pick<
    PresentationSlideRecord,
    "slideIndex" | "title" | "rawText" | "speakerNotes" | "visualSummary"
  >;
  snapshot: SlideReferenceContextSnapshot;
  instructions?: PresentationGenerationInstructions;
}

export interface PresentationSlideOutlineItem {
  slideIndex: number;
  title: string | null;
  contentLength?: number;
}

export interface SlideTargetDurationResult {
  targetSeconds: number;
  targetWordCount: number;
  role: "opening" | "body" | "closing";
  weight: number;
  isTightSchedule: boolean;
}

/**
 * Allocates exact per-slide speaking duration (and approximate word count)
 * proportional to slide role (opening / body / closing) and content density,
 * using Largest Remainder (Hamilton) apportionment so the sum across all slides
 * ALWAYS equals `targetDurationMinutes * 60` exactly.
 */
export function calculateSlideTargetDuration(params: {
  targetDurationMinutes: number;
  totalSlides: number;
  slideIndex: number;
  slideContentLength?: number;
  allSlidesOutline?: PresentationSlideOutlineItem[];
}): SlideTargetDurationResult {
  const totalSlides = Math.max(1, params.totalSlides);
  const totalTargetSeconds = Math.max(60, Math.round(params.targetDurationMinutes * 60));

  const computeWeight = (
    index: number,
    contentLength?: number,
  ): { weight: number; role: "opening" | "body" | "closing" } => {
    const isOpening = totalSlides > 1 && index === 1;
    const isClosing = totalSlides > 1 && index === totalSlides;
    const role: "opening" | "body" | "closing" = isOpening
      ? "opening"
      : isClosing
      ? "closing"
      : "body";

    const baseWeight = isOpening ? 0.65 : isClosing ? 0.7 : 1.0;

    let densityMultiplier = 1.0;
    if (typeof contentLength === "number" && Number.isFinite(contentLength)) {
      if (contentLength < 80) {
        densityMultiplier = 0.85;
      } else if (contentLength > 280) {
        densityMultiplier = role === "body" ? 1.25 : 1.0;
      }
    }

    return { weight: baseWeight * densityMultiplier, role };
  };

  // Build canonical ordered list of all slides for exact apportionment
  const outlineByIndex = new Map<number, PresentationSlideOutlineItem>();
  if (params.allSlidesOutline && params.allSlidesOutline.length > 0) {
    for (const item of params.allSlidesOutline) {
      outlineByIndex.set(item.slideIndex, item);
    }
  }

  const entries: Array<{
    slideIndex: number;
    weight: number;
    role: "opening" | "body" | "closing";
  }> = [];

  for (let idx = 1; idx <= totalSlides; idx++) {
    const item = outlineByIndex.get(idx);
    const len =
      idx === params.slideIndex && params.slideContentLength !== undefined
        ? params.slideContentLength
        : item?.contentLength;
    const { weight, role } = computeWeight(idx, len);
    entries.push({ slideIndex: idx, weight, role });
  }

  const totalWeight = entries.reduce((sum, e) => sum + e.weight, 0);

  // Largest Remainder (Hamilton) apportionment: guarantees sum === totalTargetSeconds
  const allocations = entries.map((e) => {
    const exact = totalTargetSeconds * (e.weight / Math.max(0.0001, totalWeight));
    const floored = Math.floor(exact);
    return {
      slideIndex: e.slideIndex,
      weight: e.weight,
      role: e.role,
      floored,
      fraction: exact - floored,
    };
  });

  const flooredSum = allocations.reduce((sum, a) => sum + a.floored, 0);
  const remainder = totalTargetSeconds - flooredSum;

  const sortedByFraction = [...allocations].sort((a, b) => {
    if (b.fraction !== a.fraction) return b.fraction - a.fraction;
    return a.slideIndex - b.slideIndex;
  });

  const extraSecondSlides = new Set<number>();
  for (let i = 0; i < remainder && i < sortedByFraction.length; i++) {
    extraSecondSlides.add(sortedByFraction[i].slideIndex);
  }

  const targetEntry =
    allocations.find((a) => a.slideIndex === params.slideIndex) ??
    allocations[0];
  const targetSeconds =
    targetEntry.floored + (extraSecondSlides.has(targetEntry.slideIndex) ? 1 : 0);
  const targetWordCount = Math.max(15, Math.round((targetSeconds / 60) * 130));
  const isTightSchedule = targetSeconds < 20 || totalTargetSeconds / totalSlides < 20;

  return {
    targetSeconds,
    targetWordCount,
    role: targetEntry.role,
    weight: targetEntry.weight,
    isTightSchedule,
  };
}

export interface BuildSpeakerPromptInput {
  project: Pick<
    PresentationProjectRecord,
    "title" | "academicLevel" | "tone" | "elaborationDepth" | "targetDurationMinutes" | "totalSlides"
  >;
  slide: Pick<
    PresentationSlideRecord,
    "slideIndex" | "title" | "rawText" | "speakerNotes" | "visualSummary"
  >;
  snapshot: SlideReferenceContextSnapshot;
  instructions?: PresentationGenerationInstructions;
  previousSlideSummary?: string | null;
  nextSlideTitle?: string | null;
  allSlidesOutline?: PresentationSlideOutlineItem[];
  coveredKeyConcepts?: string[];
}

export interface GeneratedPromptResult {
  systemPrompt: string;
  userPrompt: string;
  promptVersion: string;
}

export const SLIDE_GENERATION_PROMPT_VERSION = "2026-11-presentation-v1";
export const SLIDE_REPAIR_PROMPT_VERSION = "2026-11-presentation-repair-v1";
export const SPEAKER_GENERATION_PROMPT_VERSION = "2026-12-speaker-unified-v1";
export const SPEAKER_REPAIR_PROMPT_VERSION = "2026-12-speaker-unified-repair-v1";

export class PresentationPromptBuilder {
  /**
   * Builds the speech generation prompt for Gemini to produce PresentationSpeakerContent with Presentation Continuity.
   */
  static buildSpeakerPrompt(input: BuildSpeakerPromptInput): GeneratedPromptResult {
    const {
      project,
      slide,
      snapshot,
      instructions,
      previousSlideSummary,
      nextSlideTitle,
      allSlidesOutline,
      coveredKeyConcepts,
    } = input;

    const language = instructions?.language ?? "fa";
    const academicLevel: PresentationAcademicLevel =
      instructions?.academicLevel ?? project.academicLevel ?? "intermediate";
    const tone: PresentationTone =
      instructions?.tone ?? project.tone ?? "formal_scientific";
    const depth: PresentationElaborationDepth =
      instructions?.elaborationDepth ?? project.elaborationDepth ?? "balanced";

    const totalSlides = project.totalSlides || (allSlidesOutline ? allSlidesOutline.length : 1);
    const isFirstSlide = slide.slideIndex === 1;
    const isFinalSlide = totalSlides > 1 && slide.slideIndex === totalSlides;
    const isMiddleSlide = !isFirstSlide && !isFinalSlide;

    const systemPrompt = PresentationPromptBuilder.buildSpeakerSystemPrompt(language);

    const slideContextSection = PresentationPromptBuilder.formatSlideContext(slide);
    const referenceContextSection = PresentationPromptBuilder.formatReferenceContext(snapshot.chunks);
    const slideContentLength =
      (slide.rawText?.trim().length ?? 0) +
      (slide.visualSummary?.trim().length ?? 0);

    const speakerGuidelinesSection = PresentationPromptBuilder.formatSpeakerGuidelines({
      projectTitle: project.title,
      totalSlides,
      slideIndex: slide.slideIndex,
      slideContentLength,
      isFirstSlide,
      isMiddleSlide,
      isFinalSlide,
      academicLevel,
      tone,
      depth,
      targetDurationMinutes: project.targetDurationMinutes,
      customInstructions: instructions?.customInstructions,
      previousSlideSummary,
      nextSlideTitle,
      allSlidesOutline,
      coveredKeyConcepts,
      language,
    });
    const citationRulesSection = PresentationPromptBuilder.formatCitationRules(snapshot.chunks.length === 0);

    const userPrompt = [
      `=== PRESENTATION PROJECT ===`,
      `Project Title: ${project.title}`,
      `Slide ${slide.slideIndex} of ${totalSlides} [Position: ${
        isFirstSlide ? "FIRST / OPENING" : isFinalSlide ? "FINAL / CONCLUDING" : "MIDDLE / CONTINUATION"
      }]`,
      ``,
      slideContextSection,
      ``,
      referenceContextSection,
      ``,
      speakerGuidelinesSection,
      ``,
      citationRulesSection,
      ``,
      `=== OUTPUT INSTRUCTIONS ===`,
      `Generate the structured speaker content JSON adhering strictly to the PresentationSpeakerContent schema.`,
      language === "fa"
        ? [
            `قوانین ساختار و کیفیت گفتار یکپارچه (speechText):`,
            `۱. یکپارچگی کامل و لحن مدرس دانشگاهی:`,
            `   - برای این اسلاید فقط یک متن سخنرانی پیوسته و یکپارچه در فیلد speechText تولید کنید؛ به گونه‌ای که گویی یک مدرس دانشگاهی در حال تدریس پیوسته در کلاس است.`,
            `   - تمام نیازهای آموزشی (معرفی مناسب موضوع اسلاید، توضیح مفاهیم و ارتباط بین آن‌ها، توضیح اصطلاحات تخصصی متناسب با سطح مخاطب، تأکید بر نکات مهم و اشتباهات رایج در صورت لزوم، مثال یا کاربرد بالینی در صورت ارزش آموزشی، و انتقال طبیعی به موضوع اسلاید بعدی در صورت وجود) باید در جریان یک متن روان ادغام شوند.`,
            `   - اگر اسلاید صرفاً عنوان یا مقدمه کوتاه است، متن speechText را متناسب با همین نقش کوتاه‌تر و متمرکزتر بنویسید.`,
            `   - متن speechText را در ۲ تا ۴ پاراگراف منسجم و تفکیک‌شده با خط خالی (\n\n) بنویسید (در اسلایدهای عنوان/مقدمه کوتاه می‌تواند ۱ تا ۲ پاراگراف باشد). از تبدیل تک‌جمله‌ها به خطوط بریده خودداری کنید.`,
            `۲. قواعد نگارش طبیعی و پرهیز از بخش‌بندی مصنوعی:`,
            `   - هرگز متن را به بخش‌های مستقل، تیترهای داخلی یا جملات قالبی تقسیم نکنید. از عباراتی مانند «در بخش سناریو»، «نکته کلیدی این اسلاید»، «همچنین برای تکمیل این اسلاید»، «انتقال به اسلاید بعد» و موارد مشابه که ساختار داخلی تولید را آشکار می‌کنند، اکیداً خودداری کنید.`,
            `   - از تکرار یک مفهوم در چند قسمت مختلف خودداری کنید.`,
            `   - مثال یا سناریوی بالینی/کاربردی را فقط زمانی بیاورید که ارزش آموزشی واقعی دارد (هرگز به‌زور به همه اسلایدها اضافه نکنید) و آن را دقیقاً در محل مناسب توضیح همان مفهوم جای دهید، نه به عنوان یک بند چسبیده‌شده در انتهای متن.`,
            `   - ${isFinalSlide ? "این اسلاید پایانی است؛ بنابراین هیچ انتقال مصنوعی به اسلاید بعدی تولید نکنید." : nextSlideTitle ? `در انتهای متن، انتقال طبیعی و متناسب با موضوع به اسلاید بعدی («${nextSlideTitle.trim()}») برقرار کنید.` : "در صورت وجود اسلاید بعدی، انتقال طبیعی به موضوع بعدی برقرار کنید."}`,
            `۳. فیلدهای ساختاری و کنترل کیفیت:`,
            `   - keyPoints: ۳ تا ۵ نکته کلیدی برای کنترل کیفیت داخلی و حفظ پیوستگی بین اسلایدها (تمام آن‌ها باید به‌طور طبیعی در بافت پاراگراف‌های speechText پوشش داده شده باشند).`,
            `   - suggestedDurationSeconds: متناسب با زمان هدف تخصیص‌یافته برای این اسلاید.`,
            `   - تمام ادعاهای علمی در claims ذکر و با chunkIdهای مجاز در citations مستند شوند.`,
          ].join("\n")
        : [
            `Unified Speech Structure & Delivery Rules (speechText):`,
            `1. Single Cohesive Lecture Narrative:`,
            `   - Produce ONE unified, continuous oral lecture in speechText, speaking like an experienced university lecturer teaching seamlessly.`,
            `   - Integrate all relevant pedagogical elements directly into the flow of speechText: appropriate topic introduction, scientific explanations and relationships between concepts, terminology explanations suited to the audience level, emphasis on common pitfalls when needed, a relevant clinical/practical example embedded in-place ONLY when it adds educational value, and a natural transition to the next slide when applicable.`,
            `   - If the slide is purely a title or brief intro slide, keep speechText appropriately shorter and focused.`,
            `   - Organize speechText into 2 to 4 cohesive multi-sentence paragraphs separated by blank lines (\n\n) (or 1 to 2 concise paragraphs for brief title/intro slides).`,
            `2. Natural Writing & Prohibition of Artificial Sectioning:`,
            `   - Do NOT use internal headings, separate subsections, or meta-phrases that expose internal generation structure (e.g., "In the scenario section", "The key point of this slide is", "Additionally to complete this slide").`,
            `   - Do NOT repeat the same concept in multiple places.`,
            `   - Never force a clinical example onto theoretical/intro slides; when used, weave it naturally right where the concept is explained rather than tacking it onto the end.`,
            `   - ${isFinalSlide ? "This is the final slide: do NOT generate any artificial transition to a next slide." : nextSlideTitle ? `End with a natural, topic-relevant bridge to the next slide ("${nextSlideTitle.trim()}").` : "Include a natural verbal bridge if another slide follows."}`,
            `3. Structural & Quality-Control Fields:`,
            `   - keyPoints: 3-5 concise takeaway concepts for internal quality control and cross-slide continuity (all must be organically covered inside speechText).`,
            `   - suggestedDurationSeconds: aligned with the allocated slide duration.`,
            `   - Map all factual assertions into claims with authorized chunkIds in citations.`,
          ].join("\n"),
    ].join("\n");

    return {
      systemPrompt,
      userPrompt,
      promptVersion: SPEAKER_GENERATION_PROMPT_VERSION,
    };
  }

  /**
   * Builds a targeted prompt for repairing PresentationSpeakerContent citations.
   */
  static buildSpeakerRepairPrompt(params: {
    content: PresentationSpeakerContent;
    snapshot: SlideReferenceContextSnapshot;
    validation: ServerCitationValidationResult;
    missingKeyPoints?: string[];
    language?: string;
  }): GeneratedPromptResult {
    const { content, snapshot, validation, missingKeyPoints, language = "fa" } = params;

    const systemPrompt = [
      `You are the AVANA Presentation Citation Grounding Repair Specialist.`,
      `Your task is to fix citation integrity defects in a previously generated presentation speaker speech.`,
      `You must strictly follow the provided Allowlist of Chunk IDs and Anti-Hallucination rules.`,
    ].join(" ");

    const allowlistChunkIds = snapshot.chunks.map((c) => c.chunkId);

    const failureDetails = validation.evaluatedCitations
      .filter((c) => c.status !== "valid")
      .map((c, i) => `${i + 1}. [Status: ${c.status}] ChunkId: "${c.chunkId || "NONE"}": ${c.detail}`)
      .join("\n");

    const keyPointsDefects =
      missingKeyPoints && missingKeyPoints.length > 0
        ? `\n- The following key points were NOT sufficiently covered in speechText and MUST be woven naturally into the existing paragraphs of speechText (do NOT add separate headings or robotic/formulaic phrases like "همچنین برای تکمیل این اسلاید" or "نکته کلیدی این اسلاید"): [${missingKeyPoints.join(", ")}]`
        : "";

    const defectHeader = validation.valid
      ? `=== KEY POINTS COVERAGE DEFECTS DETECTED ===`
      : `=== CITATION VALIDATION DEFECTS DETECTED ===`;

    const defectSummary =
      failureDetails ||
      (validation.valid
        ? "All citations are valid and MUST remain intact. Only speechText needs natural expansion to cover missing key points."
        : "Citation claims or citations array failed server validation.");

    const userPrompt = [
      defectHeader,
      `The previous speaker speech generation requires targeted repair due to the following defects:`,
      defectSummary,
      keyPointsDefects,
      ``,
      `=== STRICT ALLOWLIST OF VALID CHUNK IDS FOR THIS SLIDE ===`,
      allowlistChunkIds.length > 0
        ? allowlistChunkIds.map((id) => `- ${id}`).join("\n")
        : `(No external reference chunks exist for this slide. Citations list must be completely empty: []).`,
      ``,
      `=== APPROVED REFERENCE CHUNKS ===`,
      PresentationPromptBuilder.formatReferenceContext(snapshot.chunks),
      ``,
      `=== PREVIOUS SPEAKER CONTENT TO REPAIR ===`,
      JSON.stringify(content, null, 2),
      ``,
      `=== REPAIR RULES ===`,
      `1. DO NOT invent or fabricate any new chunkId or referenceId. Only IDs in the Allowlist above are permitted.`,
      `2. For each claim in "claims" with an invalid or unverified citation:`,
      `   a) If the claim is genuinely supported by one of the Allowed Chunk IDs above, change its chunkIds to that exact ID and set evidenceStatus="supported".`,
      `   b) If the claim is NOT directly supported by the allowed chunks, or if there is insufficient evidence, change evidenceStatus="insufficient_evidence" and set chunkIds=[].`,
      `3. DO NOT delete scientific explanations or weaken the spoken text unnecessarily.`,
      `4. In the top-level "citations" array, include ONLY chunk IDs that are actually referenced by supported claims. Remove any unused or extra citations.`,
      `5. Return the corrected complete PresentationSpeakerContent JSON.`,
      language === "fa"
        ? `زبان سخنرانی و توضیحات باید به زبان فارسی علمی و روان حفظ شود.`
        : `Language must remain in professional academic English.`,
    ].join("\n");

    return {
      systemPrompt,
      userPrompt,
      promptVersion: SPEAKER_REPAIR_PROMPT_VERSION,
    };
  }
  /**
   * Builds the primary slide generation prompt for Gemini.
   */
  static buildSlidePrompt(input: BuildSlidePromptInput): GeneratedPromptResult {
    const { project, slide, snapshot, instructions } = input;

    const language = instructions?.language ?? "fa";
    const academicLevel: PresentationAcademicLevel =
      instructions?.academicLevel ?? project.academicLevel ?? "intermediate";
    const tone: PresentationTone =
      instructions?.tone ?? project.tone ?? "formal_scientific";
    const depth: PresentationElaborationDepth =
      instructions?.elaborationDepth ?? project.elaborationDepth ?? "balanced";

    const systemPrompt = PresentationPromptBuilder.buildSystemPrompt(language);

    const slideContextSection = PresentationPromptBuilder.formatSlideContext(slide);
    const referenceContextSection = PresentationPromptBuilder.formatReferenceContext(snapshot.chunks);
    const styleSection = PresentationPromptBuilder.formatStyleGuidelines({
      academicLevel,
      tone,
      depth,
      targetDurationMinutes: project.targetDurationMinutes,
      customInstructions: instructions?.customInstructions,
    });
    const citationRulesSection = PresentationPromptBuilder.formatCitationRules(snapshot.chunks.length === 0);

    const userPrompt = [
      `=== PRESENTATION PROJECT ===`,
      `Project Title: ${project.title}`,
      `Slide ${slide.slideIndex}${project.totalSlides ? ` of ${project.totalSlides}` : ""}`,
      ``,
      slideContextSection,
      ``,
      referenceContextSection,
      ``,
      styleSection,
      ``,
      citationRulesSection,
      ``,
      `=== OUTPUT INSTRUCTIONS ===`,
      `Generate the structured slide JSON adhering strictly to the JSON schema.`,
      language === "fa"
        ? `تمام متون، عنوان، ادعاها و یادداشت سخنران باید به زبان فارسی دقیق علمی نوشته شوند (اصطلاحات پزشکی و فنی انگلیسی می‌توانند در صورت نیاز در پرانتز آورده شوند).`
        : `All text, title, claims, and speaker notes must be in clear academic English.`,
    ].join("\n");

    return {
      systemPrompt,
      userPrompt,
      promptVersion: SLIDE_GENERATION_PROMPT_VERSION,
    };
  }

  /**
   * Builds a targeted prompt for Controlled Citation Repair (maximum 1 attempt).
   */
  static buildRepairPrompt(params: {
    slide: GeneratedPresentationSlide;
    snapshot: SlideReferenceContextSnapshot;
    validation: ServerCitationValidationResult;
    language?: string;
  }): GeneratedPromptResult {
    const { slide, snapshot, validation, language = "fa" } = params;

    const systemPrompt = [
      `You are the AVANA Presentation Citation Grounding Repair Specialist.`,
      `Your task is to fix citation integrity defects in a previously generated presentation slide.`,
      `You must strictly follow the provided Allowlist of Chunk IDs and Anti-Hallucination rules.`,
    ].join(" ");

    const allowlistChunkIds = snapshot.chunks.map((c) => c.chunkId);

    const failureDetails = validation.evaluatedCitations
      .filter((c) => c.status !== "valid")
      .map((c, i) => `${i + 1}. [Status: ${c.status}] ChunkId: "${c.chunkId || "NONE"}": ${c.detail}`)
      .join("\n");

    const userPrompt = [
      `=== CITATION VALIDATION DEFECTS DETECTED ===`,
      `The previous slide generation was rejected by the ServerCitationValidator due to the following defects:`,
      failureDetails || "Citation claims or citations array failed server validation.",
      ``,
      `=== STRICT ALLOWLIST OF VALID CHUNK IDS FOR THIS SLIDE ===`,
      allowlistChunkIds.length > 0
        ? allowlistChunkIds.map((id) => `- ${id}`).join("\n")
        : `(No external reference chunks exist for this slide. Citations list must be completely empty: []).`,
      ``,
      `=== APPROVED REFERENCE CHUNKS ===`,
      PresentationPromptBuilder.formatReferenceContext(snapshot.chunks),
      ``,
      `=== PREVIOUS GENERATION TO REPAIR ===`,
      JSON.stringify(slide, null, 2),
      ``,
      `=== REPAIR RULES ===`,
      `1. DO NOT invent or fabricate any new chunkId or referenceId. Only IDs in the Allowlist above are permitted.`,
      `2. For each claim with an invalid or unverified citation:`,
      `   a) If the claim is genuinely supported by one of the Allowed Chunk IDs above, change its chunkIds to that exact ID and set evidenceStatus="supported".`,
      `   b) If the claim is NOT directly supported by the allowed chunks, or if there is insufficient evidence, change evidenceStatus="insufficient_evidence" and set chunkIds=[].`,
      `3. DO NOT silently delete claims. Preserve the pedagogical explanations and educational structure.`,
      `4. In the top-level "citations" array, include ONLY chunk IDs that are actually referenced by supported claims. Remove any unused or extra citations.`,
      `5. Return the corrected complete GeneratedPresentationSlide JSON.`,
      language === "fa"
        ? `زبان اسلاید باید به زبان فارسی علمی و روان حفظ شود.`
        : `Slide language must remain in professional academic English.`,
    ].join("\n");

    return {
      systemPrompt,
      userPrompt,
      promptVersion: SLIDE_REPAIR_PROMPT_VERSION,
    };
  }

  // -------------------------------------------------------------------------
  // Private Formatting Helpers
  // -------------------------------------------------------------------------

  private static buildSpeakerSystemPrompt(language: string): string {
    const isFa = language === "fa";
    return [
      `You are the AVANA Scientific Presentation Assistant (دستیار ارائه علمی آوانا), an expert academic presenter, lecturer, and medical educator.`,
      `Your purpose is NOT to design or modify slide layouts. Instead, your mission is to prepare a single, unified, authoritative, fluent spoken lecture script (speechText) for an existing scientific slide, strictly grounded in the provided reference materials.`,
      isFa
        ? `شما مانند یک مدرس دانشگاهی، برای اسلاید بارگذاری‌شده فقط یک متن سخنرانی یکپارچه و پیوسته (speechText) به زبان فارسی سلیس و دانشگاهی می‌نویسید که توضیحات علمی، اصطلاحات تخصصی، مثال بالینی مرتبط (در صورت ضرورت آموزشی) و انتقال طبیعی به اسلاید بعدی را بدون بخش‌بندی مجزا یا تیترهای داخلی در خود ادغام کند.`
        : `You author a single cohesive oral lecture script that seamlessly integrates scientific explanations, terminology clarification, relevant clinical examples (only when pedagogically valuable), and natural transitions into one continuous narrative without internal headings.`,
      `Output must always conform to the structured PresentationSpeakerContent JSON schema.`,
    ].join(" ");
  }

  private static formatSpeakerGuidelines(params: {
    projectTitle: string;
    totalSlides: number;
    slideIndex: number;
    slideContentLength?: number;
    isFirstSlide: boolean;
    isMiddleSlide: boolean;
    isFinalSlide: boolean;
    academicLevel: PresentationAcademicLevel;
    tone: PresentationTone;
    depth: PresentationElaborationDepth;
    targetDurationMinutes: number;
    customInstructions?: string;
    previousSlideSummary?: string | null;
    nextSlideTitle?: string | null;
    allSlidesOutline?: PresentationSlideOutlineItem[];
    coveredKeyConcepts?: string[];
    language: string;
  }): string {
    const durationAlloc = calculateSlideTargetDuration({
      targetDurationMinutes: params.targetDurationMinutes,
      totalSlides: params.totalSlides,
      slideIndex: params.slideIndex,
      slideContentLength: params.slideContentLength,
      allSlidesOutline: params.allSlidesOutline,
    });

    const lines = [
      `=== PRESENTATION SPEECH & DELIVERY GUIDELINES ===`,
      `Academic Level: ${params.academicLevel}`,
      `Tone: ${params.tone}`,
      `Elaboration Depth: ${params.depth}`,
      `Target Slide Delivery Time: ~${durationAlloc.targetSeconds} seconds (~${durationAlloc.targetWordCount} words; presentation total: ${params.targetDurationMinutes} minutes across ${params.totalSlides} slides)${
        durationAlloc.isTightSchedule
          ? " [Tight time budget: keep speech very concise and high-yield]"
          : ""
      }`,
      `Slide Position in Narrative: Slide ${params.slideIndex} of ${params.totalSlides} [${
        params.isFirstSlide ? "FIRST / OPENING" : params.isFinalSlide ? "FINAL / CONCLUDING" : "MIDDLE / CONTINUATION"
      }]`,
    ];

    if (params.allSlidesOutline && params.allSlidesOutline.length > 0) {
      const outlineStr = params.allSlidesOutline
        .map((s) => `${s.slideIndex}. ${s.title || "بدون عنوان"}`)
        .join(" | ");
      lines.push(`Presentation Outline: [${outlineStr}]`);
    }

    if (params.coveredKeyConcepts && params.coveredKeyConcepts.length > 0) {
      lines.push(
        `Preceding Concepts Already Covered (DO NOT REPEAT DEFINITIONS): ${params.coveredKeyConcepts
          .slice(0, 6)
          .join(" | ")}`,
      );
    }

    if (params.previousSlideSummary && params.previousSlideSummary.trim().length > 0) {
      const trimmed = params.previousSlideSummary.trim();
      const bounded = trimmed.length > 350 ? `${trimmed.slice(0, 350)}...` : trimmed;
      lines.push(`Previous Slide Context: ${bounded}`);
    }

    if (!params.isFinalSlide && params.nextSlideTitle && params.nextSlideTitle.trim().length > 0) {
      lines.push(`Next Slide Topic (weave a natural verbal transition at the end of speechText): ${params.nextSlideTitle.trim()}`);
    }

    if (params.language === "fa") {
      lines.push(``);
      lines.push(`=== الزامات یکپارچگی و پیوستگی تدریس (Presentation Continuity Directives) ===`);
      if (params.isFirstSlide) {
        lines.push(
          `* وضعیت اسلاید: اسلاید ۱ (آغازین ارائه).`,
          `* شروع: در صورت تناسب با لحن، با سلام و خوشامدگویی رسمی و کوتاه به مخاطبان آغاز کنید.`,
          `* معرفی: موضوع اصلی ارائه («${params.projectTitle}») و هدف کلی تدریس را در ابتدای کلام معرفی نمایید.`,
          `* از هرگونه مقدمه‌چینی مصنوعی، حاشیه‌ای یا بیش از حد طولانی اکیداً خودداری فرمایید.`,
        );
      } else if (params.isMiddleSlide) {
        lines.push(
          `* وضعیت اسلاید: اسلاید ${params.slideIndex} از ${params.totalSlides} (اسلاید میانی تدریس).`,
          `* ممنوعیت اکید سلام: هرگز مجدداً با سلام («سلام»، «درود»، «عرض ادب»، «خوش آمدید») شروع نکنید. این ارائه پیوسته است.`,
          `* ممنوعیت معرفی مجدد: نام خود، نام مدرس، یا معرفی تکراری موضوع را ابداً بازگو نکنید.`,
          `* آغاز پیوسته و طبیعی: کلام باید بی‌وقفه و به عنوان ادامه زنده و طبیعی صحبت قبلی شروع شود، گویی مدرس بدون مکث در حال تدریس نکته بعدی است.`,
          `* پرهیز از عبارات تکراری و کلیشه‌ای: از تکرار فرمول‌های قالبی مانند «در ادامه به بررسی...» یا «حال می‌پردازیم به...» در همه اسلایدها اکیداً اجتناب کنید. شروع‌ها باید متنوع، ارگانیک و طبیعی باشند (مثلاً با طرح مستقیم نکته کلیدی، بسط مکانیسم، یا استدلال بالینی).`,
          `* عدم تکرار: از تکرار مجدد تعاریف پایه، اصطلاحات اولیه و مطالبی که در اسلایدهای قبلی توضیح داده شده‌اند خودداری فرمایید.`,
        );
      } else if (params.isFinalSlide) {
        lines.push(
          `* وضعیت اسلاید: اسلاید پایانی ارائه (${params.slideIndex} از ${params.totalSlides}).`,
          `* ممنوعیت سلام یا شروع جدید: هرگز با سلام یا طرح مبحث جدید آغاز نکنید.`,
          `* جمع‌بندی جامع: این اسلاید پایان ارائه است؛ پیام کلیدی، دستاوردها و نتیجه‌گیری نهایی کل مباحث تدریس‌شده را به شکل منسجم و اثرگذار جمع‌بندی کنید.`,
          `* خاتمه و تشکر: در انتهای گفتار این اسلاید، با تشکر موقر از توجه مخاطبان و در صورت تناسب، دعوت به پرسش و پاسخ، سخنرانی را پایان دهید.`,
        );
      }

      if (params.academicLevel === "introductory") {
        lines.push(
          `* سطح علمی مخاطبان (مقدماتی): اصطلاحات تخصصی، اختصارات علمی/پزشکی و مفاهیم دشوار را با زبان ساده، تعریف کوتاه و مثال قابل‌فهم توضیح دهید تا دانشجو موضوع را عمیقاً درک کند.`,
        );
      } else if (params.academicLevel === "intermediate") {
        lines.push(
          `* سطح علمی مخاطبان (متوسط دانشگاهی): توازن میان دقت علمی و روانی بیان را حفظ کنید و مفاهیم کلیدی و ارتباط منطقی آن‌ها را روشن و قابل‌فهم تشریح نمایید.`,
        );
      } else if (params.academicLevel === "advanced") {
        lines.push(
          `* سطح علمی مخاطبان (پیشرفته): جزئیات علمی دقیق، مکانیسم‌های تخصصی، پاتوفیزیولوژی و ارتباط میان مفاهیم و شواهد را بدون ساده‌سازی افراطی حفظ کنید.`,
        );
      }

      if (params.tone === "fluent_student") {
        lines.push(
          `* لحن بیان (روان و دانشجویی): لحن صمیمی، پویا و طبیعی برای ارائه کلاسی داشته باشید، بدون اینکه از دقت علمی کاسته شود.`,
        );
      } else {
        lines.push(
          `* لحن بیان (علمی و دانشگاهی): لحن رسمی، مسلط و ساختاریافته در شأن ارائه دانشگاهی داشته باشید.`,
        );
      }

      if (params.depth === "comprehensive") {
        lines.push(
          `* عمق علمی ارائه (سطح عمیق - Comprehensive): تمام جزئیات تخصصی، مکانیسم‌های عمل، پاتوفیزیولوژی و نکات علمی پیشرفته را مستقیماً در بافت پاراگراف‌های speechText بسط دهید تا گفتار ارائه از غنای حداکثری برخوردار باشد.`,
        );
      } else if (params.depth === "concise") {
        lines.push(
          `* عمق علمی ارائه (خلاصه): بر پیام اصلی و نکات کلیدی هر اسلاید تمرکز کنید و از حاشیه‌پردازی بپرهیزید.`,
        );
      }
    } else {
      if (params.academicLevel === "introductory") {
        lines.push(`* Academic Level (Introductory): Define technical terms and complex mechanisms in clear, accessible language.`);
      } else if (params.academicLevel === "advanced") {
        lines.push(`* Academic Level (Advanced): Preserve full scientific rigor, mechanisms, and inter-concept relationships.`);
      }
    }

    if (params.customInstructions && params.customInstructions.trim().length > 0) {
      lines.push(`Custom Presenter Instructions:\n${params.customInstructions.trim()}`);
    }

    return lines.join("\n");
  }

  private static buildSystemPrompt(language: string): string {
    const isFa = language === "fa";
    return [
      `You are the AVANA Scientific Presentation Assistant, an expert medical and academic slide authoring engine.`,
      `Your purpose is to synthesize structured, high-yield presentation slides strictly grounded in verified reference materials.`,
      isFa
        ? `شما باید اسلایدهای آموزشی، مستند، دقیق و استاندارد تولید کنید که فقط بر اساس شواهد موجود در منابع ارائه‌شده نگارش شوند.`
        : `You generate authoritative, scientifically grounded presentation slides strictly anchored to approved references.`,
      `Output must always conform to the structured JSON schema.`,
    ].join(" ");
  }

  private static formatSlideContext(
    slide: Pick<PresentationSlideRecord, "slideIndex" | "title" | "rawText" | "speakerNotes" | "visualSummary">,
  ): string {
    const lines = [
      `=== SLIDE CONTEXT ===`,
      `Slide Index: ${slide.slideIndex}`,
      `Slide Title: ${slide.title ?? "(To be determined by model)"}`,
    ];

    if (slide.rawText && slide.rawText.trim().length > 0) {
      lines.push(`Existing / Draft Text:\n${slide.rawText.trim()}`);
    }

    if (slide.speakerNotes && slide.speakerNotes.trim().length > 0) {
      lines.push(`Speaker Notes Intent:\n${slide.speakerNotes.trim()}`);
    }

    if (slide.visualSummary && slide.visualSummary.trim().length > 0) {
      lines.push(`Visual Summary / Media Intent: ${slide.visualSummary.trim()}`);
    }

    return lines.join("\n");
  }

  private static formatReferenceContext(chunks: SnapshotReferenceChunk[]): string {
    if (chunks.length === 0) {
      return [
        `=== APPROVED REFERENCE CONTEXT ===`,
        `[NO EXTERNAL REFERENCE CHUNKS SELECTED FOR THIS SLIDE]`,
        `This slide serves as an introduction, overview, structural agenda, or pedagogical conclusion.`,
        `Do not cite any external sources. Citations array must be empty [].`,
      ].join("\n");
    }

    const lines = [
      `=== APPROVED REFERENCE CONTEXT (HISTORICAL SNAPSHOT) ===`,
      `The following ${chunks.length} reference chunks have been authoritatively selected for this slide:`,
      ``,
    ];

    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i];
      const pageInfo =
        c.sourceLocation.startPage !== null
          ? `Pages ${c.sourceLocation.startPage}${c.sourceLocation.endPage && c.sourceLocation.endPage !== c.sourceLocation.startPage ? `-${c.sourceLocation.endPage}` : ""} (Confidence: ${c.sourceLocation.confidence})`
          : `Unpaged / Direct source (Confidence: ${c.sourceLocation.confidence})`;

      lines.push(`--- REFERENCE CHUNK [${i + 1}] ---`);
      lines.push(`Chunk ID: ${c.chunkId}`);
      lines.push(`Reference ID: ${c.referenceId}`);
      lines.push(`Citation Label: ${c.citationLabel}`);
      lines.push(`Source Title: ${c.sourceTitle}`);
      lines.push(`Location: ${pageInfo}`);
      lines.push(`Content:`);
      lines.push(c.content.trim());
      lines.push(``);
    }

    return lines.join("\n");
  }

  private static formatStyleGuidelines(params: {
    academicLevel: PresentationAcademicLevel;
    tone: PresentationTone;
    depth: PresentationElaborationDepth;
    targetDurationMinutes: number;
    customInstructions?: string;
  }): string {
    const lines = [
      `=== PRESENTATION STYLE GUIDELINES ===`,
      `Academic Level: ${params.academicLevel}`,
      `Tone: ${params.tone}`,
      `Elaboration Depth: ${params.depth}`,
      `Target Slide Duration: ~${Math.max(1, Math.round(params.targetDurationMinutes / 10))} minutes delivery per slide`,
    ];

    if (params.customInstructions && params.customInstructions.trim().length > 0) {
      lines.push(`Custom Instructions:\n${params.customInstructions.trim()}`);
    }

    return lines.join("\n");
  }

  private static formatCitationRules(isEmptySnapshot: boolean): string {
    if (isEmptySnapshot) {
      return [
        `=== STRICT CITATION & GROUNDING RULES (EMPTY SNAPSHOT) ===`,
        `1. This slide has NO external reference snapshot.`,
        `2. You MUST set citations: [] (empty array).`,
        `3. All claims in content items must either have chunkIds: [] and evidenceStatus="insufficient_evidence", or provide conceptual structural framing without scientific fact assertion.`,
        `4. NEVER invent or hallucinate chunk IDs or reference IDs.`,
      ].join("\n");
    }

    return [
      `=== STRICT CITATION & GROUNDING RULES ===`,
      `1. SOLE SOURCE OF TRUTH: Base all factual, scientific, and empirical statements strictly on the Approved Reference Context above.`,
      `2. ZERO EXTERNAL CITATIONS: Never cite sources from model pre-training, general memory, or external web.`,
      `3. CHUNK ID INTEGRITY: Every chunkId referenced in claims or citations MUST exist in the Approved Reference Context above. Never fabricate or invent IDs.`,
      `4. EVIDENCE STATUS:`,
      `   - If a claim is directly supported by a reference chunk, set evidenceStatus="supported" and provide the exact chunkId(s) in chunkIds.`,
      `   - If information is supplementary, pedagogical explanation, or lacks direct textual evidence in the provided chunks, you MUST set evidenceStatus="insufficient_evidence" and chunkIds=[].`,
      `5. NO UNUSED CITATIONS: Every chunkId listed in the top-level "citations" array MUST be referenced by at least one supported claim in the content. Do not include extra or decorative citations.`,
      `6. SPEAKER NOTES: Provide insightful, professional narration notes for the presenter elaborating on the slide points and clinical/academic implications.`,
    ].join("\n");
  }
}
