import { sql } from "drizzle-orm";

/**
 * Migration 0120: Wallet Top-up Cashback Promotions (Approach A).
 *
 * Extends the existing promotions system (no parallel tables/ledgers) to support
 * automatic wallet top-up cashback campaigns with full server-side caps:
 *
 * 1. `promotions`:
 *    - `trigger_type`: 'coupon' | 'auto' (default 'coupon' for backwards compatibility)
 *    - `max_eligible_amount`: Maximum top-up/order amount eligible for percentage cashback
 *    - `per_user_cashback_limit`: Maximum cumulative cashback (Tomans) granted per user
 *    - `total_cashback_budget`: Optional campaign-wide cashback budget cap (Tomans)
 *    - `priority`: Deterministic tie-breaking priority (higher wins)
 * 2. `promotion_redemptions`:
 *    - Drop NOT NULL on `code_id` to allow automatic (codeless) cashback campaigns
 *
 * Strictly additive and backwards-compatible with existing data and coupons.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function up(db: any) {
  await db.execute(sql`
    ALTER TABLE promotions
      ADD COLUMN IF NOT EXISTS trigger_type varchar(20) NOT NULL DEFAULT 'coupon',
      ADD COLUMN IF NOT EXISTS max_eligible_amount integer,
      ADD COLUMN IF NOT EXISTS per_user_cashback_limit integer,
      ADD COLUMN IF NOT EXISTS total_cashback_budget integer,
      ADD COLUMN IF NOT EXISTS priority integer NOT NULL DEFAULT 0;

    CREATE INDEX IF NOT EXISTS idx_promotions_auto_active
      ON promotions (trigger_type, active, priority DESC, starts_at, ends_at)
      WHERE deleted_at IS NULL;

    ALTER TABLE promotion_redemptions
      ALTER COLUMN code_id DROP NOT NULL;

    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_promotions_trigger_type'
      ) THEN
        ALTER TABLE promotions
          ADD CONSTRAINT chk_promotions_trigger_type
          CHECK (trigger_type IN ('coupon', 'auto'));
      END IF;
    END $$;

    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_promotions_caps_non_negative'
      ) THEN
        ALTER TABLE promotions
          ADD CONSTRAINT chk_promotions_caps_non_negative
          CHECK (
            (max_eligible_amount IS NULL OR max_eligible_amount >= 0) AND
            (per_user_cashback_limit IS NULL OR per_user_cashback_limit >= 0) AND
            (total_cashback_budget IS NULL OR total_cashback_budget >= 0)
          );
      END IF;
    END $$;
  `);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function down(db: any) {
  await db.execute(sql`
    ALTER TABLE promotions
      DROP CONSTRAINT IF EXISTS chk_promotions_caps_non_negative,
      DROP CONSTRAINT IF EXISTS chk_promotions_trigger_type;

    DROP INDEX IF EXISTS idx_promotions_auto_active;

    ALTER TABLE promotions
      DROP COLUMN IF EXISTS priority,
      DROP COLUMN IF EXISTS total_cashback_budget,
      DROP COLUMN IF EXISTS per_user_cashback_limit,
      DROP COLUMN IF EXISTS max_eligible_amount,
      DROP COLUMN IF EXISTS trigger_type;

    -- Note: restoring NOT NULL on promotion_redemptions.code_id is intentionally
    -- guarded by PostgreSQL if codeless redemption rows already exist.
    ALTER TABLE promotion_redemptions
      ALTER COLUMN code_id SET NOT NULL;
  `);
}
