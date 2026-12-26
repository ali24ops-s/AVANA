/* eslint-disable no-secrets/no-secrets */
import { sql } from "drizzle-orm";

/**
 * Migration 0118: Protected Pack Independent License Generation Counter.
 *
 * Adds `license_generation` (INTEGER NOT NULL DEFAULT 1) to `protected_pack_licenses`
 * so challenge invalidation on deactivate/transfer/revoke is decoupled from commercial
 * `transfer_count`.
 *
 * Fully idempotent.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Drizzle Kit migration runner passes `any` db instance
export async function up(db: any) {
  await db.execute(sql`
    ALTER TABLE protected_pack_licenses
      ADD COLUMN IF NOT EXISTS license_generation INTEGER NOT NULL DEFAULT 1
      CHECK (license_generation >= 1);
  `);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Drizzle Kit migration runner passes `any` db instance
export async function down(db: any) {
  await db.execute(sql`
    ALTER TABLE protected_pack_licenses
      DROP COLUMN IF EXISTS license_generation;
  `);
}
