import {
  DomainError,
  MAX_REFERENCE_EXTRACTED_CONTENT_LENGTH,
  MAX_REFERENCE_TITLE_LENGTH,
} from "@avana/domain";

const CROSSREF_BASE_URL = "https://api.crossref.org";
const NCBI_EFETCH_BASE_URL = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi";
const DEFAULT_LOOKUP_TIMEOUT_MS = 5000;
const MAX_LOOKUP_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MB hard cap
const USER_AGENT = "AVANA-PresentationAssistant/1.0 (https://avana.ir; mailto:support@avana.ir)";

const DOI_REGEX = /^10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+$/;
const PMID_REGEX = /^\d{1,10}$/;

export interface ScientificArticleLookupResult {
  title: string;
  authors: string[];
  year: number | null;
  journal: string | null;
  doi: string | null;
  pmid: string | null;
  url: string | null;
  abstract: string | null;
  sourceProvider: "crossref" | "ncbi";
  hasAbstract: boolean;
}

export interface ScientificArticleLookupOptions {
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

/**
 * Normalize and validate a DOI string.
 * Strips common URL/prefix wrappers (https://doi.org/, dx.doi.org, doi:).
 */
export function normalizeAndValidateDoi(rawDoi: string): string {
  const cleaned = rawDoi
    .trim()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//i, "")
    .replace(/^doi:\s*/i, "")
    .trim()
    .toLowerCase();

  if (!cleaned || !DOI_REGEX.test(cleaned)) {
    throw new DomainError(
      "bad_request",
      "شناسه DOI واردشده معتبر نیست. مثال معتبر: 10.1056/NEJMoa2033700",
    );
  }

  return cleaned;
}

/**
 * Normalize and validate a PubMed ID (PMID) string.
 * Strips common URL/prefix wrappers (PMID:, pubmed.ncbi.nlm.nih.gov/).
 */
export function normalizeAndValidatePmid(rawPmid: string): string {
  const cleaned = rawPmid
    .trim()
    .replace(/^pmid:\s*/i, "")
    .replace(/^https?:\/\/pubmed\.ncbi\.nlm\.nih\.gov\//i, "")
    .replace(/\/+$/, "")
    .trim();

  if (!cleaned || !PMID_REGEX.test(cleaned) || Number(cleaned) <= 0) {
    throw new DomainError(
      "bad_request",
      "شناسه PubMed (PMID) واردشده معتبر نیست. لطفاً فقط عدد شناسه (مثال: 32456789) را وارد کنید.",
    );
  }

  return cleaned;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : "";
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : "";
    });
}

function stripXmlAndClean(raw: string): string {
  const withoutTags = raw.replace(/<[^>]+>/g, " ");
  return decodeXmlEntities(withoutTags)
    .replace(/\s+/g, " ")
    .trim();
}

function sanitizeTitle(raw: string): string {
  const cleaned = stripXmlAndClean(raw);
  if (cleaned.length > MAX_REFERENCE_TITLE_LENGTH) {
    return cleaned.slice(0, MAX_REFERENCE_TITLE_LENGTH).trim();
  }
  return cleaned;
}

function sanitizeAbstract(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = decodeXmlEntities(raw.replace(/<[^>]+>/g, " "))
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  if (!cleaned) return null;
  if (cleaned.length > MAX_REFERENCE_EXTRACTED_CONTENT_LENGTH) {
    return cleaned.slice(0, MAX_REFERENCE_EXTRACTED_CONTENT_LENGTH).trim();
  }
  return cleaned;
}

