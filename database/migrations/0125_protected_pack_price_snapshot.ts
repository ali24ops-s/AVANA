/* eslint-disable no-secrets/no-secrets */
import { sql } from "drizzle-orm";

/**
 * Migration 0125: AVANA Protected Pack Price Snapshot & Default Active Sales Policy.
 *
 * 1. Adds immutable pricing snapshot columns to `protected_pack_policies`:
 *    - `base_price_snapshot` (INTEGER NULL, >= 0) — exact 1x base price in Toman
 *    - `included_sections` (JSONB NULL) — exact sections packed into this Pack
 *    - `pricing_snapshot_json` (JSONB NULL) — full calculation breakdown & baseline used at export time
 *    - `priced_at` (TIMESTAMPTZ NULL) — timestamp when price was frozen
 * 2. Updates column defaults for newly inserted rows to match final product policy:
 *    - `sales_status` defaults to `'active'`
 *    - `allow_subscription` defaults to `true`
 *    - `allow_permanent_purchase` defaults to `true`
 *
 * Fully idempotent and additive. Existing policy rows are preserved untouched.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Drizzle Kit migration runner passes `any` db instance
export async function up(db: any) {
  await db.execute(sql`
    ALTER TABLE protected_pack_policies
      ADD COLUMN IF NOT EXISTS base_price_snapshot INTEGER NULL,
      ADD COLUMN IF NOT EXISTS included_sections JSONB NULL,
      ADD COLUMN IF NOT EXISTS pricing_snapshot_json JSONB NULL,
      ADD COLUMN IF NOT EXISTS priced_at TIMESTAMPTZ NULL;

    ALTER TABLE protected_pack_policies
      DROP CONSTRAINT IF EXISTS chk_protected_pack_base_price_snapshot_non_negative,
      ADD CONSTRAINT chk_protected_pack_base_price_snapshot_non_negative
        CHECK (base_price_snapshot IS NULL OR base_price_snapshot >= 0);

    ALTER TABLE protected_pack_policies
      ALTER COLUMN allow_subscription SET DEFAULT true,
      ALTER COLUMN allow_permanent_purchase SET DEFAULT true,
      ALTER COLUMN sales_status SET DEFAULT 'active';
  `);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Drizzle Kit migration runner passes `any` db instance
export async function down(db: any) {
  await db.execute(sql`
    ALTER TABLE protected_pack_policies
      ALTER COLUMN allow_subscription SET DEFAULT false,
      ALTER COLUMN allow_permanent_purchase SET DEFAULT false,
      ALTER COLUMN sales_status SET DEFAULT 'disabled';

    ALTER TABLE protected_pack_policies
      DROP CONSTRAINT IF EXISTS chk_protected_pack_base_price_snapshot_non_negative,
      DROP COLUMN IF EXISTS priced_at,
      DROP COLUMN IF EXISTS pricing_snapshot_json,
      DROP COLUMN IF EXISTS included_sections,
      DROP COLUMN IF EXISTS base_price_snapshot;
  `);
}
