/* eslint-disable no-secrets/no-secrets */
import { sql } from "drizzle-orm";

/**
 * Migration 0121: AVANA Protected Pack Independent Recipient Licensing Foundation.
 *
 * - Adds nullable `source_license_id` (self-referencing FK with ON DELETE RESTRICT)
 *   to `protected_pack_licenses` so an independent recipient license (`L_B`) records
 *   which shared source pack license (`L_A`) it was derived from, while storing its own
 *   independently encrypted `S_server`, device binding, and audit log with zero runtime
 *   dependency on `L_A`.
 * - Adds partial unique index `idx_protected_pack_licenses_one_recipient_per_source`
 *   guaranteeing idempotency and race safety for concurrent recipient claims WITHOUT
 *   affecting legacy exports where `source_license_id IS NULL`.
 * - Extends `protected_pack_activation_events.event_type` CHECK constraint to include
 *   `'recipient_issued'`.
 *
 * Fully idempotent. Does not alter or invalidate any existing licenses.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Drizzle Kit migration runner passes `any` db instance
export async function up(db: any) {
  await db.execute(sql`
    -- 1. Add nullable source_license_id for independent recipient licenses
    ALTER TABLE protected_pack_licenses
      ADD COLUMN IF NOT EXISTS source_license_id UUID NULL;

    ALTER TABLE protected_pack_licenses
      DROP CONSTRAINT IF EXISTS protected_pack_licenses_source_license_id_fkey,
      ADD CONSTRAINT protected_pack_licenses_source_license_id_fkey
        FOREIGN KEY (source_license_id) REFERENCES protected_pack_licenses(id)
        ON DELETE RESTRICT;

    -- 2. Partial unique index enforcing at most one non-revoked recipient license
    --    per (owner_user_id, source_license_id). Never affects legacy rows (source_license_id IS NULL).
    CREATE UNIQUE INDEX IF NOT EXISTS idx_protected_pack_licenses_one_recipient_per_source
      ON protected_pack_licenses (owner_user_id, source_license_id)
      WHERE owner_user_id IS NOT NULL AND source_license_id IS NOT NULL AND status != 'revoked';

    CREATE INDEX IF NOT EXISTS idx_protected_pack_licenses_source_license
      ON protected_pack_licenses (source_license_id)
      WHERE source_license_id IS NOT NULL;

    -- 3. Allow 'recipient_issued' in append-only activation events
    ALTER TABLE protected_pack_activation_events
      DROP CONSTRAINT IF EXISTS protected_pack_activation_events_event_type_check,
      ADD CONSTRAINT protected_pack_activation_events_event_type_check CHECK (
        event_type IN (
          'issued',
          'recipient_issued',
          'challenge_created',
          'activated',
          'activation_rejected',
          'deactivated',
          'transferred',
          'revoked',
          'locked',
          'unlocked'
        )
      );
  `);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Drizzle Kit migration runner passes `any` db instance
export async function down(db: any) {
  await db.execute(sql`
    DO $$
    BEGIN
      IF EXISTS (SELECT 1 FROM protected_pack_licenses WHERE source_license_id IS NOT NULL) THEN
        RAISE EXCEPTION 'Cannot rollback migration 0121: recipient licenses exist';
      END IF;
    END $$;

    ALTER TABLE protected_pack_activation_events
      DROP CONSTRAINT IF EXISTS protected_pack_activation_events_event_type_check,
      ADD CONSTRAINT protected_pack_activation_events_event_type_check CHECK (
        event_type IN (
          'issued',
          'challenge_created',
          'activated',
          'activation_rejected',
          'deactivated',
          'transferred',
          'revoked',
          'locked',
          'unlocked'
        )
      );

    DROP INDEX IF EXISTS idx_protected_pack_licenses_source_license;
    DROP INDEX IF EXISTS idx_protected_pack_licenses_one_recipient_per_source;

    ALTER TABLE protected_pack_licenses
      DROP CONSTRAINT IF EXISTS protected_pack_licenses_source_license_id_fkey,
      DROP COLUMN IF EXISTS source_license_id;
  `);
}
