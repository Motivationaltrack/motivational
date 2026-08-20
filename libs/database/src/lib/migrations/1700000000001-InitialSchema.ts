import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Executable counterpart of `schema.sql` (repo root) — copied verbatim so the two
 * never drift silently. `schema.sql` stays in the repo as the human-readable
 * quickstart (`psql -f schema.sql`); this migration is what actually runs in
 * CI/staging/prod via `npm run migration:run`. If you change one, change both,
 * and note it in docs/DATABASE_AUDIT.md.
 */
export class InitialSchema1700000000001 implements MigrationInterface {
  name = 'InitialSchema1700000000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE EXTENSION IF NOT EXISTS "pgcrypto";

      CREATE TYPE user_plan      AS ENUM ('free', 'premium', 'enterprise');
      CREATE TYPE user_role      AS ENUM ('user', 'admin', 'super_admin');
      CREATE TYPE goal_category  AS ENUM ('exam', 'fitness', 'addiction', 'habit', 'sports');
      CREATE TYPE goal_status    AS ENUM ('active', 'paused', 'completed', 'abandoned');
      CREATE TYPE habit_frequency AS ENUM ('daily', 'weekdays', 'weekends', 'custom');
      CREATE TYPE activity_status AS ENUM ('done', 'missed', 'skipped');
      CREATE TYPE call_status    AS ENUM ('initiated', 'answered', 'missed', 'failed', 'busy');
      CREATE TYPE notif_channel  AS ENUM ('push', 'whatsapp', 'sms', 'email');
      CREATE TYPE notif_type     AS ENUM ('reminder', 'missed', 'motivation', 'system', 'promo', 'call_followup');
      CREATE TYPE notif_status   AS ENUM ('sent', 'delivered', 'failed', 'read');
      CREATE TYPE sub_plan       AS ENUM ('premium', 'enterprise');
      CREATE TYPE sub_status     AS ENUM ('active', 'cancelled', 'expired', 'trial');
      CREATE TYPE billing_cycle  AS ENUM ('monthly', 'quarterly', 'yearly');
      CREATE TYPE payment_provider AS ENUM ('razorpay', 'stripe');

      CREATE TABLE users (
          id                  UUID            PRIMARY KEY DEFAULT gen_random_uuid(),
          phone               VARCHAR(15)     NOT NULL UNIQUE,
          email               VARCHAR(255)    UNIQUE,
          name                VARCHAR(255)    NOT NULL,
          password_hash       VARCHAR(255),
          plan                user_plan       NOT NULL DEFAULT 'free',
          role                user_role       NOT NULL DEFAULT 'user',
          call_opt_in         BOOLEAN         NOT NULL DEFAULT FALSE,
          call_opt_in_at      TIMESTAMPTZ,
          call_window_start   TIME            NOT NULL DEFAULT '07:00',
          call_window_end     TIME            NOT NULL DEFAULT '21:00',
          max_calls_per_day   INT             NOT NULL DEFAULT 3,
          fcm_token           TEXT,
          whatsapp_number     VARCHAR(15),
          timezone            VARCHAR(50)     NOT NULL DEFAULT 'Asia/Kolkata',
          is_active           BOOLEAN         NOT NULL DEFAULT TRUE,
          created_at          TIMESTAMPTZ     NOT NULL DEFAULT NOW(),
          updated_at          TIMESTAMPTZ     NOT NULL DEFAULT NOW()
      );

      CREATE INDEX idx_users_phone     ON users (phone);
      CREATE INDEX idx_users_email     ON users (email);
      CREATE INDEX idx_users_plan      ON users (plan);
      CREATE INDEX idx_users_is_active ON users (is_active);

