# MAP — Database Audit

**Date:** 2026-08-24
**Method:** `schema.sql` compared line by line against the TypeORM entities, the migrations, and the requirements in the brief. Verified empirically: the migration chain was applied to a live Postgres 16, rolled back, re-applied, and the resulting schema was `pg_dump`-diffed against a fresh database built from `schema.sql` alone.

---

## 0. Headline

`schema.sql`'s original 11 tables are **well designed and were kept as-is**. No column type, enum, foreign key, or index in the original design was found to be wrong. The design's strong points — `UNIQUE(habit_id, scheduled_date)` on `activity_logs`, the `CHECK (call_priority BETWEEN 1 AND 5)` on `goals`, `TIMESTAMPTZ` everywhere rather than naive timestamps, the GIN index on `analytics_events.properties` — are exactly what the accountability engine needs and are load-bearing for idempotency later.

Four things were **missing** rather than wrong, each required by an explicit roadmap item that could not otherwise be built. They were added in migration `1700000000002`:

| Added | Required by | Without it |
|---|---|---|
| `deleted_at` on `users`, `goals`, `habits` | Phase 1 soft delete, Phase 3 account deletion | Account deletion destroys the history the audit trail and analytics depend on |
| `device_tokens` table | Phase 3 device token register/remove | `users.fcm_token` holds one token — no multi-device, no per-device removal |
| `audit_logs` table | Phase 2 audit logging, Phase 13 admin, Phase 17 security | Nothing records who changed what |
| `feature_flags` table | Phase 13 admin feature flags | The admin module has no backing store |

Verified: migration chain and `schema.sql` produce **structurally identical** schemas (see §5).

---

## 1. Tables the brief named that were deliberately NOT added

The original brief's audit list named several tables that do not exist in `schema.sql`. Three were assessed and **rejected** — the existing denormalized design is better, and adding them would be schema churn for its own sake.

| Named table | Verdict | Reasoning |
|---|---|---|
| `habit_schedules` | **Rejected** | `habits.frequency` + `custom_days INT[]` + `scheduled_time` + `reminder_offset_mins` already express every schedule the product supports. A separate table would add a join to the scheduler's hottest query (every active habit, every tick) to buy flexibility nothing asks for. Revisit only if habits ever need multiple times per day. |
| `call_settings` | **Rejected** | `users.call_opt_in`, `call_opt_in_at`, `call_window_start/end`, `max_calls_per_day` are 1:1 with the user and always read together with the user row. A separate table means an extra join on the call-eligibility path with no gain. |
| `streak_logs` | **Rejected** | `habits.current_streak`/`longest_streak`/`total_completions` hold present state, and `activity_logs` holds the full per-day history from which any streak at any past date is derivable. A `streak_logs` table would be a denormalized cache of derivable data — a second source of truth that can silently disagree with `activity_logs`. |
| `device_tokens` | **Added** | Genuinely not derivable from anything present, and the single-column alternative cannot express the required behavior. |

`analytics/event storage` and `audit logs` from that same list: the former exists as `analytics_events`, the latter did not exist and was added.

---

## 2. Findings against the original 11 tables

Every check from the brief's list was run. Results:

### No issues found
- **Column types** — `TIMESTAMPTZ` throughout (never naive `TIMESTAMP`), which is correct for a product whose core logic is per-user-timezone deadline evaluation. `TIME` for call windows and `scheduled_time`, `DATE` for `scheduled_date` and `target_date` — right choices: a habit's scheduled date is a calendar date, not an instant.
- **Enums** — all 14 Postgres enum types match `libs/shared/src/lib/enums.ts` value for value. Confirmed by inspection of every enum.
- **Foreign keys** — present on every relationship. Cascade behavior is deliberate and correct: `ON DELETE CASCADE` from `users`/`goals`/`habits` down to their dependent rows, but `ON DELETE SET NULL` for `notification_logs.habit_id` and `analytics_events.user_id` so deleting a habit does not erase the record that a notification was sent. Note that with soft delete now in place, these cascades effectively never fire from user-facing flows.
- **Unique constraints** — `activity_logs UNIQUE (habit_id, scheduled_date)` is the single most important constraint in the schema: it makes duplicate daily completion logs impossible at the database level, not merely unlikely at the application level. `notification_templates UNIQUE (type, channel)` likewise prevents ambiguous template lookup.
- **Nullability** — checked column by column against intent. Correct throughout; e.g. `call_opt_in_at` nullable (no timestamp until consent given) while `call_opt_in` is `NOT NULL DEFAULT FALSE` (consent is never unknown, only absent).
- **Duplicate indexes** — none.
- **Timezone handling** — `users.timezone VARCHAR(50)` defaulting to `Asia/Kolkata`, with all instants stored as `TIMESTAMPTZ`. Correct pattern: store absolute, interpret per user.

### Issues found and resolved

