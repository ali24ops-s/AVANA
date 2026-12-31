import { sql } from "drizzle-orm";

interface MigrationDbExecutor {
  execute(query: ReturnType<typeof sql>): Promise<unknown>;
}

/**
 * Migration 0127: Drop legacy org-wide unique index `idx_documents_org_hash`.
 *
 * Background:
 * - Migration 0005 created `idx_documents_org_hash` on `documents(organization_id, sha256)`.
 * - Migration 0101 replaced it with course-scoped partial unique indexes:
 *   - `idx_documents_org_course_hash` ON (organization_id, course_id, sha256)
 *     WHERE course_id IS NOT NULL AND deleted_at IS NULL
 *   - `idx_documents_org_unattached_hash` ON (organization_id, sha256)
 *     WHERE course_id IS NULL AND deleted_at IS NULL
 * - Environments that executed `--only-targeted` (including 0101) before a full
 *   `migrate:prod` run (which then executed 0005 out of sequence order) had
 *   `idx_documents_org_hash` silently recreated via `CREATE UNIQUE INDEX IF NOT EXISTS`.
 *
 * This forward-only migration:
 * 1. Drops the obsolete `idx_documents_org_hash` index if present.
 * 2. Verifies existing active rows contain no duplicates that would violate the
 *    course-scoped or unattached partial unique indexes before ensuring they exist.
 * 3. Preserves historical migration records and checksums (does not rewrite 0005).
 */
export async function up(db: MigrationDbExecutor): Promise<void> {
  await db.execute(sql`
    DROP INDEX IF EXISTS idx_documents_org_hash;

    DO $$
    DECLARE
      course_dup_count integer;
      unattached_dup_count integer;
    BEGIN
      SELECT COUNT(*) INTO course_dup_count
      FROM (
        SELECT organization_id, course_id, sha256
        FROM documents
        WHERE course_id IS NOT NULL AND deleted_at IS NULL
        GROUP BY organization_id, course_id, sha256
        HAVING COUNT(*) > 1
      ) dups;

      IF course_dup_count > 0 THEN
        RAISE EXCEPTION 'Cannot enforce idx_documents_org_course_hash: % duplicate active (organization_id, course_id, sha256) group(s) found', course_dup_count;
      END IF;

      SELECT COUNT(*) INTO unattached_dup_count
      FROM (
        SELECT organization_id, sha256
        FROM documents
        WHERE course_id IS NULL AND deleted_at IS NULL
        GROUP BY organization_id, sha256
        HAVING COUNT(*) > 1
      ) dups;

      IF unattached_dup_count > 0 THEN
        RAISE EXCEPTION 'Cannot enforce idx_documents_org_unattached_hash: % duplicate active unattached (organization_id, sha256) group(s) found', unattached_dup_count;
      END IF;
    END $$;

    CREATE UNIQUE INDEX IF NOT EXISTS idx_documents_org_course_hash
      ON documents (organization_id, course_id, sha256)
      WHERE course_id IS NOT NULL AND deleted_at IS NULL;

    CREATE UNIQUE INDEX IF NOT EXISTS idx_documents_org_unattached_hash
      ON documents (organization_id, sha256)
      WHERE course_id IS NULL AND deleted_at IS NULL;
  `);
}

/**
 * Intentionally a no-op.
 * Recreating the obsolete org-wide `idx_documents_org_hash` index would violate
 * valid multi-course and soft-deleted document records allowed since migration 0101.
 */
export async function down(_db: MigrationDbExecutor): Promise<void> {
  // Forward-only migration.
}
