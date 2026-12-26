/**
 * Audio transcript extractor.
 *
 * Implements `TextExtractor` for supported audio formats by delegating
 * transcription to the Gemini model gateway and converting
 * timestamped segments into standard `ExtractionResult` pages.
 */

import type { DocumentId, OrganizationId } from "@avana/domain";
import {
  type DocumentInput,
  type ExtractedPage,
  type ExtractionResult,
  type TextExtractor,
  ExtractionError,
} from "./types.js";
import type { AudioTranscriptionRequest } from "../../generation/gateway/gemini.js";
import type { CompletionResult } from "../../generation/gateway/types.js";

export const AUDIO_MIME_TYPES = [
  "audio/mp4",
  "audio/x-m4a",
  "audio/m4a",
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/x-wav",
  "audio/wave",
  "audio/aac",
  "audio/x-aac",
  "audio/ogg",
  "audio/flac",
  "audio/x-flac",
  "audio/webm",
] as const;

const AUDIO_MIME_SET = new Set<string>(AUDIO_MIME_TYPES);

/**
 * Whether the given MIME type is a supported audio format.
 */
export function isAudioMimeType(mimeType: string): boolean {
  return AUDIO_MIME_SET.has(mimeType.toLowerCase().trim());
}

const CANONICAL_GEMINI_AUDIO_MIME: Record<string, string> = {
  "audio/mp4": "audio/mp4",
  "audio/x-m4a": "audio/mp4",
  "audio/m4a": "audio/mp4",
  "audio/mpeg": "audio/mpeg",
  "audio/mp3": "audio/mpeg",
  "audio/wav": "audio/wav",
  "audio/x-wav": "audio/wav",
  "audio/wave": "audio/wav",
  "audio/aac": "audio/aac",
  "audio/x-aac": "audio/aac",
  "audio/ogg": "audio/ogg",
  "audio/flac": "audio/flac",
  "audio/x-flac": "audio/flac",
  "audio/webm": "audio/webm",
};

export interface AudioTranscriber {
  transcribeAudio(req: AudioTranscriptionRequest): Promise<CompletionResult>;
}

export interface AudioTranscriptSegment {
  start_time: string;
  end_time: string;
  text: string;
}

export interface AudioTranscriptPayload {
  language?: string;
  segments: AudioTranscriptSegment[];
}

const AUDIO_TRANSCRIPT_SCHEMA = {
  type: "object",
  properties: {
    language: { type: "string" },
    segments: {
      type: "array",
      items: {
        type: "object",
        properties: {
          start_time: { type: "string" },
          end_time: { type: "string" },
          text: { type: "string" },
        },
        required: ["start_time", "end_time", "text"],
      },
    },
  },
  required: ["segments"],
};

const AUDIO_TRANSCRIPT_PROMPT = [
  "این فایل صوتی یک جلسه آموزشی یا تدریس است.",
  "لطفاً تمام گفتار قابل تشخیص را با دقت بالا به صورت ساختاریافته رونویسی (Transcribe) کن.",
  "قوانین الزامی:",
  "1. زبان فارسی گفتار را به درستی حفظ کن.",
  "2. اصطلاحات تخصصی داروسازی و علوم پزشکی را تا حد امکان دقیق تشخیص بده و اصطلاحات انگلیسی را در صورت لزوم با املای انگلیسی حفظ کن.",
  "3. برای هر بخش، زمان شروع (start_time) و زمان پایان (end_time) را با قالب MM:SS یا HH:MM:SS ثبت کن.",
  "4. جملات را خلاصه یا بازنویسی نکن.",
  "5. مطالب تکراری استاد را حذف نکن.",
  "6. سؤال‌ها و پاسخ‌ها را حذف نکن.",
  "7. اطلاعات نامفهوم را حدس نزن و با [نامفهوم] مشخص کن.",
].join("\n");

