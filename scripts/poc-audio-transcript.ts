/**
 * Standalone Proof of Concept: Audio Transcription via Gemini Files API
 *
 * Completely isolated from Production (DocumentService, GenerationService, Worker, DB).
 * Uses existing GEMINI_API_KEY_* from .env via GeminiKeyPool without logging credentials.
 *
 * Usage:
 *   npx tsx scripts/poc-audio-transcript.ts --check-models
 *   npx tsx scripts/poc-audio-transcript.ts --file scratch/audio-samples/sample.mp3
 */

import fs from "node:fs";
import path from "node:path";
import { GeminiKeyPool } from "../apps/api/src/modules/generation/gateway/gemini-key-pool.js";

const GEMINI_BASE = "https://generativelanguage.googleapis.com";
const TIMEOUT_MS = 300_000; // 5 minutes per request

function parseEnvFile(filePath: string): Record<string, string> {
  if (!fs.existsSync(filePath)) return {};
  const result: Record<string, string> = {};
  const content = fs.readFileSync(filePath, "utf8");
  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const k = trimmed.slice(0, eq).trim();
    const v = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
    if (k && v) result[k] = v;
  }
  return result;
}

function loadEnvKeys(): Array<{ source: string; key: string }> {
  const sources: Array<{ name: string; env: Record<string, string | undefined> }> = [
    { name: "process.env", env: process.env },
    { name: ".env", env: parseEnvFile(path.resolve(process.cwd(), ".env")) },
    { name: ".env.worker-ai", env: parseEnvFile(path.resolve(process.cwd(), ".env.worker-ai")) },
  ];

  const seen = new Set<string>();
  const keys: Array<{ source: string; key: string }> = [];

  const addKey = (source: string, raw?: string) => {
    const k = raw?.trim();
    if (!k || seen.has(k)) return;
    seen.add(k);
    keys.push({ source, key: k });
  };

  for (const src of sources) {
    for (let i = 1; i <= 10; i++) {
      addKey(`${src.name}:GEMINI_API_KEY_${i}`, src.env[`GEMINI_API_KEY_${i}`]);
    }
    if (src.env.GEMINI_API_KEYS) {
      for (const part of src.env.GEMINI_API_KEYS.split(",")) {
        addKey(`${src.name}:GEMINI_API_KEYS`, part);
      }
    }
    addKey(`${src.name}:GEMINI_API_KEY`, src.env.GEMINI_API_KEY);
  }

  return keys;
}

function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const map: Record<string, string> = {
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".m4a": "audio/mp4",
    ".mp4": "audio/mp4",
    ".ogg": "audio/ogg",
    ".webm": "audio/webm",
    ".flac": "audio/flac",
    ".aac": "audio/aac",
  };
  return map[ext] || "audio/mpeg";
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function checkModelAccess(
  apiKey: string,
  keyLabel: string,
  model: string,
): Promise<{ ok: boolean; status: number }> {
  const url = `${GEMINI_BASE}/v1beta/models/${encodeURIComponent(model)}`;
  const res = await fetchWithTimeout(url, {
    method: "GET",
    headers: { "x-goog-api-key": apiKey },
  }, 15_000);
  const text = await res.text();
  if (res.ok) {
    const data = JSON.parse(text) as {
      supportedGenerationMethods?: string[];
      inputTokenLimit?: number;
      outputTokenLimit?: number;
    };
    console.log(`[MODEL CHECK] [${keyLabel}] ${model}: ACCESSIBLE (HTTP ${res.status})`);
    console.log(`  - supportedGenerationMethods: ${JSON.stringify(data.supportedGenerationMethods)}`);
    console.log(`  - inputTokenLimit: ${data.inputTokenLimit}, outputTokenLimit: ${data.outputTokenLimit}`);
    return { ok: true, status: res.status };
  } else {
    console.log(`[MODEL CHECK] [${keyLabel}] ${model}: NOT ACCESSIBLE (HTTP ${res.status})`);
    console.log(`  - response: ${text.slice(0, 200).replace(/\n/g, " ")}`);
    return { ok: false, status: res.status };
  }
}

