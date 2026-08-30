-- ============================================================
-- MOTIVATION & ACCOUNTABILITY PLATFORM
-- Full PostgreSQL Schema — Version 1.1
-- Run this file once on a fresh database:
--   psql -U <user> -d <dbname> -f schema.sql
-- ============================================================

-- Enable UUID generation
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================
-- ENUMS
-- ============================================================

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
CREATE TYPE device_platform  AS ENUM ('ios', 'android', 'web');
CREATE TYPE audit_actor_type AS ENUM ('user', 'admin', 'system');

-- ============================================================
-- TABLE: users
-- ============================================================

CREATE TABLE users (
    id                  UUID            PRIMARY KEY DEFAULT gen_random_uuid(),
    phone               VARCHAR(15)     NOT NULL,
    email               VARCHAR(255),
    name                VARCHAR(255)    NOT NULL,
    password_hash       VARCHAR(255),
    plan                user_plan       NOT NULL DEFAULT 'free',
    role                user_role       NOT NULL DEFAULT 'user',
    call_opt_in         BOOLEAN         NOT NULL DEFAULT FALSE,
    call_opt_in_at      TIMESTAMPTZ,
    call_window_start   TIME            NOT NULL DEFAULT '07:00',
    call_window_end     TIME            NOT NULL DEFAULT '21:00',
    max_calls_per_day   INT             NOT NULL DEFAULT 3,
    whatsapp_number     VARCHAR(15),
    timezone            VARCHAR(50)     NOT NULL DEFAULT 'Asia/Kolkata',
    is_active           BOOLEAN         NOT NULL DEFAULT TRUE,
    created_at          TIMESTAMPTZ     NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ     NOT NULL DEFAULT NOW(),
    deleted_at          TIMESTAMPTZ
);

-- Uniqueness applies to live rows only, so a deleted account does not reserve
-- its phone number forever.
CREATE UNIQUE INDEX uq_users_phone_active ON users (phone) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX uq_users_email_active ON users (email) WHERE deleted_at IS NULL;
CREATE INDEX idx_users_deleted_at ON users (deleted_at) WHERE deleted_at IS NULL;

CREATE INDEX idx_users_phone     ON users (phone);
CREATE INDEX idx_users_email     ON users (email);
CREATE INDEX idx_users_plan      ON users (plan);
CREATE INDEX idx_users_is_active ON users (is_active);

-- ============================================================
-- TABLE: admin_users
-- ============================================================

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

-- ============================================================
-- TABLE: goals
-- ============================================================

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
    updated_at      TIMESTAMPTZ     NOT NULL DEFAULT NOW(),
    deleted_at      TIMESTAMPTZ
);

CREATE INDEX idx_goals_deleted_at ON goals (deleted_at) WHERE deleted_at IS NULL;

CREATE INDEX idx_goals_user_id        ON goals (user_id);
CREATE INDEX idx_goals_user_status    ON goals (user_id, status);
CREATE INDEX idx_goals_category       ON goals (category);

-- ============================================================
-- TABLE: habits
-- ============================================================

CREATE TABLE habits (
    id                      UUID            PRIMARY KEY DEFAULT gen_random_uuid(),
    goal_id                 UUID            NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    user_id                 UUID            NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title                   VARCHAR(255)    NOT NULL,
    description             TEXT,
    frequency               habit_frequency NOT NULL DEFAULT 'daily',
    custom_days             INT[],          -- 0=Sun,1=Mon,...,6=Sat (used when frequency='custom')
    scheduled_time          TIME            NOT NULL,
    reminder_offset_mins    INT             NOT NULL DEFAULT 30,
    current_streak          INT             NOT NULL DEFAULT 0,
    longest_streak          INT             NOT NULL DEFAULT 0,
    total_completions       INT             NOT NULL DEFAULT 0,
    is_active               BOOLEAN         NOT NULL DEFAULT TRUE,
    created_at              TIMESTAMPTZ     NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ     NOT NULL DEFAULT NOW(),
    deleted_at              TIMESTAMPTZ
);

CREATE INDEX idx_habits_deleted_at ON habits (deleted_at) WHERE deleted_at IS NULL;

CREATE INDEX idx_habits_user_id        ON habits (user_id);
CREATE INDEX idx_habits_goal_id        ON habits (goal_id);
CREATE INDEX idx_habits_user_active    ON habits (user_id, is_active);
CREATE INDEX idx_habits_scheduled_time ON habits (scheduled_time);

-- ============================================================
-- TABLE: activity_logs
-- ============================================================

CREATE TABLE activity_logs (
    id              UUID            PRIMARY KEY DEFAULT gen_random_uuid(),
    habit_id        UUID            NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
    user_id         UUID            NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status          activity_status NOT NULL,
    scheduled_date  DATE            NOT NULL,
    completed_at    TIMESTAMPTZ,
    notes           TEXT,
    created_at      TIMESTAMPTZ     NOT NULL DEFAULT NOW(),

    -- One log per habit per day
    CONSTRAINT uq_activity_habit_date UNIQUE (habit_id, scheduled_date)
);

