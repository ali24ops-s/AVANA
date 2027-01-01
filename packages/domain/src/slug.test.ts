import { describe, it, expect } from "vitest";
import {
  normalizeDigitsToAscii,
  normalizeSlug,
  validateSlug,
  isValidSlug,
  appendSlugSuffix,
  buildSlugCandidates,
  ensureNonEmptySlug,
  extractPgUniqueConstraint,
  isPgUniqueViolationFor,
} from "./slug.js";

describe("shared slug domain primitives", () => {
  it("converts Persian and Arabic-Indic digits to ASCII", () => {
    expect(normalizeDigitsToAscii("۰۱۲۳۴۵۶۷۸۹")).toBe("0123456789");
    expect(normalizeDigitsToAscii("٠١٢٣٤٥٦٧٨٩")).toBe("0123456789");
    expect(normalizeDigitsToAscii("درس ۲ و ٣")).toBe("درس 2 و 3");
  });

  it("normalizes ASCII slugs cleanly", () => {
    expect(normalizeSlug("  Physiology  ")).toBe("physiology");
    expect(normalizeSlug("Bio_Chemistry---101")).toBe("bio-chemistry-101");
    expect(normalizeSlug("Clinical\u200BPharmacy\u200CPractice\uFEFF2")).toBe(
      "clinical-pharmacy-practice-2",
    );
    expect(normalizeSlug("فارماکولوژی ۲")).toBe("2");
    expect(normalizeSlug("!!!@@@###")).toBe("");
    expect(normalizeSlug("a-very-long-course-slug-name", { maxLength: 12 })).toBe(
      "a-very-long",
    );
  });

  it("normalizes Unicode (Persian) slugs cleanly", () => {
    expect(normalizeSlug("بافت\u200Cشناسی پیشرفته ۱۰۱", { mode: "unicode" })).toBe(
      "بافت-شناسی-پیشرفته-101",
    );
    expect(normalizeSlug("  شیمی_دارویی   ۲  ", { mode: "unicode" })).toBe(
      "شیمی-دارویی-2",
    );
    expect(normalizeSlug("Physiology & فیزیولوژی", { mode: "unicode" })).toBe(
      "physiology-فیزیولوژی",
    );
  });

  it("validates slugs and reports structured failure reasons", () => {
    expect(validateSlug("physiology-2")).toEqual({
      valid: true,
      slug: "physiology-2",
    });
    expect(validateSlug("")).toEqual({ valid: false, reason: "empty" });
    expect(validateSlug("a", { minLength: 2 })).toEqual({
      valid: false,
      reason: "too_short",
    });
    expect(validateSlug("abcdef", { maxLength: 5 })).toEqual({
      valid: false,
      reason: "too_long",
    });
    expect(validateSlug("has_underscore")).toEqual({
      valid: false,
      reason: "invalid_format",
    });
    expect(
      validateSlug("admin", { reservedWords: new Set(["admin"]) }),
    ).toEqual({ valid: false, reason: "reserved" });
    expect(isValidSlug("فیزیولوژی-2", { mode: "unicode" })).toBe(true);
    expect(isValidSlug("فیزیولوژی-2", { mode: "ascii" })).toBe(false);
  });

  it("appends suffixes safely within maxLength", () => {
    expect(appendSlugSuffix("physiology", 2, 100)).toBe("physiology-2");
    expect(appendSlugSuffix("physiology-", "ab12", 100)).toBe("physiology-ab12");
    expect(appendSlugSuffix("abcdefghij", 2, 10)).toBe("abcdefgh-2");
    expect(appendSlugSuffix("abcdefghij", "abcd", 10)).toBe("abcde-abcd");
  });

  it("builds bounded, deduplicated slug candidates", () => {
    const candidates = buildSlugCandidates("physiology", {
      maxNumericAttempts: 4,
      fallbackSuffix: "deadbeef",
      maxLength: 100,
    });
    expect(candidates).toEqual([
      "physiology",
      "physiology-2",
      "physiology-3",
      "physiology-4",
      "physiology-deadbeef",
    ]);
  });

  it("guarantees a non-empty fallback slug", () => {
    expect(
      ensureNonEmptySlug("", "course", "a1b2c3d4-e5f6-7890-abcd-ef1234567890"),
    ).toBe("course-a1b2c3d4");
    expect(
      ensureNonEmptySlug(
        "physiology",
        "course",
        "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
      ),
    ).toBe("physiology");
  });

  it("extracts PostgreSQL 23505 unique constraint info from direct and wrapped errors", () => {
    expect(
      extractPgUniqueConstraint({
        code: "23505",
        constraint: "idx_courses_slug",
      }),
    ).toEqual({ code: "23505", constraint: "idx_courses_slug" });

    expect(
      extractPgUniqueConstraint({
        message: "Failed query",
        cause: { code: "23505", constraint: "idx_course_slug_redirects_slug" },
      }),
    ).toEqual({ code: "23505", constraint: "idx_course_slug_redirects_slug" });

    expect(
      extractPgUniqueConstraint({ code: "23503", constraint: "fk_org" }),
    ).toBeNull();
    expect(extractPgUniqueConstraint(new Error("boom"))).toBeNull();
    expect(extractPgUniqueConstraint(null)).toBeNull();

    expect(
      isPgUniqueViolationFor(
        { cause: { code: "23505", constraint: "idx_courses_slug" } },
        ["idx_courses_slug", "idx_course_slug_redirects_slug"],
      ),
    ).toBe(true);
    expect(
      isPgUniqueViolationFor(
        { cause: { code: "23505", constraint: "courses_pkey" } },
        ["idx_courses_slug", "idx_course_slug_redirects_slug"],
      ),
    ).toBe(false);
  });
});
