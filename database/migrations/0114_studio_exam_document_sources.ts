import { sql } from "drizzle-orm";

/**
 * Migration 0114: Personal Document Sources for Studio Exam Generation.
 *
 * Allows `studio_exam_generation_tasks` and `studio_exam_generated_questions`
 * to reference a user-uploaded `document_id` instead of `(course_id, module_id)`
 * without creating synthetic courses or modules.
 *
 * Backward-compatible with all existing course/module tasks and questions.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Drizzle migration runner passes any db instance
export async function up(db: any) {
  await db.execute(sql`
    -- 1. Extend studio_exam_generation_tasks for document sources
    ALTER TABLE studio_exam_generation_tasks
      ALTER COLUMN course_id DROP NOT NULL,
      ALTER COLUMN module_id DROP NOT NULL,
      ADD COLUMN IF NOT EXISTS document_id uuid REFERENCES documents(id) ON DELETE CASCADE;

    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_studio_exam_tasks_source'
      ) THEN
        ALTER TABLE studio_exam_generation_tasks
          ADD CONSTRAINT chk_studio_exam_tasks_source
          CHECK (
            (course_id IS NOT NULL AND module_id IS NOT NULL AND document_id IS NULL)
            OR
            (course_id IS NULL AND module_id IS NULL AND document_id IS NOT NULL)
          );
      END IF;
    END $$;

    CREATE UNIQUE INDEX IF NOT EXISTS uq_studio_exam_tasks_op_document
      ON studio_exam_generation_tasks (operation_id, document_id)
      WHERE document_id IS NOT NULL;

    CREATE INDEX IF NOT EXISTS idx_studio_exam_tasks_document
      ON studio_exam_generation_tasks (document_id)
      WHERE document_id IS NOT NULL;

    -- 2. Extend studio_exam_generated_questions for document sources
    ALTER TABLE studio_exam_generated_questions
      ALTER COLUMN course_id DROP NOT NULL,
      ALTER COLUMN module_id DROP NOT NULL,
      ADD COLUMN IF NOT EXISTS document_id uuid REFERENCES documents(id) ON DELETE CASCADE;

    CREATE INDEX IF NOT EXISTS idx_studio_gen_q_document
      ON studio_exam_generated_questions (document_id)
      WHERE document_id IS NOT NULL;
  `);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Drizzle migration runner passes any db instance
export async function down(db: any) {
  await db.execute(sql`
    DROP INDEX IF EXISTS idx_studio_gen_q_document;
    ALTER TABLE studio_exam_generated_questions
      DROP COLUMN IF EXISTS document_id;

    DELETE FROM studio_exam_generated_questions
    WHERE course_id IS NULL OR module_id IS NULL;

    ALTER TABLE studio_exam_generated_questions
      ALTER COLUMN course_id SET NOT NULL,
      ALTER COLUMN module_id SET NOT NULL;

    DROP INDEX IF EXISTS idx_studio_exam_tasks_document;
    DROP INDEX IF EXISTS uq_studio_exam_tasks_op_document;
    ALTER TABLE studio_exam_generation_tasks
      DROP CONSTRAINT IF EXISTS chk_studio_exam_tasks_source,
      DROP COLUMN IF EXISTS document_id;

    DELETE FROM studio_exam_generation_tasks
    WHERE course_id IS NULL OR module_id IS NULL;

    ALTER TABLE studio_exam_generation_tasks
      ALTER COLUMN course_id SET NOT NULL,
      ALTER COLUMN module_id SET NOT NULL;
  `);
}
