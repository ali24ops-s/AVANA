import { sql } from "drizzle-orm";

/**
 * Migration 0115: Study Planner Preferences.
 *
 * Stores per-user persistent daily study time target without altering past daily_study_plans.
 * Extensible for future weekly / rest-day preferences.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Drizzle Kit migration runner passes `any` db instance
export async function up(db: any) {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS study_planner_preferences (
      user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      daily_target_minutes integer NOT NULL DEFAULT 45,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
  `);
}