1. **`users.phone`/`email` uniqueness vs. soft delete** — a plain `UNIQUE` constraint plus a `deleted_at` column means a deleted account reserves its phone number permanently, so that person can never sign up again. Replaced with partial unique indexes scoped to live rows (`uq_users_phone_active`, `uq_users_email_active` … `WHERE deleted_at IS NULL`). This is the specific interaction that makes naive soft-delete additions break registration, and it is why the two changes had to land in the same migration.

2. **`users.fcm_token` duplicated the new `device_tokens` table** — leaving both would give push dispatch two sources of truth, and nothing would keep them consistent. The column is dropped. Nothing read it (verified by grep across `apps/` and `libs/`), so this is a safe removal; `down()` restores it.

3. **`NotificationPushEvent` carried an `fcmToken` field** — the event contract in `libs/shared` embedded a single token in the message payload. That cannot fan out to a user's several devices, and the token may rotate between publish and consume. The field is removed; notification-service resolves active tokens at dispatch time. This is a contract fix, not a schema one, but it was caused by the same single-token assumption.

### Deferred, with reasoning

- **Soft delete on log tables** (`activity_logs`, `call_logs`, `notification_logs`, `analytics_events`) — deliberately **not** added. These are append-only historical records; nothing should ever delete them, so a `deleted_at` column would only invite code that does. They are retained by virtue of the user row being soft-deleted rather than hard-deleted.
- **`analytics_events` partitioning** — the table will grow fastest of any here. `BIGSERIAL` PK plus indexes on `event`, `user_id`, `created_at` and GIN on `properties` is right for MVP volume. Monthly range partitioning on `created_at` is the natural next step, deferred until real volume exists rather than guessed at now. The brief's "no ClickHouse unless justified" is respected: nothing about current requirements justifies it.
- **`call_logs.provider VARCHAR(50)`** rather than a Postgres enum — kept as free text. This is good forward design: adding a second `CallProvider` implementation needs no migration.

---

## 3. Transaction and integrity requirements

Recorded here so the phases that need them do not have to rediscover them:

- **Habit completion** (Phase 5) must write the `activity_logs` row and update `habits.current_streak`/`longest_streak`/`total_completions` in **one transaction**. The unique constraint makes a duplicate insert fail rather than double-count, but the streak update must not commit without its log row.
- **Missed detection** (Phase 6) relies on the Redis `missed_fired:{habitId}:{date}` claim-once key for publish idempotency; the database's unique constraint is the backstop.
- **Account deletion** (Phase 3) must soft-delete the user and cascade the soft delete to their goals and habits in one transaction, and write the audit row in that same transaction (`AuditService.recordWith`) — a deletion with no trail is the one audit gap that actually matters.
- **Ownership** — every query touching `goals`, `habits`, or `activity_logs` must filter on `user_id` from the JWT, never on a client-supplied id alone. The FKs guarantee referential integrity, not authorization.

---

## 4. Performance notes

- No N+1 risk exists yet because no service issues relational queries beyond the health probe. To be re-audited in Phase 18 once real queries exist, per the plan.
- The scheduler's hot query (active habits due in a window) is served by `idx_habits_user_active` and `idx_habits_scheduled_time`. Once the scheduler exists, confirm with `EXPLAIN` that it is not scanning all habits per tick.
- `idx_activity_user_status (user_id, status, scheduled_date)` covers the "missed habits for this user recently" query the accountability engine needs.
- The new partial indexes (`WHERE deleted_at IS NULL`) keep soft-delete filtering cheap and stay smaller than full indexes.

---

## 5. Verification performed

Not assertions — these were run:

1. `npm run migration:run` on a database already holding the initial schema → **applied clean**.
2. `npm run migration:revert` → **reverted clean**, then re-applied clean. The migration is reversible.
3. A fresh database built from `schema.sql` alone, `pg_dump -s` diffed against the migrated database → **structurally identical**: same 14 tables, same columns and types, same constraints, same indexes, same triggers.

The only differences in that diff are benign and expected:
- the `migrations` bookkeeping table itself, which only a migrated database has;
- whitespace inside the `trigger_set_updated_at()` body;
- the `uuid-ossp` extension, which **TypeORM creates automatically** when it sees uuid-generated columns. It is unused (uuid defaults come from `gen_random_uuid()` via `pgcrypto`), so it was deliberately not added to `schema.sql` rather than propagate an unused extension.

`schema.sql` was updated in the same change so it remains a truthful quickstart — it is now version 1.1 and produces the same schema the migrations do.

---

## 6. Standing rules

- `schema.sql` and the migrations must be changed **together**. `schema.sql` is the readable reference and the `psql -f` quickstart; the migrations are what actually run. The `pg_dump` diff in §5 is the check that they still agree — re-run it after any schema change.
- `synchronize: false` always. TypeORM never improvises DDL.
- Entities must mirror the schema exactly; an entity change without a migration is a bug, not a change.