export function toGeminiAudioMimeType(mimeType: string): string {
  const normalized = mimeType.toLowerCase().trim();
  const mapped = CANONICAL_GEMINI_AUDIO_MIME[normalized];
  if (!mapped) {
    throw new ExtractionError(
      "unsupported_mime",
      `Unsupported audio MIME type: ${mimeType}`,
    );
  }
  return mapped;
}

export class AudioTranscriptExtractor implements TextExtractor {
  constructor(private readonly transcriber?: AudioTranscriber) {}

  supports(mimeType: string): boolean {
    return AUDIO_MIME_SET.has(mimeType.toLowerCase().trim());
  }

  async extract(input: DocumentInput): Promise<ExtractionResult> {
    if (!input.data || input.data.length === 0) {
      throw new ExtractionError("empty_audio", "Audio file is empty");
    }

    if (!this.transcriber) {
      throw new ExtractionError(
        "audio_transcriber_unavailable",
        "Audio transcription gateway is not configured",
      );
    }

    const geminiMime = toGeminiAudioMimeType(input.mimeType);

    let completion: CompletionResult;
    try {
      completion = await this.transcriber.transcribeAudio({
        audioData: input.data,
        mimeType: geminiMime,
        displayName: input.originalName,
        prompt: AUDIO_TRANSCRIPT_PROMPT,
        jsonSchema: AUDIO_TRANSCRIPT_SCHEMA,
        temperature: 0.1,
        correlationId: `audio-extract-${Date.now()}`,
        organizationId: "00000000-0000-0000-0000-000000000000" as OrganizationId,
        documentId: "00000000-0000-0000-0000-000000000000" as DocumentId,
      });
    } catch (err) {
      if (err instanceof ExtractionError) throw err;
      if (
        typeof err === "object" &&
        err !== null &&
        "code" in err &&
        typeof (err as { code: unknown }).code === "string"
      ) {
        const domainCode = (err as { code: string }).code;
        if (
          domainCode === "AI_SERVICE_TEMPORARILY_UNAVAILABLE" ||
          domainCode === "rate_limit_exceeded" ||
          domainCode === "timeout" ||
          domainCode === "service_unavailable"
        ) {
          throw new ExtractionError(
            domainCode,
            err instanceof Error ? err.message : "Audio transcription failed",
          );
        }
      }
      throw new ExtractionError(
        "audio_transcription_failed",
        err instanceof Error ? err.message : "Audio transcription failed",
      );
    }

    const rawJson = completion.text?.trim();
    if (!rawJson) {
      throw new ExtractionError(
        "empty_transcript",
        "Gemini returned an empty audio transcript",
      );
    }

    let parsed: AudioTranscriptPayload;
    try {
      parsed = JSON.parse(rawJson) as AudioTranscriptPayload;
    } catch {
      throw new ExtractionError(
        "invalid_transcript_json",
        "Gemini returned invalid JSON for audio transcript",
      );
    }

    if (!parsed || !Array.isArray(parsed.segments) || parsed.segments.length === 0) {
      throw new ExtractionError(
        "empty_transcript",
        "Audio transcript contains no segments",
      );
    }

    const pages: ExtractedPage[] = [];
    for (const seg of parsed.segments) {
      const text = typeof seg.text === "string" ? seg.text.trim() : "";
      if (!text) continue;

      const startTime = typeof seg.start_time === "string" ? seg.start_time.trim() : "00:00";
      const endTime = typeof seg.end_time === "string" ? seg.end_time.trim() : startTime;
      const formattedText = `[${startTime} - ${endTime}] ${text}`;

      pages.push({
        pageNumber: pages.length + 1,
        rawText: formattedText,
        characterCount: formattedText.length,
        metadata: {
          startTime,
          endTime,
        },
      });
    }

    if (pages.length === 0) {
      throw new ExtractionError(
        "empty_transcript",
        "Audio transcript segments contained no text",
      );
    }

    return {
      pages,
      metadata: {
        sourceFormat: geminiMime,
        language: parsed.language || "fa",
        segmentCount: pages.length,
      },
    };
  }
}
