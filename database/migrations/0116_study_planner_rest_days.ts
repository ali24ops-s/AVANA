import { sql } from "drizzle-orm";

/**
 * Migration 0116: Study Planner Rest Days.
 *
 * 1. Adds rest_days (jsonb array of Persian weekday indices 0..6, 0=Saturday..6=Friday)
 *    to study_planner_preferences.
 * 2. Adds is_rest_day snapshot column to daily_study_plans so historical plans
 *    are never rewritten when user changes rest_days preferences.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Drizzle Kit migration runner passes `any` db instance
export async function up(db: any) {
  await db.execute(sql`
    ALTER TABLE study_planner_preferences
      ADD COLUMN IF NOT EXISTS rest_days jsonb NOT NULL DEFAULT '[]'::jsonb;

    ALTER TABLE daily_study_plans
      ADD COLUMN IF NOT EXISTS is_rest_day boolean NOT NULL DEFAULT false;
  `);
}
