/* eslint-disable no-secrets/no-secrets */
import { describe, expect, test } from "vitest";
import { getTableColumns } from "drizzle-orm";
import { getTableConfig, PgDialect } from "drizzle-orm/pg-core";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "../schema/index.js";
import { up as up0117, down as down0117 } from "../migrations/0117_protected_pack_licensing.js";
import { up as up0118, down as down0118 } from "../migrations/0118_protected_pack_license_generation.js";
import { up as up0119, down as down0119 } from "../migrations/0119_protected_pack_ownership.js";
import { ALL_MIGRATIONS } from "../tracker/registry.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const manifest = JSON.parse(
  fs.readFileSync(path.join(__dirname, "../migrations-manifest.json"), "utf-8"),
) as { migrations: Array<{ id: string; sequence: number }> };

describe("AVANA Protected Pack — Migration 0117 & Schema", () => {
  test("exports all 3 protected pack tables with required columns", () => {
    const licenseCols = getTableColumns(schema.protectedPackLicenses);
    expect(licenseCols).toHaveProperty("id");
    expect(licenseCols).toHaveProperty("organizationId");
    expect(licenseCols).toHaveProperty("documentId");
    expect(licenseCols).toHaveProperty("courseId");
    expect(licenseCols).toHaveProperty("ownerUserId");
    expect(licenseCols).toHaveProperty("packId");
    expect(licenseCols).toHaveProperty("status");
    expect(licenseCols).toHaveProperty("encryptedServerShare");
    expect(licenseCols).toHaveProperty("shareIv");
    expect(licenseCols).toHaveProperty("shareAuthTag");
    expect(licenseCols).toHaveProperty("licenseGeneration");
    expect(licenseCols).toHaveProperty("transferCount");
    expect(licenseCols).toHaveProperty("failedActivationAttempts");
    expect(licenseCols).toHaveProperty("lockedUntil");
    expect(licenseCols).toHaveProperty("createdAt");
    expect(licenseCols).toHaveProperty("revokedAt");
    expect(licenseCols).toHaveProperty("revokedBy");
    expect(licenseCols).toHaveProperty("revocationReason");

    const deviceCols = getTableColumns(schema.protectedPackDevices);
    expect(deviceCols).toHaveProperty("id");
    expect(deviceCols).toHaveProperty("licenseId");
    expect(deviceCols).toHaveProperty("publicKeySign");
    expect(deviceCols).toHaveProperty("publicKeyWrap");
    expect(deviceCols).toHaveProperty("deviceLabel");
    expect(deviceCols).toHaveProperty("status");
    expect(deviceCols).toHaveProperty("activatedAt");
    expect(deviceCols).toHaveProperty("lastVerifiedAt");
    expect(deviceCols).toHaveProperty("revokedAt");
    expect(deviceCols).toHaveProperty("revokedBy");

    const eventCols = getTableColumns(schema.protectedPackActivationEvents);
    expect(eventCols).toHaveProperty("id");
    expect(eventCols).toHaveProperty("licenseId");
    expect(eventCols).toHaveProperty("deviceId");
    expect(eventCols).toHaveProperty("actorUserId");
    expect(eventCols).toHaveProperty("eventType");
    expect(eventCols).toHaveProperty("ipAddress");
    expect(eventCols).toHaveProperty("userAgent");
    expect(eventCols).toHaveProperty("metadata");
    expect(eventCols).toHaveProperty("createdAt");
  });

  test("registers 0117_protected_pack_licensing in registry and manifest", () => {
    const regEntry = ALL_MIGRATIONS.find(
      (m) => m.id === "0117_protected_pack_licensing",
    );
    expect(regEntry).toBeDefined();
    expect(regEntry?.sequence).toBe(117);

    const manifestEntry = manifest.migrations.find(
      (m) => m.id === "0117_protected_pack_licensing",
    );
    expect(manifestEntry).toBeDefined();
    expect(manifestEntry?.sequence).toBe(117);

    const reg0118 = ALL_MIGRATIONS.find(
      (m) => m.id === "0118_protected_pack_license_generation",
    );
    expect(reg0118).toBeDefined();
    expect(reg0118?.sequence).toBe(118);

    const man0118 = manifest.migrations.find(
      (m) => m.id === "0118_protected_pack_license_generation",
    );
    expect(man0118).toBeDefined();
    expect(man0118?.sequence).toBe(118);
  });

  test("0118 up/down SQL is idempotent and adds license_generation", async () => {
    const executedSql: string[] = [];
    const mockDb = {
      execute: async (query: { queryChunks?: unknown[] }) => {
        executedSql.push(JSON.stringify(query));
        return { rows: [] };
      },
    };

    await up0118(mockDb);
    await up0118(mockDb);
    expect(executedSql).toHaveLength(2);
    expect(executedSql[0]).toContain("ADD COLUMN IF NOT EXISTS license_generation");

    await down0118(mockDb);
    expect(executedSql[2]).toContain("DROP COLUMN IF EXISTS license_generation");
  });

  test("0117 up/down SQL is idempotent, enforces one active device, and append-only trigger", async () => {
    const executedSql: string[] = [];
    const mockDb = {
      execute: async (query: { queryChunks?: unknown[] }) => {
        const text = JSON.stringify(query);
        executedSql.push(text);
        return { rows: [] };
      },
    };

    await up0117(mockDb);
    await up0117(mockDb);
    expect(executedSql).toHaveLength(2);

    const sqlText = executedSql[0]!;
    expect(sqlText).toContain("CREATE TABLE IF NOT EXISTS protected_pack_licenses");
    expect(sqlText).toContain("CREATE TABLE IF NOT EXISTS protected_pack_devices");
    expect(sqlText).toContain(
      "CREATE TABLE IF NOT EXISTS protected_pack_activation_events",
    );
    expect(sqlText).toContain("idx_protected_pack_devices_one_active");
    expect(sqlText).toContain("WHERE status = 'active'");
    expect(sqlText).toContain("BEFORE UPDATE OR DELETE ON protected_pack_activation_events");
    expect(sqlText).toContain("RAISE EXCEPTION");

    await down0117(mockDb);
    expect(executedSql).toHaveLength(3);
    expect(executedSql[2]).toContain("DROP TRIGGER IF EXISTS");
  });

  test("0119 registers in registry, exports new ownership/verifier columns, and is idempotent with RESTRICT FKs and safe rollback", async () => {
    const licenseCols = getTableColumns(schema.protectedPackLicenses);
    expect(licenseCols).toHaveProperty("claimMode");
    expect(licenseCols).toHaveProperty("claimedAt");
    expect(licenseCols).toHaveProperty("packSchemaVersion");
    expect(licenseCols).toHaveProperty("encryptedClaimVerifier");
    expect(licenseCols).toHaveProperty("verifierIv");
    expect(licenseCols).toHaveProperty("verifierAuthTag");

    const reg0119 = ALL_MIGRATIONS.find(
      (m) => m.id === "0119_protected_pack_ownership",
    );
    expect(reg0119).toBeDefined();
    expect(reg0119?.sequence).toBe(119);

    const man0119 = manifest.migrations.find(
      (m) => m.id === "0119_protected_pack_ownership",
    );
    expect(man0119).toBeDefined();
    expect(man0119?.sequence).toBe(119);

    const executedSql: string[] = [];
    const mockDb = {
      execute: async (query: { queryChunks?: unknown[] }) => {
        executedSql.push(JSON.stringify(query));
        return { rows: [] };
      },
    };

    await up0119(mockDb);
    await up0119(mockDb);
    expect(executedSql).toHaveLength(2);
    expect(executedSql[0]).toContain("ADD COLUMN IF NOT EXISTS claim_mode");
    expect(executedSql[0]).toContain("DEFAULT 'assigned'");
    expect(executedSql[0]).toContain("ON DELETE RESTRICT");
    expect(executedSql[0]).toContain("chk_protected_pack_ownership_invariant");
    expect(executedSql[0]).toContain("idx_protected_pack_licenses_unclaimed");

    await down0119(mockDb);
    expect(executedSql[2]).toContain("unclaimed first_claim licenses exist");
    expect(executedSql[2]).toContain("RAISE EXCEPTION");
  });

  test("defines idx_protected_pack_licenses_unclaimed with exact column and predicate while preserving existing indexes", () => {
    const config = getTableConfig(schema.protectedPackLicenses);
    const indexNames = config.indexes.map((idx) => idx.config.name);

    expect(indexNames).toContain("idx_protected_pack_licenses_org_doc");
    expect(indexNames).toContain("idx_protected_pack_licenses_owner");
    expect(indexNames).toContain("idx_protected_pack_licenses_pack_id");
    expect(indexNames).toContain("idx_protected_pack_licenses_status");
    expect(indexNames).toContain("idx_protected_pack_licenses_unclaimed");

    const unclaimed = config.indexes.find(
      (idx) => idx.config.name === "idx_protected_pack_licenses_unclaimed",
    );
    expect(unclaimed).toBeDefined();
    expect(unclaimed?.config.unique).toBe(false);
    expect(
      unclaimed?.config.columns.map((col) => ("name" in col ? col.name : "")),
    ).toEqual(["id"]);

    const dialect = new PgDialect();
    const whereSql = unclaimed?.config.where
      ? dialect.sqlToQuery(unclaimed.config.where).sql
      : "";
    expect(whereSql).toBe(
      `"protected_pack_licenses"."claim_mode" = 'first_claim' AND "protected_pack_licenses"."owner_user_id" IS NULL`,
    );
  });
});
