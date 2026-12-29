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
import { up as up0121, down as down0121 } from "../migrations/0121_protected_pack_recipient_licensing.js";
import { up as up0122, down as down0122 } from "../migrations/0122_protected_pack_recipient_revocation_guard.js";
import { up as up0123, down as down0123 } from "../migrations/0123_protected_pack_policies_and_monetization.js";
import { up as up0124, down as down0124 } from "../migrations/0124_protected_pack_transfer_cooldown.js";
import { up as up0125, down as down0125 } from "../migrations/0125_protected_pack_price_snapshot.js";
import { up as up0126, down as down0126 } from "../migrations/0126_protected_pack_refund_tracking.js";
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
    expect(licenseCols).toHaveProperty("sourceLicenseId");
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

    const reg0121 = ALL_MIGRATIONS.find(
      (m) => m.id === "0121_protected_pack_recipient_licensing",
    );
    expect(reg0121).toBeDefined();
    expect(reg0121?.sequence).toBe(121);

    const man0121 = manifest.migrations.find(
      (m) => m.id === "0121_protected_pack_recipient_licensing",
    );
    expect(man0121).toBeDefined();
    expect(man0121?.sequence).toBe(121);
  });

  test("0121 up/down SQL adds source_license_id and partial unique index idempotently", async () => {
    const executedSql: string[] = [];
    const mockDb = {
      execute: async (query: { queryChunks?: unknown[] }) => {
        executedSql.push(JSON.stringify(query));
        return { rows: [] };
      },
    };
    await up0121(mockDb);
    expect(executedSql[0]).toContain("source_license_id");
    expect(executedSql[0]).toContain(
      "idx_protected_pack_licenses_one_recipient_per_source",
    );
    expect(executedSql[0]).toContain("recipient_issued");

    await down0121(mockDb);
    expect(executedSql[1]).toContain(
      "Cannot rollback migration 0121: recipient licenses exist",
    );
  });

  test("0122 registers in registry/manifest and removes revoked exclusion from unique index", async () => {
    const reg0122 = ALL_MIGRATIONS.find(
      (m) => m.id === "0122_protected_pack_recipient_revocation_guard",
    );
    expect(reg0122).toBeDefined();
    expect(reg0122?.sequence).toBe(122);

    const man0122 = manifest.migrations.find(
      (m) => m.id === "0122_protected_pack_recipient_revocation_guard",
    );
    expect(man0122).toBeDefined();
    expect(man0122?.sequence).toBe(122);

    const executedSql: string[] = [];
    const mockDb = {
      execute: async (query: { queryChunks?: unknown[] }) => {
        executedSql.push(JSON.stringify(query));
        return { rows: [] };
      },
    };
    await up0122(mockDb);
    expect(executedSql[0]).toContain(
      "idx_protected_pack_licenses_one_recipient_per_source",
    );
    expect(executedSql[0]).not.toContain("status != 'revoked'");

    await down0122(mockDb);
    expect(executedSql[1]).toContain("status != 'revoked'");
  });

  test("0123 registers in registry/manifest and adds protected_pack_policies + monetization columns", async () => {
    const reg0123 = ALL_MIGRATIONS.find(
      (m) => m.id === "0123_protected_pack_policies_and_monetization",
    );
    expect(reg0123).toBeDefined();
    expect(reg0123?.sequence).toBe(123);

    const man0123 = manifest.migrations.find(
      (m) => m.id === "0123_protected_pack_policies_and_monetization",
    );
    expect(man0123).toBeDefined();
    expect(man0123?.sequence).toBe(123);

    const policyCols = getTableColumns(schema.protectedPackPolicies);
    expect(policyCols).toHaveProperty("packId");
    expect(policyCols).toHaveProperty("allowSubscription");
    expect(policyCols).toHaveProperty("allowPermanentPurchase");
    expect(policyCols).toHaveProperty("permanentPrice");
    expect(policyCols).toHaveProperty("salesStatus");

    const licenseCols = getTableColumns(schema.protectedPackLicenses);
    expect(licenseCols).toHaveProperty("accessType");
    expect(licenseCols).toHaveProperty("expiresAt");
    expect(licenseCols).toHaveProperty("orderId");
    expect(licenseCols).toHaveProperty("walletTransactionId");
    expect(licenseCols).toHaveProperty("paidAmount");

    const executedSql: string[] = [];
    const mockDb = {
      execute: async (query: { queryChunks?: unknown[] }) => {
        executedSql.push(JSON.stringify(query));
        return { rows: [] };
      },
    };
    await up0123(mockDb);
    expect(executedSql[0]).toContain("protected_pack_policies");
    expect(executedSql[0]).toContain("chk_protected_pack_access_expiry_invariant");
    expect(executedSql[0]).toContain("upgraded_to_permanent");

    await down0123(mockDb);
    expect(executedSql[1]).toContain(
      "Cannot rollback migration 0123: subscription licenses exist",
    );
  });

  test("0124 registers in registry/manifest and adds last_self_transfer_at idempotently", async () => {
    const reg0124 = ALL_MIGRATIONS.find(
      (m) => m.id === "0124_protected_pack_transfer_cooldown",
    );
    expect(reg0124).toBeDefined();
    expect(reg0124?.sequence).toBe(124);

    const man0124 = manifest.migrations.find(
      (m) => m.id === "0124_protected_pack_transfer_cooldown",
    );
    expect(man0124).toBeDefined();
    expect(man0124?.sequence).toBe(124);

    const licenseCols = getTableColumns(schema.protectedPackLicenses);
    expect(licenseCols).toHaveProperty("lastSelfTransferAt");

    const executedSql: string[] = [];
    const mockDb = {
      execute: async (query: { queryChunks?: unknown[] }) => {
        executedSql.push(JSON.stringify(query));
        return { rows: [] };
      },
    };
    await up0124(mockDb);
    expect(executedSql[0]).toContain("ADD COLUMN IF NOT EXISTS last_self_transfer_at");

    await down0124(mockDb);
    expect(executedSql[1]).toContain("DROP COLUMN IF EXISTS last_self_transfer_at");
  });

  test("0125 registers in registry/manifest and adds immutable price snapshot columns + active defaults", async () => {
    const reg0125 = ALL_MIGRATIONS.find(
      (m) => m.id === "0125_protected_pack_price_snapshot",
    );
    expect(reg0125).toBeDefined();
    expect(reg0125?.sequence).toBe(125);

    const man0125 = manifest.migrations.find(
      (m) => m.id === "0125_protected_pack_price_snapshot",
    );
    expect(man0125).toBeDefined();
    expect(man0125?.sequence).toBe(125);

    const policyCols = getTableColumns(schema.protectedPackPolicies);
    expect(policyCols).toHaveProperty("basePriceSnapshot");
    expect(policyCols).toHaveProperty("includedSections");
    expect(policyCols).toHaveProperty("pricingSnapshotJson");
    expect(policyCols).toHaveProperty("pricedAt");

    const executedSql: string[] = [];
    const mockDb = {
      execute: async (query: { queryChunks?: unknown[] }) => {
        executedSql.push(JSON.stringify(query));
        return { rows: [] };
      },
    };
    await up0125(mockDb);
    expect(executedSql[0]).toContain("base_price_snapshot");
    expect(executedSql[0]).toContain("pricing_snapshot_json");
    expect(executedSql[0]).toContain("included_sections");
    expect(executedSql[0]).toContain("SET DEFAULT 'active'");

    await down0125(mockDb);
    expect(executedSql[1]).toContain("DROP COLUMN IF EXISTS base_price_snapshot");
  });

  test("0126 registers in registry/manifest and adds refund tracking columns + unique index + refunded event", async () => {
    const reg0126 = ALL_MIGRATIONS.find(
      (m) => m.id === "0126_protected_pack_refund_tracking",
    );
    expect(reg0126).toBeDefined();
    expect(reg0126?.sequence).toBe(126);

    const man0126 = manifest.migrations.find(
      (m) => m.id === "0126_protected_pack_refund_tracking",
    );
    expect(man0126).toBeDefined();
    expect(man0126?.sequence).toBe(126);

    const licenseCols = getTableColumns(schema.protectedPackLicenses);
    expect(licenseCols).toHaveProperty("refundedAt");
    expect(licenseCols).toHaveProperty("refundTransactionId");
    expect(licenseCols).toHaveProperty("refundedBy");
    expect(licenseCols).toHaveProperty("refundReason");

    const executedSql: string[] = [];
    const mockDb = {
      execute: async (query: { queryChunks?: unknown[] }) => {
        executedSql.push(JSON.stringify(query));
        return { rows: [] };
      },
    };
    await up0126(mockDb);
    expect(executedSql[0]).toContain("refund_transaction_id");
    expect(executedSql[0]).toContain("idx_protected_pack_licenses_refund_tx");
    expect(executedSql[0]).toContain("refunded");

    await down0126(mockDb);
    expect(executedSql[1]).toContain("DROP COLUMN IF EXISTS refund_transaction_id");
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
