/* eslint-disable no-secrets/no-secrets */
import { sql } from "drizzle-orm";

/**
 * Migration 0126: AVANA Protected Pack Atomic Permanent License Refund Tracking.
 *
 * 1. Adds nullable refund tracking columns to `protected_pack_licenses`:
 *    - `refunded_at` (TIMESTAMPTZ NULL)
 *    - `refund_transaction_id` (UUID NULL)
 *    - `refunded_by` (UUID NULL REFERENCES users(id) ON DELETE SET NULL)
 *    - `refund_reason` (TEXT NULL)
 * 2. Adds unique partial index `idx_protected_pack_licenses_refund_tx` so each
 *    refund transaction ID can be linked to at most one license.
 * 3. Extends `protected_pack_activation_events.event_type` CHECK constraint to include `'refunded'`.
 *
 * Fully idempotent and additive. Existing rows are preserved untouched.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Drizzle Kit migration runner passes `any` db instance
export async function up(db: any) {
  await db.execute(sql`
    ALTER TABLE protected_pack_licenses
      ADD COLUMN IF NOT EXISTS refunded_at TIMESTAMPTZ NULL,
      ADD COLUMN IF NOT EXISTS refund_transaction_id UUID NULL,
      ADD COLUMN IF NOT EXISTS refunded_by UUID NULL REFERENCES users(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS refund_reason TEXT NULL;

    CREATE UNIQUE INDEX IF NOT EXISTS idx_protected_pack_licenses_refund_tx
      ON protected_pack_licenses (refund_transaction_id)
      WHERE refund_transaction_id IS NOT NULL;

    ALTER TABLE protected_pack_activation_events
      DROP CONSTRAINT IF EXISTS protected_pack_activation_events_event_type_check,
      ADD CONSTRAINT protected_pack_activation_events_event_type_check CHECK (
        event_type IN (
          'issued',
          'recipient_issued',
          'subscription_issued',
          'permanent_purchased',
          'upgraded_to_permanent',
          'grant_refreshed',
          'policy_updated',
          'challenge_created',
          'activated',
          'activation_rejected',
          'deactivated',
          'transferred',
          'revoked',
          'refunded',
          'locked',
          'unlocked'
        )
      );
  `);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Drizzle Kit migration runner passes `any` db instance
export async function down(db: any) {
  await db.execute(sql`
    ALTER TABLE protected_pack_activation_events
      DROP CONSTRAINT IF EXISTS protected_pack_activation_events_event_type_check,
      ADD CONSTRAINT protected_pack_activation_events_event_type_check CHECK (
        event_type IN (
          'issued',
          'recipient_issued',
          'subscription_issued',
          'permanent_purchased',
          'upgraded_to_permanent',
          'grant_refreshed',
          'policy_updated',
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

    DROP INDEX IF EXISTS idx_protected_pack_licenses_refund_tx;

    ALTER TABLE protected_pack_licenses
      DROP COLUMN IF EXISTS refund_reason,
      DROP COLUMN IF EXISTS refunded_by,
      DROP COLUMN IF EXISTS refund_transaction_id,
      DROP COLUMN IF EXISTS refunded_at;
  `);
}
