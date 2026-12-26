/**
 * Document-level Mind Map Generator.
 *
 * Reuses the existing Mind Map hierarchy, parsing, validation, and chemical
 * enrichment utilities directly from `mind-map-hierarchy.ts`,
 * `mind-map-chemical-enricher.ts`, and `@avana/domain` without altering
 * Module-level `MindMapService` behavior.
 */

import type { DocumentId, OrganizationId } from "@avana/domain";
import { validateMindMapAiBase } from "@avana/domain";
import type { MindMapAiBase } from "@avana/contracts";
import type { ModelGateway } from "../generation/gateway/types.js";
import { cleanAndParseJson } from "../generation/engine/resilient-json-parser.js";
import {
  extractSourceOutline,
  parseSkeletonResponse,
  flattenSkeletonToAiBaseNodes,
  cleanDeterministicSkeletonDefects,
  analyzeSkeletonAnomalies,
} from "./mind-map-hierarchy.js";
import { enrichMindMapAiBaseChemicalsAsync } from "./mind-map-chemical-enricher.js";

export interface DocumentMindMapGenerationInput {
  gateway: ModelGateway;
  title: string;
  sourceText: string;
  organizationId: OrganizationId;
  documentId: DocumentId;
  correlationId: string;
}

export interface DocumentMindMapGenerationResult {
  aiBase: MindMapAiBase;
  model: string;
  tokenUsage: {
    inputTokens: number;
    outputTokens: number;
  };
}

export const DOCUMENT_MIND_MAP_PROMPT_VERSION = "2.0-doc-skeleton";

const SYSTEM_PROMPT = `شما معمار ارشد دانش پزشکی و داروشناسی در پلتفرم آوانا (AVANA) هستید.
وظیفه شما طراحی **نقشه ذهنی سلسله‌مراتبی (Hierarchical Mind Map)** از کل به جزء بر اساس متن منبع است.

اصول و قوانین الزامی:
۱. خروجی فقط و فقط یک شیء JSON معتبر با کلید ریشه "root" و ساختار تو در تو (children) باشد. سقف کل گره‌ها ۱۲۰ گره است (عمق مطلوب ۳ الی ۶ سطح).
۲. محورها و دسته‌های کلان مرجع را در سطح اول زیر "root" بسازید (معمولاً ۳ الی ۷ محور اصلی).
۳. مفاهیم هم‌خانواده را زیر یک گره "nodeRole": "category" قرار دهید و گره category را بدون فرزند رها نکنید.
۴. ویژگی‌های وابسته مانند «مکانیسم اثر»، «موارد مصرف»، «عوارض جانبی» و «فارماکوکینتیک» را زیر گره دارو یا دسته مربوطه قرار دهید.
۵. عناوین ("title") کوتاه، علمی و گویا (۱ تا ۴ کلمه) و شناسه‌ها ("id") به فرمت انگلیسی node_<slug> باشند.
۶. وفاداری کامل به منبع: فقط مفاهیم مستند به متن منبع را در ساختار بگنجانید.`;

export async function generateDocumentMindMapFromSource(
  input: DocumentMindMapGenerationInput,
): Promise<DocumentMindMapGenerationResult> {
  const { gateway, title, sourceText, organizationId, documentId, correlationId } = input;
  const trimmedTitle = title.trim() || "نقشه ذهنی منبع";
  const trimmedSource = sourceText.trim();

  if (!trimmedSource) {
    throw new Error("متن منبع برای تولید نقشه ذهنی خالی است.");
  }

  const sourceOutline = extractSourceOutline(trimmedSource);

  const userPrompt = `موضوع سند آموزشی: «${trimmedTitle}»
${sourceOutline ? `\nساختار خام سرفصل‌های منبع:\n${sourceOutline}\n` : ""}
متن معتبر آموزشی منبع:
${trimmedSource}

لطفاً اسکلت سلسله‌مراتبی تو در تو (Nested Tree) نقشه مفهومی را در قالب JSON زیر تولید کنید:
{
  "root": {
    "id": "root",
    "title": "${trimmedTitle}",
    "nodeRole": "category",
    "category": "general",
    "children": [
      {
        "id": "node_example_category",
        "title": "دسته اصلی",
        "nodeRole": "category",
        "category": "general",
        "children": [
          {
            "id": "node_example_concept",
            "title": "مفهوم کلیدی",
            "nodeRole": "concept",
            "category": "general",
            "shortSummary": "خلاصه کوتاه علمی مستند به منبع"
          }
        ]
      }
    ]
  }
}`;

  const response = await gateway.complete({
    promptVersion: DOCUMENT_MIND_MAP_PROMPT_VERSION,
    routeKey: "mind_map",
    correlationId,
    documentId,
    organizationId,
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: userPrompt },
    ],
    jsonSchema: { type: "mind_map_skeleton" },
    stage: "review_summary",
  });

  const modelName =
    typeof response.model === "string" && response.model.trim().length > 0
      ? response.model
      : "gemini-3.5-flash-lite";

  const parsed = cleanAndParseJson<Record<string, unknown>>(response.text, "mind_map");

  const isNestedSkeleton = Boolean(
    parsed &&
      typeof parsed === "object" &&
      !Array.isArray(parsed) &&
      parsed.root &&
      typeof parsed.root === "object" &&
      !parsed.nodes,
  );

  let rawAiBase: Record<string, unknown>;

  if (isNestedSkeleton) {
    let skeleton = parseSkeletonResponse(parsed);
    if (!skeleton) {
      throw new Error("ساختار اسکلت مایندمپ قابل پردازش نیست.");
    }
    skeleton = cleanDeterministicSkeletonDefects(skeleton);
    // Run anomaly analyzer purely for diagnostics / deterministic invariants
    analyzeSkeletonAnomalies(skeleton);
    const flattened = flattenSkeletonToAiBaseNodes(skeleton, trimmedTitle);
    rawAiBase = {
      rootNodeId: flattened.rootNodeId,
      generatedAt: new Date().toISOString(),
      model: modelName,
      nodes: flattened.nodes,
    };
  } else {
    rawAiBase = {
      ...parsed,
      generatedAt:
        typeof parsed.generatedAt === "string"
          ? parsed.generatedAt
          : new Date().toISOString(),
      model: typeof parsed.model === "string" ? parsed.model : modelName,
    };
  }

  const validatedAiBase = validateMindMapAiBase(rawAiBase);
  const enrichedAiBase = await enrichMindMapAiBaseChemicalsAsync(validatedAiBase);

  return {
    aiBase: enrichedAiBase,
    model: modelName,
    tokenUsage: {
      inputTokens: response.usage?.inputTokens ?? 0,
      outputTokens: response.usage?.outputTokens ?? 0,
    },
  };
}
