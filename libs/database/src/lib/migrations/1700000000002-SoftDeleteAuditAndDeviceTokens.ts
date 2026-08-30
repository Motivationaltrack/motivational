import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Closes the four Phase 1 gaps `schema.sql` left open. Rationale for each change
 * (and why the tables the brief named but we did NOT add were rejected) is in
 * docs/DATABASE_AUDIT.md — read that before altering anything here.
 *
 * 1. Soft delete on users/goals/habits. The product archives goals and habits and
 *    must retain a deleted user's history for audit, so nothing user-facing may
 *    hard-delete. The plain UNIQUE constraints on users.phone/email become partial
 *    uniques scoped to live rows, so a deleted account's phone can be re-registered
 *    without losing the old record.
 * 2. device_tokens. `users.fcm_token` held a single token, which cannot express
 *    register/remove across several devices. The column is dropped so there is
 *    exactly one source of truth for push targets.
 * 3. audit_logs. Required for admin visibility and the security review; nothing
 *    else records who changed what.
 * 4. feature_flags. Backs the admin feature-flag module.
 */
export class SoftDeleteAuditAndDeviceTokens1700000000002 implements MigrationInterface {
  name = 'SoftDeleteAuditAndDeviceTokens1700000000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TYPE device_platform  AS ENUM ('ios', 'android', 'web');
      CREATE TYPE audit_actor_type AS ENUM ('user', 'admin', 'system');

      -- ---------- 1. Soft delete ----------
      ALTER TABLE users  ADD COLUMN deleted_at TIMESTAMPTZ;
      ALTER TABLE goals  ADD COLUMN deleted_at TIMESTAMPTZ;
      ALTER TABLE habits ADD COLUMN deleted_at TIMESTAMPTZ;

      -- Uniqueness must apply only to live rows, otherwise a deleted account
      -- permanently reserves its phone number and the user can never sign up again.
      ALTER TABLE users DROP CONSTRAINT users_phone_key;
      ALTER TABLE users DROP CONSTRAINT users_email_key;
      CREATE UNIQUE INDEX uq_users_phone_active ON users (phone) WHERE deleted_at IS NULL;
      CREATE UNIQUE INDEX uq_users_email_active ON users (email) WHERE deleted_at IS NULL;

      -- Every "list mine" query filters on deleted_at IS NULL; these keep that cheap.
      CREATE INDEX idx_users_deleted_at  ON users  (deleted_at) WHERE deleted_at IS NULL;
      CREATE INDEX idx_goals_deleted_at  ON goals  (deleted_at) WHERE deleted_at IS NULL;
      CREATE INDEX idx_habits_deleted_at ON habits (deleted_at) WHERE deleted_at IS NULL;

      -- ---------- 2. device_tokens ----------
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

          -- A token identifies one physical device install. Re-registering the same
          -- token (app restart, token refresh) must update the row, not add a second.
          CONSTRAINT uq_device_tokens_token UNIQUE (token)
      );

      CREATE INDEX idx_device_tokens_user_id ON device_tokens (user_id);
      CREATE INDEX idx_device_tokens_active  ON device_tokens (user_id, is_active);

      ALTER TABLE users DROP COLUMN fcm_token;

      -- ---------- 3. audit_logs ----------
      CREATE TABLE audit_logs (
          id             BIGSERIAL        PRIMARY KEY,
          actor_type     audit_actor_type NOT NULL,
          -- Nullable: system actions have no actor, and the actor may be an admin
          -- (admin_users) or an end user (users), so this cannot be a foreign key
          -- to either one without excluding the other.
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

      -- ---------- 4. feature_flags ----------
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

      CREATE TRIGGER set_updated_at_device_tokens
          BEFORE UPDATE ON device_tokens
          FOR EACH ROW EXECUTE FUNCTION trigger_set_updated_at();

      CREATE TRIGGER set_updated_at_feature_flags
          BEFORE UPDATE ON feature_flags
          FOR EACH ROW EXECUTE FUNCTION trigger_set_updated_at();
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TRIGGER IF EXISTS set_updated_at_feature_flags ON feature_flags;
      DROP TRIGGER IF EXISTS set_updated_at_device_tokens ON device_tokens;

      DROP TABLE IF EXISTS feature_flags;
      DROP TABLE IF EXISTS audit_logs;
      DROP TABLE IF EXISTS device_tokens;

      ALTER TABLE users ADD COLUMN fcm_token TEXT;

      DROP INDEX IF EXISTS idx_habits_deleted_at;
      DROP INDEX IF EXISTS idx_goals_deleted_at;
      DROP INDEX IF EXISTS idx_users_deleted_at;
      DROP INDEX IF EXISTS uq_users_email_active;
      DROP INDEX IF EXISTS uq_users_phone_active;

      -- Restoring the plain UNIQUEs fails if soft-deleted rows collide with live
      -- ones; those rows must be resolved by hand before rolling back.
      ALTER TABLE users ADD CONSTRAINT users_email_key UNIQUE (email);
      ALTER TABLE users ADD CONSTRAINT users_phone_key UNIQUE (phone);

      ALTER TABLE habits DROP COLUMN deleted_at;
      ALTER TABLE goals  DROP COLUMN deleted_at;
      ALTER TABLE users  DROP COLUMN deleted_at;

      DROP TYPE IF EXISTS audit_actor_type;
      DROP TYPE IF EXISTS device_platform;
    `);
  }
}
