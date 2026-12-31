import { describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { ALL_MIGRATIONS } from "../tracker/registry.js";
import { up, down } from "../migrations/0127_drop_legacy_documents_org_hash_index.js";

function extractSqlText(query: ReturnType<typeof sql>): string {
  return query.queryChunks
    .map((chunk) => {
      if (typeof chunk === "string") return chunk;
      if (chunk && typeof chunk === "object" && "value" in chunk) {
        const value = (chunk as { value: unknown }).value;
        return Array.isArray(value) ? value.join("") : String(value);
      }
      return "";
    })
    .join("");
}

describe("Migration 0127: drop legacy documents org hash index", () => {
  it("is registered in ALL_MIGRATIONS after both 0005 and 0101", () => {
    const idx0005 = ALL_MIGRATIONS.findIndex((m) => m.id === "0005_ai_learning_engine");
    const idx0101 = ALL_MIGRATIONS.findIndex((m) => m.id === "0101_scope_documents_by_course");
    const idx0127 = ALL_MIGRATIONS.findIndex(
      // eslint-disable-next-line no-secrets/no-secrets
      (m) => m.id === "0127_drop_legacy_documents_org_hash_index",
    );

    expect(idx0005).toBeGreaterThanOrEqual(0);
    expect(idx0101).toBeGreaterThan(idx0005);
    expect(idx0127).toBeGreaterThan(idx0101);
  });

  it("drops idx_documents_org_hash and preserves both course-scoped partial unique indexes", async () => {
    const statements: string[] = [];
    await up({
      async execute(query) {
        statements.push(extractSqlText(query));
      },
    });

    const combined = statements.join("\n");
    expect(combined).toContain("DROP INDEX IF EXISTS idx_documents_org_hash;");
    expect(combined).toContain("CREATE UNIQUE INDEX IF NOT EXISTS idx_documents_org_course_hash");
    expect(combined).toContain("WHERE course_id IS NOT NULL AND deleted_at IS NULL");
    expect(combined).toContain("CREATE UNIQUE INDEX IF NOT EXISTS idx_documents_org_unattached_hash");
    expect(combined).toContain("WHERE course_id IS NULL AND deleted_at IS NULL");
    expect(combined).toContain("course_dup_count");
    expect(combined).toContain("unattached_dup_count");
  });

  it("is forward-only and does not recreate idx_documents_org_hash in down()", async () => {
    const statements: string[] = [];
    await down({
      async execute(query) {
        statements.push(extractSqlText(query));
      },
    });

    expect(statements).toHaveLength(0);
  });
});
