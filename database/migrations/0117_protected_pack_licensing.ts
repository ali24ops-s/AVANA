/* eslint-disable no-secrets/no-secrets */
import { sql } from "drizzle-orm";

/**
 * Migration 0117: AVANA Protected Pack Licensing & Device Binding Foundation.
 *
 * Creates:
 * 1. `protected_pack_licenses` — Encrypted server key-share (`S_server`) & license state.
 * 2. `protected_pack_devices` — Cryptographic device binding with a unique partial index
 *    enforcing at most one active device per license.
 * 3. `protected_pack_activation_events` — Strict append-only audit log protected by a
 *    PostgreSQL BEFORE UPDATE OR DELETE trigger.
 *
 * Fully idempotent. Does not alter any existing tables.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Drizzle Kit migration runner passes `any` db instance
export async function up(db: any) {
  await db.execute(sql`
    -- 1. protected_pack_licenses
    CREATE TABLE IF NOT EXISTS protected_pack_licenses (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      course_id UUID REFERENCES courses(id) ON DELETE SET NULL,
      owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      pack_id VARCHAR(255) NOT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'suspended', 'revoked')),
      encrypted_server_share TEXT NOT NULL,
      share_iv VARCHAR(64) NOT NULL,
      share_auth_tag VARCHAR(64) NOT NULL,
      transfer_count INTEGER NOT NULL DEFAULT 0 CHECK (transfer_count >= 0),
      failed_activation_attempts INTEGER NOT NULL DEFAULT 0 CHECK (failed_activation_attempts >= 0),
      locked_until TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      revoked_at TIMESTAMPTZ,
      revoked_by UUID REFERENCES users(id) ON DELETE SET NULL,
      revocation_reason TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_protected_pack_licenses_org_doc
      ON protected_pack_licenses (organization_id, document_id);

    CREATE INDEX IF NOT EXISTS idx_protected_pack_licenses_owner
      ON protected_pack_licenses (owner_user_id);

    CREATE INDEX IF NOT EXISTS idx_protected_pack_licenses_pack_id
      ON protected_pack_licenses (pack_id);

    CREATE INDEX IF NOT EXISTS idx_protected_pack_licenses_status
      ON protected_pack_licenses (status);

    -- 2. protected_pack_devices
    CREATE TABLE IF NOT EXISTS protected_pack_devices (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      license_id UUID NOT NULL REFERENCES protected_pack_licenses(id) ON DELETE CASCADE,
      public_key_sign TEXT NOT NULL,
      public_key_wrap TEXT NOT NULL,
      device_label VARCHAR(255),
      status VARCHAR(32) NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'revoked')),
      activated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      revoked_at TIMESTAMPTZ,
      revoked_by UUID REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_protected_pack_devices_one_active
      ON protected_pack_devices (license_id)
      WHERE status = 'active';

    CREATE INDEX IF NOT EXISTS idx_protected_pack_devices_license
      ON protected_pack_devices (license_id);

    CREATE INDEX IF NOT EXISTS idx_protected_pack_devices_pub_sign
      ON protected_pack_devices (public_key_sign);

    -- 3. protected_pack_activation_events (Append-only)
    CREATE TABLE IF NOT EXISTS protected_pack_activation_events (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      license_id UUID NOT NULL REFERENCES protected_pack_licenses(id) ON DELETE CASCADE,
      device_id UUID REFERENCES protected_pack_devices(id) ON DELETE SET NULL,
      actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      event_type VARCHAR(48) NOT NULL CHECK (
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
      ),
      ip_address VARCHAR(64),
      user_agent TEXT,
      metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_protected_pack_events_license_time
      ON protected_pack_activation_events (license_id, created_at, id);

    CREATE INDEX IF NOT EXISTS idx_protected_pack_events_device
      ON protected_pack_activation_events (device_id)
      WHERE device_id IS NOT NULL;

    CREATE OR REPLACE FUNCTION protected_pack_activation_events_append_only()
    RETURNS trigger AS $$
    BEGIN
      RAISE EXCEPTION 'protected_pack_activation_events is append-only: % is not permitted', TG_OP;
    END;
    $$ LANGUAGE plpgsql;

    DROP TRIGGER IF EXISTS trg_protected_pack_activation_events_append_only
      ON protected_pack_activation_events;
    CREATE TRIGGER trg_protected_pack_activation_events_append_only
      BEFORE UPDATE OR DELETE ON protected_pack_activation_events
      FOR EACH ROW
      EXECUTE FUNCTION protected_pack_activation_events_append_only();
  `);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Drizzle Kit migration runner passes `any` db instance
export async function down(db: any) {
  await db.execute(sql`
    DROP TRIGGER IF EXISTS trg_protected_pack_activation_events_append_only
      ON protected_pack_activation_events;
    DROP FUNCTION IF EXISTS protected_pack_activation_events_append_only();
    DROP TABLE IF EXISTS protected_pack_activation_events;
    DROP TABLE IF EXISTS protected_pack_devices;
    DROP TABLE IF EXISTS protected_pack_licenses;
  `);
}
