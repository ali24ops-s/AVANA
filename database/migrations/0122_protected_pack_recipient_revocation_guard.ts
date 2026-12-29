/* eslint-disable no-secrets/no-secrets */
import { sql } from "drizzle-orm";

/**
 * Migration 0122: AVANA Protected Pack Recipient Revocation Guard.
 *
 * Hardens `idx_protected_pack_licenses_one_recipient_per_source` by removing the
 * `status != 'revoked'` predicate so that revoking a recipient's independent license
 * (`L_B`) permanently prevents automatic re-claim of a fresh active license from the
 * same `source_license_id` (`L_A`).
 *
 * Preserves all existing rows and revocation history. Does not affect legacy licenses
 * where `source_license_id IS NULL`.
 *
 * Fully idempotent.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Drizzle Kit migration runner passes `any` db instance
export async function up(db: any) {
  await db.execute(sql`
    DROP INDEX IF EXISTS idx_protected_pack_licenses_one_recipient_per_source;

    CREATE UNIQUE INDEX IF NOT EXISTS idx_protected_pack_licenses_one_recipient_per_source
      ON protected_pack_licenses (owner_user_id, source_license_id)
      WHERE owner_user_id IS NOT NULL AND source_license_id IS NOT NULL;
  `);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Drizzle Kit migration runner passes `any` db instance
export async function down(db: any) {
  await db.execute(sql`
    DROP INDEX IF EXISTS idx_protected_pack_licenses_one_recipient_per_source;

    CREATE UNIQUE INDEX IF NOT EXISTS idx_protected_pack_licenses_one_recipient_per_source
      ON protected_pack_licenses (owner_user_id, source_license_id)
      WHERE owner_user_id IS NOT NULL AND source_license_id IS NOT NULL AND status != 'revoked';
  `);
}