async function uploadToFilesApi(
  apiKey: string,
  filePath: string,
  mimeType: string,
): Promise<{ name: string; uri: string }> {
  const fileBytes = fs.readFileSync(filePath);
  const fileName = path.basename(filePath);

  // Start resumable upload
  const startRes = await fetchWithTimeout(
    `${GEMINI_BASE}/upload/v1beta/files`,
    {
      method: "POST",
      headers: {
        "x-goog-api-key": apiKey,
        "X-Goog-Upload-Protocol": "resumable",
        "X-Goog-Upload-Command": "start",
        "X-Goog-Upload-Header-Content-Length": String(fileBytes.byteLength),
        "X-Goog-Upload-Header-Content-Type": mimeType,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ file: { display_name: fileName } }),
    },
    30_000,
  );

  if (!startRes.ok) {
    throw new Error(`Files API start failed: HTTP ${startRes.status} ${await startRes.text()}`);
  }

  const uploadUrl = startRes.headers.get("x-goog-upload-url");
  if (!uploadUrl) {
    throw new Error("Files API did not return x-goog-upload-url header");
  }

  // Upload bytes
  const uploadRes = await fetchWithTimeout(uploadUrl, {
    method: "POST",
    headers: {
      "Content-Length": String(fileBytes.byteLength),
      "X-Goog-Upload-Offset": "0",
      "X-Goog-Upload-Command": "upload, finalize",
    },
    body: fileBytes,
  });

  if (!uploadRes.ok) {
    throw new Error(`Files API upload failed: HTTP ${uploadRes.status} ${await uploadRes.text()}`);
  }

  const uploaded = (await uploadRes.json()) as {
    file: { name: string; uri: string; state?: string };
  };

  // Poll until ACTIVE
  let state = uploaded.file.state;
  const fileResourceName = uploaded.file.name;
  let attempts = 0;
  while (state === "PROCESSING" && attempts < 30) {
    await new Promise((r) => setTimeout(r, 2000));
    const pollRes = await fetchWithTimeout(
      `${GEMINI_BASE}/v1beta/${fileResourceName}`,
      {
        method: "GET",
        headers: { "x-goog-api-key": apiKey },
      },
      15_000,
    );
    if (pollRes.ok) {
      const pollData = (await pollRes.json()) as { state?: string };
      state = pollData.state;
    }
    attempts++;
  }

  if (state && state !== "ACTIVE") {
    throw new Error(`Uploaded file state is ${state}, expected ACTIVE`);
  }

  return { name: uploaded.file.name, uri: uploaded.file.uri };
}

async function deleteFromFilesApi(apiKey: string, fileName: string): Promise<void> {
  await fetchWithTimeout(
    `${GEMINI_BASE}/v1beta/${fileName}`,
    {
      method: "DELETE",
      headers: { "x-goog-api-key": apiKey },
    },
    15_000,
  ).catch(() => {});
}

