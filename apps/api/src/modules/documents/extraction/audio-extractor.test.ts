import { describe, expect, it, vi } from "vitest";
import type { DocumentId, OrganizationId } from "@avana/domain";
import {
  AudioTranscriptExtractor,
  toGeminiAudioMimeType,
} from "./audio-extractor.js";
import { selectExtractor } from "./extractor-registry.js";
import { PdfTextExtractor } from "./pdf-extractor.js";
import { DocxTextExtractor } from "./docx-extractor.js";
import { ExtractionError } from "./types.js";
import { buildChunks } from "./chunker.js";
import { GeminiModelGateway } from "../../generation/gateway/gemini.js";

describe("AudioTranscriptExtractor & Pipeline Integration", () => {
  it("1. detects supported audio MIME types and rejects unsupported ones", () => {
    const extractor = new AudioTranscriptExtractor();
    expect(extractor.supports("audio/mp4")).toBe(true);
    expect(extractor.supports("audio/x-m4a")).toBe(true);
    expect(extractor.supports("audio/mpeg")).toBe(true);
    expect(extractor.supports("audio/wav")).toBe(true);
    expect(extractor.supports("audio/aac")).toBe(true);
    expect(extractor.supports("audio/ogg")).toBe(true);
    expect(extractor.supports("audio/flac")).toBe(true);
    expect(extractor.supports("audio/webm")).toBe(true);
    expect(extractor.supports("video/avi")).toBe(false);
    expect(extractor.supports("application/pdf")).toBe(false);

    expect(toGeminiAudioMimeType("audio/x-m4a")).toBe("audio/mp4");
    expect(() => toGeminiAudioMimeType("video/avi")).toThrow(ExtractionError);
  });

  it("2. selects AudioTranscriptExtractor from extractor-registry", () => {
    const extractor = selectExtractor("audio/mp4");
    expect(extractor).toBeInstanceOf(AudioTranscriptExtractor);
  });

  it("3 & 4. extracts Persian transcript and preserves timestamps", async () => {
    const mockTranscriber = {
      transcribeAudio: vi.fn().mockResolvedValue({
        text: JSON.stringify({
          language: "fa",
          segments: [
            {
              start_time: "00:00",
              end_time: "00:45",
              text: "سلام به همه دانشجویان عزیز، امروز مبحث فارماکوگنوزی را شروع می‌کنیم.",
            },
            {
              start_time: "00:45",
              end_time: "01:30",
              text: "آلکالوئیدها ترکیبات نیتروژن‌دار با اثرات دارویی مهم هستند.",
            },
          ],
        }),
        model: "gemini-3.5-flash-lite",
        usage: { inputTokens: 1200, outputTokens: 80 },
        finishReason: "STOP",
      }),
    };

    const extractor = selectExtractor("audio/mp4", {
      audioTranscriber: mockTranscriber,
    });
    const result = await extractor.extract({
      data: Buffer.from("fake-m4a-bytes"),
      mimeType: "audio/x-m4a",
      originalName: "گنوزی_۲۲.m4a",
    });

    expect(result.pages).toHaveLength(2);
    expect(result.pages[0].pageNumber).toBe(1);
    expect(result.pages[0].rawText).toContain("[00:00 - 00:45]");
    expect(result.pages[0].rawText).toContain("فارماکوگنوزی");
    expect(result.pages[0].metadata).toEqual({
      startTime: "00:00",
      endTime: "00:45",
    });
    expect(result.metadata?.language).toBe("fa");
  });

  it("5. handles empty Gemini output", async () => {
    const mockTranscriber = {
      transcribeAudio: vi.fn().mockResolvedValue({
        text: "   ",
        model: "gemini-3.5-flash-lite",
        usage: { inputTokens: 10, outputTokens: 0 },
        finishReason: "STOP",
      }),
    };
    const extractor = new AudioTranscriptExtractor(mockTranscriber);
    await expect(
      extractor.extract({
        data: Buffer.from("bytes"),
        mimeType: "audio/mp4",
        originalName: "test.m4a",
      }),
    ).rejects.toMatchObject({ code: "empty_transcript" });
  });

  it("6. handles invalid JSON from Gemini", async () => {
    const mockTranscriber = {
      transcribeAudio: vi.fn().mockResolvedValue({
        text: "{not-valid-json",
        model: "gemini-3.5-flash-lite",
        usage: { inputTokens: 10, outputTokens: 5 },
        finishReason: "STOP",
      }),
    };
    const extractor = new AudioTranscriptExtractor(mockTranscriber);
    await expect(
      extractor.extract({
        data: Buffer.from("bytes"),
        mimeType: "audio/mpeg",
        originalName: "test.mp3",
      }),
    ).rejects.toMatchObject({ code: "invalid_transcript_json" });
  });

  it("7. handles API error from transcriber", async () => {
    const mockTranscriber = {
      transcribeAudio: vi.fn().mockRejectedValue(new Error("HTTP 503 Service Unavailable")),
    };
    const extractor = new AudioTranscriptExtractor(mockTranscriber);
    await expect(
      extractor.extract({
        data: Buffer.from("bytes"),
        mimeType: "audio/wav",
        originalName: "test.wav",
      }),
    ).rejects.toMatchObject({ code: "audio_transcription_failed" });
  });

  it("8. retries on 503 and cleans up temporary Gemini file in finally", async () => {
    const calls: string[] = [];
    let generateAttempts = 0;

    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push(`${method} ${url}`);

      if (url.includes("/upload/v1beta/files")) {
        return new Response(
          JSON.stringify({
            file: {
              name: "files/temp-audio-1",
              uri: "https://generativelanguage.googleapis.com/v1beta/files/temp-audio-1",
              state: "ACTIVE",
            },
          }),
          { status: 200 },
        );
      }

      if (url.includes(":generateContent")) {
        generateAttempts++;
        if (generateAttempts === 1) {
          return new Response(JSON.stringify({ error: { message: "Overloaded" } }), {
            status: 503,
            statusText: "Service Unavailable",
          });
        }
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        language: "fa",
                        segments: [{ start_time: "00:00", end_time: "00:10", text: "تست موفق" }],
                      }),
                    },
                  ],
                },
                finishReason: "STOP",
              },
            ],
            usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20 },
          }),
          { status: 200 },
        );
      }

      if (method === "DELETE" && url.includes("/v1beta/files/temp-audio-1")) {
        return new Response("{}", { status: 200 });
      }

      return new Response("Not Found", { status: 404 });
    }) as unknown as typeof fetch;

    const gateway = new GeminiModelGateway({
      apiKey: "test-key-1",
      fetchFn,
      sleepFn: async () => {},
    });

    const res = await gateway.transcribeAudio({
      audioData: Buffer.from("audio-bytes"),
      mimeType: "audio/mp4",
      prompt: "Transcribe",
      correlationId: "corr-1",
      organizationId: "org-1" as OrganizationId,
      documentId: "doc-1" as DocumentId,
    });

    expect(res.usage.inputTokens).toBe(100);
    expect(res.usage.outputTokens).toBe(20);
    expect(generateAttempts).toBe(2);
    expect(calls.filter((c) => c.startsWith("DELETE "))).toHaveLength(2);
  });

  it("9. keeps PDF and DOCX extractors unchanged", () => {
    expect(selectExtractor("application/pdf")).toBeInstanceOf(PdfTextExtractor);
    expect(
      selectExtractor("application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
    ).toBeInstanceOf(DocxTextExtractor);
  });

  it("10. flows extracted transcript into document_chunks via buildChunks", async () => {
    const mockTranscriber = {
      transcribeAudio: vi.fn().mockResolvedValue({
        text: JSON.stringify({
          language: "fa",
          segments: [
            { start_time: "00:00", end_time: "00:30", text: "بخش اول درس" },
            { start_time: "00:30", end_time: "01:00", text: "بخش دوم درس" },
          ],
        }),
        model: "gemini-3.5-flash-lite",
        usage: { inputTokens: 50, outputTokens: 20 },
        finishReason: "STOP",
      }),
    };

    const extractor = new AudioTranscriptExtractor(mockTranscriber);
    const extraction = await extractor.extract({
      data: Buffer.from("audio"),
      mimeType: "audio/mp4",
      originalName: "lecture.m4a",
    });

    const chunks = buildChunks(
      "doc-123" as DocumentId,
      "org-123" as OrganizationId,
      extraction.pages,
      1,
    );

    expect(chunks).toHaveLength(2);
    expect(chunks[0].content).toBe("[00:00 - 00:30] بخش اول درس");
    expect(chunks[1].content).toBe("[00:30 - 01:00] بخش دوم درس");
    expect(chunks[0].startPage).toBe(1);
    expect(chunks[1].startPage).toBe(2);
  });
});