function extractFirstXmlTag(xml: string, tagName: string): string | null {
  const regex = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)</${tagName}>`, "i");
  const match = xml.match(regex);
  return match ? match[1] : null;
}

function extractAllXmlTags(xml: string, tagName: string): Array<{ attrs: string; body: string }> {
  const regex = new RegExp(`<${tagName}(\\s[^>]*)?>([\\s\\S]*?)</${tagName}>`, "gi");
  const results: Array<{ attrs: string; body: string }> = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(xml)) !== null) {
    results.push({ attrs: match[1] ?? "", body: match[2] ?? "" });
  }
  return results;
}

function extractCrossrefYear(message: Record<string, unknown>): number | null {
  const dateFields = ["published", "published-print", "published-online", "issued", "created"];
  for (const field of dateFields) {
    const val = message[field] as { "date-parts"?: unknown } | undefined;
    const parts = val?.["date-parts"];
    if (Array.isArray(parts) && Array.isArray(parts[0]) && typeof parts[0][0] === "number") {
      const year = parts[0][0];
      if (year >= 1800 && year <= 2100) {
        return year;
      }
    }
  }
  return null;
}

/**
 * Service for fetching authoritative scientific article metadata (and abstracts when available)
 * exclusively from Crossref REST API (DOI) and NCBI E-utilities (PubMed/PMID).
 */
export class ScientificArticleLookupService {
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(options?: ScientificArticleLookupOptions) {
    this.timeoutMs = options?.timeoutMs ?? DEFAULT_LOOKUP_TIMEOUT_MS;
    this.fetchFn = options?.fetchFn ?? globalThis.fetch;
  }

  /**
   * Look up an article by DOI or PMID.
   * Prioritizes DOI via Crossref when type is "doi", and PMID via NCBI when type is "pubmed".
   */
  async lookup(params: {
    type: "doi" | "pubmed";
    identifier: string;
  }): Promise<ScientificArticleLookupResult> {
    if (params.type === "doi") {
      return this.lookupByDoi(params.identifier);
    }
    if (params.type === "pubmed") {
      return this.lookupByPmid(params.identifier);
    }
    throw new DomainError(
      "bad_request",
      "فقط شناسه‌های DOI و PubMed (PMID) پشتیبانی می‌شوند.",
    );
  }

  async lookupByDoi(rawDoi: string): Promise<ScientificArticleLookupResult> {
    const doi = normalizeAndValidateDoi(rawDoi);
    const url = `${CROSSREF_BASE_URL}/works/${encodeURIComponent(doi)}`;

    const rawText = await this.fetchBoundedText(url, {
      accept: "application/json",
      providerLabel: "Crossref",
      notFoundMessage: "مقاله‌ای با این شناسه DOI در پایگاه Crossref پیدا نشد.",
    });

    let payload: { message?: Record<string, unknown> };
    try {
      payload = JSON.parse(rawText) as { message?: Record<string, unknown> };
    } catch {
      throw new DomainError(
        "unprocessable",
        "پاسخ دریافتی از سرویس Crossref نامعتبر است.",
      );
    }

    const msg = payload?.message;
    if (!msg || typeof msg !== "object") {
      throw new DomainError(
        "unprocessable",
        "اطلاعات مقاله دریافت‌شده از Crossref ناقص است.",
      );
    }

    const rawTitles = Array.isArray(msg.title) ? msg.title : [];
    const firstTitle = typeof rawTitles[0] === "string" ? sanitizeTitle(rawTitles[0]) : "";
    if (!firstTitle) {
      throw new DomainError(
        "bad_request",
        "اطلاعات مقاله دریافت‌شده از Crossref ناقص است (عنوان مقاله موجود نیست).",
      );
    }

    const authors: string[] = [];
    if (Array.isArray(msg.author)) {
      for (const a of msg.author) {
        if (!a || typeof a !== "object") continue;
        const authorObj = a as Record<string, unknown>;
        const given = typeof authorObj.given === "string" ? authorObj.given.trim() : "";
        const family = typeof authorObj.family === "string" ? authorObj.family.trim() : "";
        const collective = typeof authorObj.name === "string" ? authorObj.name.trim() : "";
        const fullName = [given, family].filter(Boolean).join(" ").trim() || collective;
        if (fullName) {
          authors.push(stripXmlAndClean(fullName));
        }
      }
    }

    const containerTitles = Array.isArray(msg["container-title"]) ? msg["container-title"] : [];
    const journal =
      typeof containerTitles[0] === "string" && stripXmlAndClean(containerTitles[0])
        ? stripXmlAndClean(containerTitles[0])
        : null;

    const year = extractCrossrefYear(msg);
    const canonicalDoi =
      typeof msg.DOI === "string" && msg.DOI.trim()
        ? msg.DOI.trim().toLowerCase()
        : doi;

    const abstract =
      typeof msg.abstract === "string" ? sanitizeAbstract(msg.abstract) : null;

    const officialUrl =
      typeof msg.URL === "string" && /^https?:\/\//i.test(msg.URL.trim())
        ? msg.URL.trim()
        : `https://doi.org/${canonicalDoi}`;

    return {
      title: firstTitle,
      authors,
      year,
      journal,
      doi: canonicalDoi,
      pmid: null,
      url: officialUrl,
      abstract,
      sourceProvider: "crossref",
      hasAbstract: Boolean(abstract),
    };
  }

  async lookupByPmid(rawPmid: string): Promise<ScientificArticleLookupResult> {
    const pmid = normalizeAndValidatePmid(rawPmid);
    const url = `${NCBI_EFETCH_BASE_URL}?db=pubmed&id=${encodeURIComponent(pmid)}&retmode=xml`;

    const xml = await this.fetchBoundedText(url, {
      accept: "application/xml, text/xml",
      providerLabel: "PubMed",
      notFoundMessage: "مقاله‌ای با این شناسه PubMed پیدا نشد.",
    });

    if (!xml || !xml.includes("<")) {
      throw new DomainError(
        "unprocessable",
        "پاسخ دریافتی از سرویس PubMed نامعتبر است.",
      );
    }
    if (!xml.includes("<PubmedArticle")) {
      throw new DomainError(
        "not_found",
        "مقاله‌ای با این شناسه PubMed پیدا نشد.",
      );
    }

    const articleXml = extractFirstXmlTag(xml, "PubmedArticle") ?? xml;

    const rawTitle = extractFirstXmlTag(articleXml, "ArticleTitle");
    const title = rawTitle ? sanitizeTitle(rawTitle) : "";
    if (!title) {
      throw new DomainError(
        "bad_request",
        "اطلاعات مقاله دریافت‌شده از PubMed ناقص است (عنوان مقاله موجود نیست).",
      );
    }

    // Authors
    const authors: string[] = [];
    const authorListXml = extractFirstXmlTag(articleXml, "AuthorList") ?? "";
    for (const authorTag of extractAllXmlTags(authorListXml, "Author")) {
      const foreName = extractFirstXmlTag(authorTag.body, "ForeName");
      const lastName = extractFirstXmlTag(authorTag.body, "LastName");
      const collective = extractFirstXmlTag(authorTag.body, "CollectiveName");
      const fullName =
        [foreName ? stripXmlAndClean(foreName) : "", lastName ? stripXmlAndClean(lastName) : ""]
          .filter(Boolean)
          .join(" ")
          .trim() || (collective ? stripXmlAndClean(collective) : "");
      if (fullName) {
        authors.push(fullName);
      }
    }

    // Journal
    const journalXml = extractFirstXmlTag(articleXml, "Journal") ?? "";
    const journalTitleRaw =
      extractFirstXmlTag(journalXml, "Title") ??
      extractFirstXmlTag(journalXml, "ISOAbbreviation");
    const journal = journalTitleRaw ? stripXmlAndClean(journalTitleRaw) || null : null;

    // Year
    let year: number | null = null;
    const pubDateXml = extractFirstXmlTag(journalXml, "PubDate") ?? "";
    const yearRaw = extractFirstXmlTag(pubDateXml, "Year");
    const medlineDateRaw = extractFirstXmlTag(pubDateXml, "MedlineDate");
    if (yearRaw) {
      const parsed = parseInt(stripXmlAndClean(yearRaw), 10);
      if (parsed >= 1800 && parsed <= 2100) year = parsed;
    } else if (medlineDateRaw) {
      const yearMatch = stripXmlAndClean(medlineDateRaw).match(/\b(18\d{2}|19\d{2}|20\d{2})\b/);
      if (yearMatch) {
        year = parseInt(yearMatch[1], 10);
      }
    }

    // DOI (if available)
    let doi: string | null = null;
    for (const idTag of extractAllXmlTags(articleXml, "ArticleId")) {
      if (/IdType=["']doi["']/i.test(idTag.attrs)) {
        const candidate = stripXmlAndClean(idTag.body).toLowerCase();
        if (DOI_REGEX.test(candidate)) {
          doi = candidate;
          break;
        }
      }
    }

    // Abstract (strictly only if present in NCBI XML)
    const abstractXml = extractFirstXmlTag(articleXml, "Abstract");
    let abstract: string | null = null;
    if (abstractXml) {
      const abstractParts: string[] = [];
      for (const part of extractAllXmlTags(abstractXml, "AbstractText")) {
        const text = stripXmlAndClean(part.body);
        if (!text) continue;
        const labelMatch = part.attrs.match(/Label=["']([^"']+)["']/i);
        const label = labelMatch ? labelMatch[1].trim() : "";
        abstractParts.push(label ? `${label}: ${text}` : text);
      }
      if (abstractParts.length > 0) {
        abstract = sanitizeAbstract(abstractParts.join("\n"));
      }
    }

    return {
      title,
      authors,
      year,
      journal,
      doi,
      pmid,
      url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
      abstract,
      sourceProvider: "ncbi",
      hasAbstract: Boolean(abstract),
    };
  }

  private async fetchBoundedText(
    url: string,
    opts: { accept: string; providerLabel: string; notFoundMessage: string },
  ): Promise<string> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await this.fetchFn(url, {
        method: "GET",
        headers: {
          Accept: opts.accept,
          "User-Agent": USER_AGENT,
        },
        redirect: "error",
        signal: controller.signal,
      });

      if (response.status === 404) {
        await response.body?.cancel?.().catch(() => undefined);
        throw new DomainError("not_found", opts.notFoundMessage);
      }

      if (response.status === 429) {
        await response.body?.cancel?.().catch(() => undefined);
        throw new DomainError(
          "too_many_requests",
          `تعداد درخواست‌ها به سرویس ${opts.providerLabel} بیش از حد مجاز است. لطفاً کمی بعد دوباره تلاش کنید.`,
        );
      }

      if (response.status === 503 || response.status >= 500) {
        await response.body?.cancel?.().catch(() => undefined);
        throw new DomainError(
          "service_unavailable",
          `سرویس ${opts.providerLabel} در حال حاضر در دسترس نیست. لطفاً کمی بعد دوباره تلاش کنید.`,
        );
      }

      if (!response.ok) {
        await response.body?.cancel?.().catch(() => undefined);
        throw new DomainError(
          "service_unavailable",
          `سرویس ${opts.providerLabel} در حال حاضر در دسترس نیست. لطفاً کمی بعد دوباره تلاش کنید.`,
        );
      }

      const contentLengthHeader = response.headers?.get?.("content-length");
      if (contentLengthHeader) {
        const declaredBytes = Number(contentLengthHeader);
        if (Number.isFinite(declaredBytes) && declaredBytes > MAX_LOOKUP_RESPONSE_BYTES) {
          await response.body?.cancel?.().catch(() => undefined);
          throw new DomainError(
            "unprocessable",
            `حجم پاسخ دریافتی از سرویس ${opts.providerLabel} بیش از حد مجاز است.`,
          );
        }
      }

      return await this.readStreamWithByteLimit(
        response,
        MAX_LOOKUP_RESPONSE_BYTES,
        opts.providerLabel,
      );
    } catch (err: unknown) {
      if (err instanceof DomainError) {
        throw err;
      }
      if (err instanceof Error && err.name === "AbortError") {
        throw new DomainError(
          "timeout",
          `زمان دریافت اطلاعات از سرویس ${opts.providerLabel} به پایان رسید. لطفاً دوباره تلاش کنید.`,
        );
      }
      throw new DomainError(
        "service_unavailable",
        `ارتباط با سرویس ${opts.providerLabel} برقرار نشد.`,
      );
    } finally {
      clearTimeout(timeoutId);
    }
  }

  private async readStreamWithByteLimit(
    response: Response,
    maxBytes: number,
    providerLabel: string,
  ): Promise<string> {
    if (!response.body) {
      const text = await response.text();
      if (Buffer.byteLength(text, "utf8") > maxBytes) {
        throw new DomainError(
          "unprocessable",
          `حجم پاسخ دریافتی از سرویس ${providerLabel} بیش از حد مجاز است.`,
        );
      }
      return text;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8");
    const chunks: string[] = [];
    let totalBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel().catch(() => undefined);
            throw new DomainError(
              "unprocessable",
              `حجم پاسخ دریافتی از سرویس ${providerLabel} بیش از حد مجاز است.`,
            );
          }
          chunks.push(decoder.decode(value, { stream: true }));
        }
      }
      chunks.push(decoder.decode());
      return chunks.join("");
    } finally {
      reader.releaseLock();
    }
  }
}