      CREATE TABLE admin_users (
          id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
          email           VARCHAR(255) NOT NULL UNIQUE,
          password_hash   VARCHAR(255) NOT NULL,
          name            VARCHAR(255) NOT NULL,
          role            user_role   NOT NULL DEFAULT 'admin',
          is_active       BOOLEAN     NOT NULL DEFAULT TRUE,
          last_login_at   TIMESTAMPTZ,
          created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE goals (
          id              UUID            PRIMARY KEY DEFAULT gen_random_uuid(),
          user_id         UUID            NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          title           VARCHAR(255)    NOT NULL,
          description     TEXT,
          category        goal_category   NOT NULL,
          target_date     DATE,
          status          goal_status     NOT NULL DEFAULT 'active',
          call_priority   INT             NOT NULL DEFAULT 5
                              CHECK (call_priority BETWEEN 1 AND 5),
          created_at      TIMESTAMPTZ     NOT NULL DEFAULT NOW(),
          updated_at      TIMESTAMPTZ     NOT NULL DEFAULT NOW()
      );

      CREATE INDEX idx_goals_user_id        ON goals (user_id);
      CREATE INDEX idx_goals_user_status    ON goals (user_id, status);
      CREATE INDEX idx_goals_category       ON goals (category);

      CREATE TABLE habits (
          id                      UUID            PRIMARY KEY DEFAULT gen_random_uuid(),
          goal_id                 UUID            NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
          user_id                 UUID            NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          title                   VARCHAR(255)    NOT NULL,
          description             TEXT,
          frequency               habit_frequency NOT NULL DEFAULT 'daily',
          custom_days             INT[],
          scheduled_time          TIME            NOT NULL,
          reminder_offset_mins    INT             NOT NULL DEFAULT 30,
          current_streak          INT             NOT NULL DEFAULT 0,
          longest_streak          INT             NOT NULL DEFAULT 0,
          total_completions       INT             NOT NULL DEFAULT 0,
          is_active               BOOLEAN         NOT NULL DEFAULT TRUE,
          created_at              TIMESTAMPTZ     NOT NULL DEFAULT NOW(),
          updated_at              TIMESTAMPTZ     NOT NULL DEFAULT NOW()
      );

      CREATE INDEX idx_habits_user_id        ON habits (user_id);
      CREATE INDEX idx_habits_goal_id        ON habits (goal_id);
      CREATE INDEX idx_habits_user_active    ON habits (user_id, is_active);
      CREATE INDEX idx_habits_scheduled_time ON habits (scheduled_time);

      CREATE TABLE activity_logs (
          id              UUID            PRIMARY KEY DEFAULT gen_random_uuid(),
          habit_id        UUID            NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
          user_id         UUID            NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          status          activity_status NOT NULL,
          scheduled_date  DATE            NOT NULL,
          completed_at    TIMESTAMPTZ,
          notes           TEXT,
          created_at      TIMESTAMPTZ     NOT NULL DEFAULT NOW(),

          CONSTRAINT uq_activity_habit_date UNIQUE (habit_id, scheduled_date)
      );

      CREATE INDEX idx_activity_habit_id    ON activity_logs (habit_id);
      CREATE INDEX idx_activity_user_date   ON activity_logs (user_id, scheduled_date);
      CREATE INDEX idx_activity_user_status ON activity_logs (user_id, status, scheduled_date);
      CREATE INDEX idx_activity_date        ON activity_logs (scheduled_date);

      CREATE TABLE call_logs (
          id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
          user_id         UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          habit_id        UUID        NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
          provider        VARCHAR(50) NOT NULL DEFAULT 'exotel',
          call_sid        VARCHAR(100),
          status          call_status NOT NULL DEFAULT 'initiated',
          duration_secs   INT         NOT NULL DEFAULT 0,
          fallback_sent   BOOLEAN     NOT NULL DEFAULT FALSE,
          triggered_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          answered_at     TIMESTAMPTZ,
          ended_at        TIMESTAMPTZ
      );

      CREATE INDEX idx_call_logs_user_id      ON call_logs (user_id);
      CREATE INDEX idx_call_logs_habit_id     ON call_logs (habit_id);
      CREATE INDEX idx_call_logs_user_date    ON call_logs (user_id, triggered_at);
      CREATE INDEX idx_call_logs_status       ON call_logs (status);
      CREATE INDEX idx_call_logs_call_sid     ON call_logs (call_sid);

      CREATE TABLE notification_logs (
          id                  UUID            PRIMARY KEY DEFAULT gen_random_uuid(),
          user_id             UUID            NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          habit_id            UUID            REFERENCES habits(id) ON DELETE SET NULL,
          channel             notif_channel   NOT NULL,
          type                notif_type      NOT NULL,
          title               VARCHAR(255),
          body                TEXT            NOT NULL,
          status              notif_status    NOT NULL DEFAULT 'sent',
          provider_message_id VARCHAR(200),
          sent_at             TIMESTAMPTZ     NOT NULL DEFAULT NOW(),
          read_at             TIMESTAMPTZ
      );

      CREATE INDEX idx_notif_user_id   ON notification_logs (user_id);
      CREATE INDEX idx_notif_user_date ON notification_logs (user_id, sent_at);
      CREATE INDEX idx_notif_channel   ON notification_logs (channel);
      CREATE INDEX idx_notif_status    ON notification_logs (status);

      CREATE TABLE subscriptions (
          id                      UUID             PRIMARY KEY DEFAULT gen_random_uuid(),
          user_id                 UUID             NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          plan                    sub_plan         NOT NULL,
          status                  sub_status       NOT NULL DEFAULT 'active',
          payment_provider        payment_provider NOT NULL,
          provider_subscription_id VARCHAR(200),
          amount_paise            INT             NOT NULL,
          billing_cycle           billing_cycle   NOT NULL,
          starts_at               TIMESTAMPTZ     NOT NULL,
          ends_at                 TIMESTAMPTZ     NOT NULL,
          created_at              TIMESTAMPTZ     NOT NULL DEFAULT NOW(),
          updated_at              TIMESTAMPTZ     NOT NULL DEFAULT NOW()
      );

      CREATE INDEX idx_subs_user_id     ON subscriptions (user_id);
      CREATE INDEX idx_subs_user_status ON subscriptions (user_id, status);
      CREATE INDEX idx_subs_ends_at     ON subscriptions (ends_at);

      CREATE TABLE notification_preferences (
          id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
          user_id             UUID        NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
          push_enabled        BOOLEAN     NOT NULL DEFAULT TRUE,
          whatsapp_enabled    BOOLEAN     NOT NULL DEFAULT FALSE,
          sms_enabled         BOOLEAN     NOT NULL DEFAULT FALSE,
          quiet_hours_start   TIME,
          quiet_hours_end     TIME,
          updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE notification_templates (
          id          UUID            PRIMARY KEY DEFAULT gen_random_uuid(),
          type        notif_type      NOT NULL,
          channel     notif_channel   NOT NULL,
          title       VARCHAR(255),
          body        TEXT            NOT NULL,
          is_active   BOOLEAN         NOT NULL DEFAULT TRUE,
          created_at  TIMESTAMPTZ     NOT NULL DEFAULT NOW(),
          updated_at  TIMESTAMPTZ     NOT NULL DEFAULT NOW(),

          CONSTRAINT uq_template_type_channel UNIQUE (type, channel)
      );

      CREATE TABLE analytics_events (
          id          BIGSERIAL       PRIMARY KEY,
          event       VARCHAR(100)    NOT NULL,
          user_id     UUID            REFERENCES users(id) ON DELETE SET NULL,
          properties  JSONB           NOT NULL DEFAULT '{}',
          created_at  TIMESTAMPTZ     NOT NULL DEFAULT NOW()
      );

      CREATE INDEX idx_analytics_event      ON analytics_events (event);
      CREATE INDEX idx_analytics_user_id    ON analytics_events (user_id);
      CREATE INDEX idx_analytics_created_at ON analytics_events (created_at);
      CREATE INDEX idx_analytics_properties ON analytics_events USING GIN (properties);

      CREATE OR REPLACE FUNCTION trigger_set_updated_at()
      RETURNS TRIGGER AS $$
      BEGIN
          NEW.updated_at = NOW();
          RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;

      CREATE TRIGGER set_updated_at_users
          BEFORE UPDATE ON users
          FOR EACH ROW EXECUTE FUNCTION trigger_set_updated_at();

      CREATE TRIGGER set_updated_at_goals
          BEFORE UPDATE ON goals
          FOR EACH ROW EXECUTE FUNCTION trigger_set_updated_at();

      CREATE TRIGGER set_updated_at_habits
          BEFORE UPDATE ON habits
          FOR EACH ROW EXECUTE FUNCTION trigger_set_updated_at();

      CREATE TRIGGER set_updated_at_subscriptions
          BEFORE UPDATE ON subscriptions
          FOR EACH ROW EXECUTE FUNCTION trigger_set_updated_at();

      CREATE TRIGGER set_updated_at_admin_users
          BEFORE UPDATE ON admin_users
          FOR EACH ROW EXECUTE FUNCTION trigger_set_updated_at();

      CREATE TRIGGER set_updated_at_notif_templates
          BEFORE UPDATE ON notification_templates
          FOR EACH ROW EXECUTE FUNCTION trigger_set_updated_at();

      CREATE TRIGGER set_updated_at_notif_prefs
          BEFORE UPDATE ON notification_preferences
          FOR EACH ROW EXECUTE FUNCTION trigger_set_updated_at();

      INSERT INTO notification_templates (type, channel, title, body) VALUES
      ('reminder',     'push',      '⏰ Habit Reminder',         'Your habit "{habit}" is due in {offset} minutes. Stay on track!'),
      ('missed',       'push',      '⚠ Missed Habit',            'You missed "{habit}" today. Your streak was {streak} days. Get back on track tomorrow!'),
      ('missed',       'whatsapp',  NULL,                         'Hi {name}! You missed "{habit}" today. Your streak was {streak} days. Reply DONE if you completed it.'),
      ('motivation',   'push',      '🔥 Streak Milestone',       '{streak} day streak on "{habit}"! You are on fire. Keep going!'),
      ('call_followup','whatsapp',  NULL,                         'Hi {name}, we tried calling but couldn''t reach you. Reply DONE if you completed "{habit}" today.'),
      ('system',       'push',      'Subscription Active',        'Your {plan} plan is now active. Keep crushing your goals!'),
      ('promo',        'push',      'Upgrade to Premium',         'Get automated accountability calls and WhatsApp alerts. Upgrade now!');
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE IF EXISTS analytics_events;
      DROP TABLE IF EXISTS notification_templates;
      DROP TABLE IF EXISTS notification_preferences;
      DROP TABLE IF EXISTS subscriptions;
      DROP TABLE IF EXISTS notification_logs;
      DROP TABLE IF EXISTS call_logs;
      DROP TABLE IF EXISTS activity_logs;
      DROP TABLE IF EXISTS habits;
      DROP TABLE IF EXISTS goals;
      DROP TABLE IF EXISTS admin_users;
      DROP TABLE IF EXISTS users;

      DROP FUNCTION IF EXISTS trigger_set_updated_at();

      DROP TYPE IF EXISTS payment_provider;
      DROP TYPE IF EXISTS billing_cycle;
      DROP TYPE IF EXISTS sub_status;
      DROP TYPE IF EXISTS sub_plan;
      DROP TYPE IF EXISTS notif_status;
      DROP TYPE IF EXISTS notif_type;
      DROP TYPE IF EXISTS notif_channel;
      DROP TYPE IF EXISTS call_status;
      DROP TYPE IF EXISTS activity_status;
      DROP TYPE IF EXISTS habit_frequency;
      DROP TYPE IF EXISTS goal_status;
      DROP TYPE IF EXISTS goal_category;
      DROP TYPE IF EXISTS user_role;
      DROP TYPE IF EXISTS user_plan;
    `);
  }
}