CREATE INDEX idx_activity_habit_id    ON activity_logs (habit_id);
CREATE INDEX idx_activity_user_date   ON activity_logs (user_id, scheduled_date);
CREATE INDEX idx_activity_user_status ON activity_logs (user_id, status, scheduled_date);
CREATE INDEX idx_activity_date        ON activity_logs (scheduled_date);

-- ============================================================
-- TABLE: call_logs
-- ============================================================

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

-- ============================================================
-- TABLE: notification_logs
-- ============================================================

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

-- ============================================================
-- TABLE: subscriptions
-- ============================================================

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

-- ============================================================
-- TABLE: notification_preferences
-- ============================================================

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

-- ============================================================
-- TABLE: notification_templates  (admin-managed)
-- ============================================================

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

-- ============================================================
-- TABLE: analytics_events  (MVP — replace with ClickHouse later)
-- ============================================================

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


-- ============================================================
-- TABLE: device_tokens
-- One row per device install. Replaces a single users.fcm_token column,
-- which could not express multiple devices or per-device removal.
-- ============================================================

CREATE TABLE device_tokens (
    id            UUID            PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id       UUID            NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token         TEXT            NOT NULL,
    platform      device_platform NOT NULL,
    device_id     VARCHAR(255),
    is_active     BOOLEAN         NOT NULL DEFAULT TRUE,
    last_used_at  TIMESTAMPTZ,
    created_at    TIMESTAMPTZ     NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ     NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_device_tokens_token UNIQUE (token)
);

CREATE INDEX idx_device_tokens_user_id ON device_tokens (user_id);
CREATE INDEX idx_device_tokens_active  ON device_tokens (user_id, is_active);

-- ============================================================
-- TABLE: audit_logs  (append-only)
-- ============================================================

CREATE TABLE audit_logs (
    id             BIGSERIAL        PRIMARY KEY,
    actor_type     audit_actor_type NOT NULL,
    -- No FK: the actor may be a user, an admin, or absent (system), and the
    -- trail must outlive the actor.
    actor_id       UUID,
    action         VARCHAR(100)     NOT NULL,
    entity_type    VARCHAR(50),
    entity_id      VARCHAR(64),
    metadata       JSONB            NOT NULL DEFAULT '{}',
    ip_address     INET,
    user_agent     TEXT,
    correlation_id VARCHAR(64),
    created_at     TIMESTAMPTZ      NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_audit_actor      ON audit_logs (actor_type, actor_id);
CREATE INDEX idx_audit_action     ON audit_logs (action);
CREATE INDEX idx_audit_entity     ON audit_logs (entity_type, entity_id);
CREATE INDEX idx_audit_created_at ON audit_logs (created_at DESC);

-- ============================================================
-- TABLE: feature_flags
-- ============================================================

CREATE TABLE feature_flags (
    id                 UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    key                VARCHAR(100) NOT NULL UNIQUE,
    description        TEXT,
    is_enabled         BOOLEAN      NOT NULL DEFAULT FALSE,
    rollout_percentage INT          NOT NULL DEFAULT 0
                           CHECK (rollout_percentage BETWEEN 0 AND 100),
    metadata           JSONB        NOT NULL DEFAULT '{}',
    created_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- ============================================================
-- AUTO-UPDATE updated_at TRIGGER
-- ============================================================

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

CREATE TRIGGER set_updated_at_device_tokens
    BEFORE UPDATE ON device_tokens
    FOR EACH ROW EXECUTE FUNCTION trigger_set_updated_at();

CREATE TRIGGER set_updated_at_feature_flags
    BEFORE UPDATE ON feature_flags
    FOR EACH ROW EXECUTE FUNCTION trigger_set_updated_at();

-- ============================================================
-- SEED: default notification templates
-- ============================================================

INSERT INTO notification_templates (type, channel, title, body) VALUES
('reminder',     'push',      '⏰ Habit Reminder',         'Your habit "{habit}" is due in {offset} minutes. Stay on track!'),
('missed',       'push',      '⚠ Missed Habit',            'You missed "{habit}" today. Your streak was {streak} days. Get back on track tomorrow!'),
('missed',       'whatsapp',  NULL,                         'Hi {name}! You missed "{habit}" today. Your streak was {streak} days. Reply DONE if you completed it.'),
('motivation',   'push',      '🔥 Streak Milestone',       '{streak} day streak on "{habit}"! You are on fire. Keep going!'),
('call_followup','whatsapp',  NULL,                         'Hi {name}, we tried calling but couldn''t reach you. Reply DONE if you completed "{habit}" today.'),
('system',       'push',      'Subscription Active',        'Your {plan} plan is now active. Keep crushing your goals!'),
('promo',        'push',      'Upgrade to Premium',         'Get automated accountability calls and WhatsApp alerts. Upgrade now!');

-- ============================================================
-- END OF SCHEMA
-- ============================================================