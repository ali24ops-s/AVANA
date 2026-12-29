/* eslint-disable no-secrets/no-secrets */
import { sql } from "drizzle-orm";

/**
 * Migration 0123: AVANA Protected Pack Policies & Monetization Foundation (Phase 2).
 *
 * 1. Creates `protected_pack_policies` (keyed per `pack_id`, disabled by default so no
 *    existing pack becomes purchasable or subscription-claimable without explicit admin action).
 * 2. Extends `protected_pack_licenses` with:
 *    - `access_type` ('permanent' | 'subscription', default 'permanent' preserving legacy rows)
 *    - `expires_at` (NULL for permanent, NOT NULL for subscription — enforced by CHECK)
 *    - `order_id` (nullable FK to `orders`)
 *    - `wallet_transaction_id` (nullable UUID reference to `wallet_transactions.id`)
 *    - `paid_amount` (nullable positive integer Toman snapshot)
 *    - `last_validated_at` (TIMESTAMPTZ)
 *    - `last_grant_issued_at` (TIMESTAMPTZ)
 * 3. Extends `protected_pack_activation_events.event_type` CHECK constraint with Phase 2 events.
 *
 * Fully idempotent and additive. Does not alter or invalidate any existing licenses.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Drizzle Kit migration runner passes `any` db instance
export async function up(db: any) {
  await db.execute(sql`
    -- 1. protected_pack_policies
    CREATE TABLE IF NOT EXISTS protected_pack_policies (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      pack_id VARCHAR(255) NOT NULL UNIQUE,
      allow_subscription BOOLEAN NOT NULL DEFAULT false,
      allow_permanent_purchase BOOLEAN NOT NULL DEFAULT false,
      permanent_price INTEGER NULL CHECK (permanent_price IS NULL OR permanent_price > 0),
      currency VARCHAR(10) NOT NULL DEFAULT 'toman',
      sales_status VARCHAR(24) NOT NULL DEFAULT 'disabled'
        CHECK (sales_status IN ('disabled', 'active', 'paused')),
      created_by UUID NULL REFERENCES users(id) ON DELETE SET NULL,
      updated_by UUID NULL REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_protected_pack_policies_sales_status
      ON protected_pack_policies (sales_status);

    -- 2. Extend protected_pack_licenses with access_type, expiry & financial references
    ALTER TABLE protected_pack_licenses
      ADD COLUMN IF NOT EXISTS access_type VARCHAR(24) NOT NULL DEFAULT 'permanent',
      ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ NULL,
      ADD COLUMN IF NOT EXISTS order_id UUID NULL REFERENCES orders(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS wallet_transaction_id UUID NULL,
      ADD COLUMN IF NOT EXISTS paid_amount INTEGER NULL,
      ADD COLUMN IF NOT EXISTS last_validated_at TIMESTAMPTZ NULL,
      ADD COLUMN IF NOT EXISTS last_grant_issued_at TIMESTAMPTZ NULL;

    ALTER TABLE protected_pack_licenses
      DROP CONSTRAINT IF EXISTS chk_protected_pack_access_type,
      ADD CONSTRAINT chk_protected_pack_access_type
        CHECK (access_type IN ('permanent', 'subscription'));

    ALTER TABLE protected_pack_licenses
      DROP CONSTRAINT IF EXISTS chk_protected_pack_access_expiry_invariant,
      ADD CONSTRAINT chk_protected_pack_access_expiry_invariant
        CHECK (
          (access_type = 'permanent' AND expires_at IS NULL)
          OR (access_type = 'subscription' AND expires_at IS NOT NULL)
        );

    ALTER TABLE protected_pack_licenses
      DROP CONSTRAINT IF EXISTS chk_protected_pack_paid_amount_positive,
      ADD CONSTRAINT chk_protected_pack_paid_amount_positive
        CHECK (paid_amount IS NULL OR paid_amount > 0);

    CREATE INDEX IF NOT EXISTS idx_protected_pack_licenses_access_expiry
      ON protected_pack_licenses (access_type, expires_at)
      WHERE access_type = 'subscription';

    CREATE INDEX IF NOT EXISTS idx_protected_pack_licenses_wallet_tx
      ON protected_pack_licenses (wallet_transaction_id)
      WHERE wallet_transaction_id IS NOT NULL;

    -- 3. Extend append-only activation events CHECK constraint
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
  `);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Drizzle Kit migration runner passes `any` db instance
export async function down(db: any) {
  await db.execute(sql`
    DO $$
    BEGIN
      IF EXISTS (SELECT 1 FROM protected_pack_licenses WHERE access_type = 'subscription') THEN
        RAISE EXCEPTION 'Cannot rollback migration 0123: subscription licenses exist';
      END IF;
    END $$;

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

    DROP INDEX IF EXISTS idx_protected_pack_licenses_wallet_tx;
    DROP INDEX IF EXISTS idx_protected_pack_licenses_access_expiry;

    ALTER TABLE protected_pack_licenses
      DROP CONSTRAINT IF EXISTS chk_protected_pack_paid_amount_positive,
      DROP CONSTRAINT IF EXISTS chk_protected_pack_access_expiry_invariant,
      DROP CONSTRAINT IF EXISTS chk_protected_pack_access_type,
      DROP COLUMN IF EXISTS last_grant_issued_at,
      DROP COLUMN IF EXISTS last_validated_at,
      DROP COLUMN IF EXISTS paid_amount,
      DROP COLUMN IF EXISTS wallet_transaction_id,
      DROP COLUMN IF EXISTS order_id,
      DROP COLUMN IF EXISTS expires_at,
      DROP COLUMN IF EXISTS access_type;

    DROP TABLE IF EXISTS protected_pack_policies;
  `);
}
