/* eslint-disable no-secrets/no-secrets */
import { sql } from "drizzle-orm";

/**
 * Migration 0124: AVANA Protected Pack 90-Day Self-Service Transfer Cooldown.
 *
 * Adds nullable `last_self_transfer_at TIMESTAMPTZ NULL` to `protected_pack_licenses`
 * so permanent license self-service transfers are governed by a 90-day server-side
 * cooldown rather than a lifetime count cap. Preserves all existing rows and
 * historical `transfer_count` values untouched.
 *
 * Fully idempotent and additive.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Drizzle Kit migration runner passes `any` db instance
export async function up(db: any) {
  await db.execute(sql`
    ALTER TABLE protected_pack_licenses
      ADD COLUMN IF NOT EXISTS last_self_transfer_at TIMESTAMPTZ NULL;
  `);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Drizzle Kit migration runner passes `any` db instance
export async function down(db: any) {
  await db.execute(sql`
    ALTER TABLE protected_pack_licenses
      DROP COLUMN IF EXISTS last_self_transfer_at;
  `);
}