async function runTranscribe(
  apiKey: string,
  model: string,
  fileUri: string,
  mimeType: string,
) {
  const prompt = [
    "این فایل صوتی یک جلسه آموزشی به زبان فارسی است.",
    "لطفاً متن کامل (Transcript) آن را با دقت بالا استخراج کن.",
    "قوانین:",
    "1. تمام جملات را بدون حذف یا خلاصه‌سازی بنویس.",
    "2. اصطلاحات تخصصی پزشکی/فارماکولوژی و نام داروها را با املای دقیق انگلیسی یا فارسی (مطابق گفتار) حفظ کن.",
    "3. در صورت تشخیص تغییر گوینده (مثلاً استاد و دانشجو)، برچسب گوینده را مشخص کن.",
    "4. در ابتدای هر بخش یا تغییر موضوع، زمان‌بندی تقریبی [MM:SS] را ذکر کن.",
    "5. اگر بخشی واقعاً نامفهوم است، با [نامفهوم] مشخص کن.",
  ].join("\n");

  const startMs = Date.now();
  const res = await fetchWithTimeout(
    `${GEMINI_BASE}/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: "POST",
      headers: {
        "x-goog-api-key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [
              { fileData: { mimeType, fileUri } },
              { text: prompt },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.1,
        },
      }),
    },
  );

  const elapsedMs = Date.now() - startMs;
  const rawBody = await res.text();

  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      elapsedMs,
      error: rawBody.slice(0, 500),
    };
  }

  const parsed = JSON.parse(rawBody) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
      finishReason?: string;
    }>;
    usageMetadata?: {
      promptTokenCount?: number;
      candidatesTokenCount?: number;
      totalTokenCount?: number;
      promptTokensDetails?: unknown;
    };
  };

  const text = parsed.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
  return {
    ok: true,
    status: res.status,
    elapsedMs,
    finishReason: parsed.candidates?.[0]?.finishReason,
    usageMetadata: parsed.usageMetadata,
    transcript: text,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const keyEntries = loadEnvKeys();
  if (keyEntries.length === 0) {
    console.error("No GEMINI_API_KEY* found in process.env, .env, or .env.worker-ai");
    process.exit(1);
  }

  console.log(`Loaded ${keyEntries.length} unique Gemini API key(s) into GeminiKeyPool.`);
  const pool = new GeminiKeyPool({ apiKeys: keyEntries.map((k) => k.key) });
  const sourceByKey = new Map(keyEntries.map((k, idx) => [k.key, `key#${idx + 1} (${k.source})`]));

  if (args.includes("--check-models")) {
    const models = ["gemini-3.5-flash-lite", "gemini-3.5-transcribe"];
    let anySuccess = false;
    for (let i = 0; i < keyEntries.length; i++) {
      const entry = keyEntries[i];
      const label = `key#${i + 1} (${entry.source})`;
      for (const model of models) {
        const res = await checkModelAccess(entry.key, label, model);
        if (res.ok) anySuccess = true;
      }
    }
    if (!anySuccess) {
      console.error("\nNo key succeeded for any model.");
      process.exit(1);
    }
    return;
  }

  const slot = await pool.acquireKeySlotAsync({ model: "gemini-3.5-flash-lite", isInteractive: true });
  if (!slot) {
    console.error("Failed to acquire key slot from GeminiKeyPool");
    process.exit(1);
  }

  const fileIdx = args.indexOf("--file");
  if (fileIdx === -1 || !args[fileIdx + 1]) {
    console.error("Usage: --check-models OR --file <path-to-audio>");
    process.exit(1);
  }

  const filePath = path.resolve(process.cwd(), args[fileIdx + 1]);
  if (!fs.existsSync(filePath)) {
    console.error(`File not found: ${filePath}`);
    process.exit(1);
  }

  const mimeType = getMimeType(filePath);
  const sizeMb = (fs.statSync(filePath).size / (1024 * 1024)).toFixed(2);

  let activeKey = "";
  let uploaded: { name: string; uri: string } | null = null;
  for (let i = 0; i < keyEntries.length; i++) {
    const entry = keyEntries[i];
    const label = `key#${i + 1} (${entry.source})`;
    try {
      console.log(`Uploading ${path.basename(filePath)} (${sizeMb} MB, ${mimeType}) to Gemini Files API using ${label}...`);
      uploaded = await uploadToFilesApi(entry.key, filePath, mimeType);
      activeKey = entry.key;
      console.log(`Uploaded successfully. Resource: ${uploaded.name}`);
      break;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`${label} failed: ${msg.slice(0, 180)}`);
      if (i === keyEntries.length - 1) {
        throw err;
      }
    }
  }

  if (!uploaded) {
    throw new Error("Failed to upload file with any available key.");
  }

  try {
    console.log("\n--- Running Method A: gemini-3.5-flash-lite ---");
    const resA = await runTranscribe(activeKey, "gemini-3.5-flash-lite", uploaded.uri, mimeType);
    console.log(`Method A status: ${resA.ok ? "OK" : "FAILED"} (${resA.elapsedMs} ms)`);
    if (resA.usageMetadata) console.log("Usage Metadata:", JSON.stringify(resA.usageMetadata));

    console.log("\n--- Running Method B: gemini-3.5-transcribe ---");
    const resB = await runTranscribe(activeKey, "gemini-3.5-transcribe", uploaded.uri, mimeType);
    console.log(`Method B status: ${resB.ok ? "OK" : "FAILED"} (${resB.elapsedMs} ms)`);
    if (resB.usageMetadata) console.log("Usage Metadata:", JSON.stringify(resB.usageMetadata));
    if (!resB.ok) console.log("Method B error:", resB.error);

    const outDir = path.resolve(process.cwd(), "scratch/audio-samples/results");
    fs.mkdirSync(outDir, { recursive: true });
    const outPath = path.join(outDir, `${path.basename(filePath)}.json`);
    fs.writeFileSync(
      outPath,
      JSON.stringify({ file: path.basename(filePath), sizeMb, mimeType, methodA: resA, methodB: resB }, null, 2),
    );
    console.log(`\nFull results saved to: ${outPath}`);
  } finally {
    await deleteFromFilesApi(activeKey, uploaded.name);
    console.log("Cleaned up temporary file from Gemini Files API.");
  }
}

main().catch((err) => {
  console.error("PoC Error:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
