import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 4 (activity logging + streaks).
 *
 * 1. `activity_logs.mood` / `proof_url`. The product records how a completion
 *    felt and, where the habit warrants it, evidence that it happened. Mood is a
 *    1-5 smallint with a CHECK rather than an enum: it is an ordinal scale that
 *    charts average and trend, and an enum would make `AVG(mood)` awkward while
 *    adding a type to migrate every time the scale is reworded.
 *
 * 2. A partial index on the missed-detection query. The scheduler asks, for one
 *    date, "which active habits have no `done` row?" — `idx_activity_date` alone
 *    makes that a full scan of every status. Covering `(scheduled_date, habit_id)`
 *    for live statuses keeps it an index lookup as the table grows.
 *
 * 3. `streak_logs`. `habits.current_streak` holds only the present value, so a
 *    broken streak erases the fact that it ever existed — the accountability
 *    engine and analytics both need the history ("you had a 12-day streak before
 *    this"). One row per streak span, closed when it breaks.
 */
export class ActivityMoodProofAndStreakLog1700000000003 implements MigrationInterface {
  name = 'ActivityMoodProofAndStreakLog1700000000003';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      -- ---------- 1. Mood + proof on an activity ----------
      ALTER TABLE activity_logs ADD COLUMN mood      SMALLINT;
      ALTER TABLE activity_logs ADD COLUMN proof_url TEXT;

      ALTER TABLE activity_logs
        ADD CONSTRAINT chk_activity_mood CHECK (mood IS NULL OR mood BETWEEN 1 AND 5);

      -- ---------- 2. Missed-detection index ----------
      -- The scheduler's hot query: one date, joined against active habits.
      CREATE INDEX idx_activity_date_habit
        ON activity_logs (scheduled_date, habit_id);

      -- ---------- 3. Streak history ----------
      CREATE TABLE streak_logs (
        id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
        habit_id     UUID        NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
        user_id      UUID        NOT NULL REFERENCES users(id)  ON DELETE CASCADE,

        -- The span this streak covered. end_date is NULL while it is still running.
        start_date   DATE        NOT NULL,
        end_date     DATE,
        length       INT         NOT NULL DEFAULT 1,

        -- Set when the streak breaks, so analytics can distinguish "still going"
        -- from "ended, and this is how long it lasted".
        broken_at    TIMESTAMPTZ,

        created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),

        CONSTRAINT chk_streak_length CHECK (length >= 1),
        CONSTRAINT chk_streak_dates  CHECK (end_date IS NULL OR end_date >= start_date)
      );

      CREATE INDEX idx_streak_logs_habit_id ON streak_logs (habit_id);
      CREATE INDEX idx_streak_logs_user_id  ON streak_logs (user_id);

      -- At most one open streak per habit; the rest are closed history.
      CREATE UNIQUE INDEX uq_streak_open_per_habit
        ON streak_logs (habit_id) WHERE end_date IS NULL;

      CREATE TRIGGER set_updated_at_streak_logs
        BEFORE UPDATE ON streak_logs
        FOR EACH ROW EXECUTE FUNCTION trigger_set_updated_at();
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TRIGGER IF EXISTS set_updated_at_streak_logs ON streak_logs;
      DROP TABLE IF EXISTS streak_logs;

      DROP INDEX IF EXISTS idx_activity_date_habit;

      ALTER TABLE activity_logs DROP CONSTRAINT IF EXISTS chk_activity_mood;
      ALTER TABLE activity_logs DROP COLUMN IF EXISTS proof_url;
      ALTER TABLE activity_logs DROP COLUMN IF EXISTS mood;
    `);
  }
}
