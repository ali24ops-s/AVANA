/* eslint-disable no-secrets/no-secrets */
import { sql } from "drizzle-orm";

/**
 * Migration 0119: Protected Pack Ownership (`assigned` / `first_claim`),
 * Secure First Claim Verifier Columns, and Audit-Safe Foreign Keys.
 *
 * - Adds `claim_mode` (default 'assigned'), `claimed_at`, `pack_schema_version` (default 1),
 *   and nullable encrypted claim verifier columns (`encrypted_claim_verifier`, `verifier_iv`, `verifier_auth_tag`).
 * - Makes `owner_user_id` nullable (only permitted for unclaimed `first_claim` licenses).
 * - Preserves all legacy licenses as `claim_mode = 'assigned'` with their existing `owner_user_id`,
 *   `license_generation`, `transfer_count`, devices, and audit events untouched.
 * - Converts CASCADE foreign keys on licenses, devices, and activation events to RESTRICT
 *   to prevent accidental deletion of audit history.
 *
 * Fully idempotent and transactional.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Drizzle Kit migration runner passes `any` db instance
export async function up(db: any) {
  await db.execute(sql`
    -- 1. New columns with safe defaults preserving legacy licenses
    ALTER TABLE protected_pack_licenses
      ADD COLUMN IF NOT EXISTS claim_mode VARCHAR(24) NOT NULL DEFAULT 'assigned',
      ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMPTZ NULL,
      ADD COLUMN IF NOT EXISTS pack_schema_version INTEGER NOT NULL DEFAULT 1,
      ADD COLUMN IF NOT EXISTS encrypted_claim_verifier TEXT NULL,
      ADD COLUMN IF NOT EXISTS verifier_iv VARCHAR(64) NULL,
      ADD COLUMN IF NOT EXISTS verifier_auth_tag VARCHAR(64) NULL;

    -- 2. Allow nullable owner_user_id for unclaimed first_claim licenses
    ALTER TABLE protected_pack_licenses
      ALTER COLUMN owner_user_id DROP NOT NULL;

    -- 3. Ownership & schema invariants covering all 3 valid states:
    --    a) assigned + owner_user_id IS NOT NULL
    --    b) first_claim + owner_user_id IS NULL + claimed_at IS NULL
    --    c) first_claim + owner_user_id IS NOT NULL + claimed_at IS NOT NULL
    ALTER TABLE protected_pack_licenses
      DROP CONSTRAINT IF EXISTS chk_protected_pack_claim_mode,
      ADD CONSTRAINT chk_protected_pack_claim_mode
        CHECK (claim_mode IN ('assigned', 'first_claim'));

    ALTER TABLE protected_pack_licenses
      DROP CONSTRAINT IF EXISTS chk_protected_pack_schema_version,
      ADD CONSTRAINT chk_protected_pack_schema_version
        CHECK (pack_schema_version >= 1);

    ALTER TABLE protected_pack_licenses
      DROP CONSTRAINT IF EXISTS chk_protected_pack_ownership_invariant,
      ADD CONSTRAINT chk_protected_pack_ownership_invariant
        CHECK (
          (
            claim_mode = 'assigned'
            AND owner_user_id IS NOT NULL
          )
          OR (
            claim_mode = 'first_claim'
            AND encrypted_claim_verifier IS NOT NULL
            AND verifier_iv IS NOT NULL
            AND verifier_auth_tag IS NOT NULL
            AND (
              (owner_user_id IS NULL AND claimed_at IS NULL)
              OR (owner_user_id IS NOT NULL AND claimed_at IS NOT NULL)
            )
          )
        );

    -- 4. Convert CASCADE FKs to RESTRICT for audit retention & CHECK consistency
    ALTER TABLE protected_pack_licenses
      DROP CONSTRAINT IF EXISTS protected_pack_licenses_organization_id_fkey,
      ADD CONSTRAINT protected_pack_licenses_organization_id_fkey
        FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

    ALTER TABLE protected_pack_licenses
      DROP CONSTRAINT IF EXISTS protected_pack_licenses_document_id_fkey,
      ADD CONSTRAINT protected_pack_licenses_document_id_fkey
        FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE RESTRICT;

    ALTER TABLE protected_pack_licenses
      DROP CONSTRAINT IF EXISTS protected_pack_licenses_owner_user_id_fkey,
      ADD CONSTRAINT protected_pack_licenses_owner_user_id_fkey
        FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE RESTRICT;

    ALTER TABLE protected_pack_devices
      DROP CONSTRAINT IF EXISTS protected_pack_devices_license_id_fkey,
      ADD CONSTRAINT protected_pack_devices_license_id_fkey
        FOREIGN KEY (license_id) REFERENCES protected_pack_licenses(id) ON DELETE RESTRICT;

    ALTER TABLE protected_pack_activation_events
      DROP CONSTRAINT IF EXISTS protected_pack_activation_events_license_id_fkey,
      ADD CONSTRAINT protected_pack_activation_events_license_id_fkey
        FOREIGN KEY (license_id) REFERENCES protected_pack_licenses(id) ON DELETE RESTRICT;

    -- 5. Partial index for unclaimed first_claim lookups
    CREATE INDEX IF NOT EXISTS idx_protected_pack_licenses_unclaimed
      ON protected_pack_licenses (id)
      WHERE claim_mode = 'first_claim' AND owner_user_id IS NULL;
  `);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Drizzle Kit migration runner passes `any` db instance
export async function down(db: any) {
  await db.execute(sql`
    DO $$
    BEGIN
      IF EXISTS (SELECT 1 FROM protected_pack_licenses WHERE owner_user_id IS NULL) THEN
        RAISE EXCEPTION 'Cannot rollback migration 0119: unclaimed first_claim licenses exist';
      END IF;
    END $$;

    DROP INDEX IF EXISTS idx_protected_pack_licenses_unclaimed;

    ALTER TABLE protected_pack_licenses
      DROP CONSTRAINT IF EXISTS chk_protected_pack_ownership_invariant,
      DROP CONSTRAINT IF EXISTS chk_protected_pack_schema_version,
      DROP CONSTRAINT IF EXISTS chk_protected_pack_claim_mode;

    ALTER TABLE protected_pack_activation_events
      DROP CONSTRAINT IF EXISTS protected_pack_activation_events_license_id_fkey,
      ADD CONSTRAINT protected_pack_activation_events_license_id_fkey
        FOREIGN KEY (license_id) REFERENCES protected_pack_licenses(id) ON DELETE CASCADE;

    ALTER TABLE protected_pack_devices
      DROP CONSTRAINT IF EXISTS protected_pack_devices_license_id_fkey,
      ADD CONSTRAINT protected_pack_devices_license_id_fkey
        FOREIGN KEY (license_id) REFERENCES protected_pack_licenses(id) ON DELETE CASCADE;

    ALTER TABLE protected_pack_licenses
      DROP CONSTRAINT IF EXISTS protected_pack_licenses_owner_user_id_fkey,
      ADD CONSTRAINT protected_pack_licenses_owner_user_id_fkey
        FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE;

    ALTER TABLE protected_pack_licenses
      DROP CONSTRAINT IF EXISTS protected_pack_licenses_document_id_fkey,
      ADD CONSTRAINT protected_pack_licenses_document_id_fkey
        FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE;

    ALTER TABLE protected_pack_licenses
      DROP CONSTRAINT IF EXISTS protected_pack_licenses_organization_id_fkey,
      ADD CONSTRAINT protected_pack_licenses_organization_id_fkey
        FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;

    ALTER TABLE protected_pack_licenses
      ALTER COLUMN owner_user_id SET NOT NULL;

    ALTER TABLE protected_pack_licenses
      DROP COLUMN IF EXISTS verifier_auth_tag,
      DROP COLUMN IF EXISTS verifier_iv,
      DROP COLUMN IF EXISTS encrypted_claim_verifier,
      DROP COLUMN IF EXISTS pack_schema_version,
      DROP COLUMN IF EXISTS claimed_at,
      DROP COLUMN IF EXISTS claim_mode;
  `);
}
