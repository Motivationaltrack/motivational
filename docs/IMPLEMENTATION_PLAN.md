# MAP — Implementation Plan

**Prerequisite:** `docs/ARCHITECTURE_AUDIT.md` (read first — establishes what exists, what's missing, and the architectural decisions already made).

This plan sequences work phase by phase, per the project's own required order. Each phase should end in a working, committed, CI-passing state — no phase leaves the build broken for the next one. Commits within a phase follow the project's conventional-commit style (`feat(scope): ...`, `test(scope): ...`, `docs: ...`).

Given the audit finding that **no business logic exists anywhere yet**, this is a from-scratch build on top of a correctly-designed schema and topology — not a rescue/refactor job. Phases are additive; nothing gets torn out.

---

## Phase 0 — Repository + Architecture Audit ✅ DONE

Output: `docs/ARCHITECTURE_AUDIT.md`, this file.

---

## Phase 1 — Database + Shared Infrastructure ✅ DONE

All 11 entities, the initial migration, the seed script, and the `database`/`shared`/`redis`/`rabbitmq`/`logger` libs are in place. Verified against live infra: the migration runs clean, the seed populates, and `GET /health` on user-service counts rows through every entity plus a Redis round-trip.

Two things surfaced during Phase 2 that belong to this layer and are now fixed: service webpack builds had no explicit SWC target (silently downleveling to ES5 and breaking any class extending a native one — see `.swcrc`), and the seed created no `admin_users` row, leaving the admin login path unexercisable.

**Goal:** every service can boot, connect to Postgres/Redis/RabbitMQ, and share typed contracts. No domain logic yet.

- `libs/database`: TypeORM entities for all 11 `schema.sql` tables (`User`, `AdminUser`, `Goal`, `Habit`, `ActivityLog`, `CallLog`, `NotificationLog`, `Subscription`, `NotificationPreference`, `NotificationTemplate`, `AnalyticsEvent`), matching columns/types/enums/constraints exactly. `TypeOrmModule.forRootAsync` config (via `@nestjs/config`), `synchronize: false` always — migrations are the only schema-change mechanism.
- First migration: derive directly from `schema.sql` (either wrap it as one raw-SQL TypeORM migration, or generate an equivalent via `typeorm migration:generate` against the entities and diff it against `schema.sql` to confirm parity). `schema.sql` stays in the repo as the canonical reference/quickstart file; the migration is what actually runs in CI/prod.
- `libs/shared`: enums matching every `schema.sql` enum type, `ApiResponse<T>`/`PaginatedResponse<T>` DTO shapes, base exception classes, `CallProvider`/`NotificationProvider`/`MotivationEngine` **interfaces** (no implementations yet — just the contracts, per the AI-readiness and provider-abstraction requirements), RabbitMQ event payload types (from the documented contracts), request-ID/correlation-ID decorator.
- `libs/rabbitmq`: connection module + typed publish/subscribe helpers wrapping `@golevelup/nestjs-rabbitmq`, exchange/queue/DLQ topology declared in one place (matches `docs/EVENT_ARCHITECTURE.md`, written in Phase 6 but topology fixed now).
- `libs/redis`: `ioredis` client module + typed helpers for the documented key patterns (`otp:*`, `session:*`, `rate_limit:*`, `missed_fired:*`, cache keys).
- `libs/logger`: structured JSON logger (correlation ID, service name, level) wrapping Nest's `Logger` or Winston.
- `tsconfig.base.json`: add `paths` aliases (`@map/database`, `@map/shared`, `@map/rabbitmq`, `@map/redis`, `@map/logger`).
- `docker-compose.yml`: unchanged (already correct).
- `.env.example`: extend with all vars actually consumed once wired (Exotel/FCM/WhatsApp/payment vars as placeholders, per "do not fabricate credentials").
- Seed script: realistic dev data (users, goals, habits, activity logs incl. missed days, streak history) — implemented once entities exist, not before.
- Rewrite root `README.md` with real setup instructions (`docker compose up`, install/dev/test/lint/build/migration/seed commands).

**Exit criteria:** `docker compose up` + one service boots and can run a query against every entity; migration runs clean on a fresh DB and matches `schema.sql` structurally.

## Phase 2 — Authentication + Users ✅ DONE

**Done:** `auth-service` in full (OTP issue/verify with rate limiting and attempt caps, JWT access/refresh with rotation and replay-revocation, registration folded into verification, admin email+password login), the shared `JwtAuthGuard`/`RolesGuard`/`JwtStrategy`, the response envelope and exception filter, and env validation. Verified end-to-end against live Postgres and Redis, including RBAC (403 for a user token on an admin route) and confirmation that no OTP or JWT reaches the logs.

Also now done:

- **`user-service` domain logic** — profile read/update/delete, call settings, notification preferences and device-token registration under `/api/v1/users/me`. No user-id path parameter anywhere, so horizontal privilege escalation is structurally impossible. 26 live endpoint checks pass against real Postgres and Redis, covering cross-user isolation and re-registration after soft delete.
- **Admin login throttling** — 5 failed attempts per email per 15 minutes, checked ahead of the account lookup and bcrypt compare. Admin auth events now write audit entries.
- **api-gateway routing** — a thin pass-through proxy for `/api/v1/auth` and `/api/v1/users`, with 503 on a refused upstream and 504 on a hung one, both verified against a live service. Auth is deliberately not enforced at the gateway; each service validates its own tokens.

- **e2e suite** — 14 specs in `api-gateway-e2e` walk register → login → refresh through the gateway, covering rotation/replay-revocation, logout, RBAC and the gateway's own behaviour. The target starts all three services itself, so CI runs it unattended.

**Exit criteria met:** E2E steps 1–2 from the brief pass end-to-end against real Postgres and Redis.

- `auth-service`: phone+OTP flow (OTP in Redis, 5min TTL, rate-limited per `rate_limit:otp:{phone}`), JWT access tokens, refresh-token rotation (`session:{userId}` in Redis, 30d TTL), password hashing via bcrypt where applicable, admin login (separate credential path using `admin_users`).
- `user-service`: profile CRUD, device-token (`fcm_token`) registration, timezone/call-window/notification-preference management.
- `libs/shared`: `JwtAuthGuard`, `RolesGuard` (`user`/`admin`/`super_admin`), request-scoped user context decorator.
- `api-gateway`: routes `/api/v1/auth/*`, `/api/v1/users/*` through to the two services; owns no business logic, just routing + the shared guards.
- Rate limiting: login attempts and OTP requests throttled (Redis-backed).
- Tests: unit tests for OTP issuance/verification/expiry, JWT issuance/refresh rotation, guard behavior; e2e for register → login → refresh.

**Exit criteria:** E2E steps 1–2 from the brief's flow (register, login) pass end-to-end against real Postgres/Redis.

## Phase 3 — Goals + Habits ✅ DONE

Both services are implemented behind the gateway, with 59 unit tests and 29 e2e
specs. Decisions worth recording:

- **`completed` is a terminal goal status.** Reopening one would corrupt
  completion-rate and streak analytics. `abandoned` is reversible, which
  distorts nothing. Transitions live in one table, not scattered conditionals.
- **Status is not settable through `PATCH`** — only the dedicated transition
  routes, so the rules cannot be bypassed.
- **`customDays` is rejected, not ignored, on non-custom frequencies.** Storing
  days alongside `daily` would give the scheduler two contradictory sources of
  truth. On update the pair is validated against the *resulting* state.
- **Sort fields are an allow-list** mapped server-side to columns, so no client
  value reaches a column name.
- Habits cannot be attached to a completed goal, and cannot be moved between
  goals (it would orphan activity history from the goal it was recorded against).

A build defect surfaced here and was fixed at the cause: Nx's swc-loader rule
carries no `jsc.target`, so app code was silently compiled to ES5 while `libs/*`
stayed ES2022 classes, breaking any app class that extends a lib class. See
`packages/webpack-tools/swc-target-plugin.js`.

### Original scope

- `goal-service`: CRUD, `call_priority` auto-derived from `category` via the centralized priority map in `libs/shared` (Addiction=1 → Exam=2 → Sports=3 → Fitness=4 → General=5), status transitions (active/paused/completed/abandoned), ownership enforcement (a user can only touch their own goals).
- `habit-service`: CRUD scoped to a goal, `frequency`/`custom_days`/`scheduled_time`/`reminder_offset_mins` validation (e.g. `custom_days` required and non-empty iff `frequency = 'custom'`).
- Cross-user access denial tested explicitly (not just assumed).
- Tests: unit (validation rules, priority derivation), integration (API → DB, ownership checks).

**Exit criteria:** E2E steps 3–4 (create goal, create habit) pass.

## Phase 4 — Activity Logging + Streaks ✅ DONE

Streak engine is a pure module (43 tests) that **recomputes from activity rows**
rather than incrementing counters — incremental updates drift on any backdate,
undo or replay, and the drift is undetectable. Calendar maths is string-based
(`YYYY-MM-DD`) so a UTC instant can never land on the wrong local day.
`skipped` is neutral for streaks; an open deadline is not yet a failure.

### Original scope

- `habit-service` (or a clearly-owned sub-module of it — no new app needed): "complete habit today" endpoint writes `activity_logs` respecting `UNIQUE(habit_id, scheduled_date)` — a double-tap or duplicate request must be idempotent (upsert or conflict-safe), not a 500. Updates `current_streak`/`longest_streak`/`total_completions` transactionally alongside the log write.
- Streak logic: consecutive-day calculation respecting `frequency`/`custom_days` (a `weekdays` habit's streak isn't broken by a Saturday), reset to 0 on a missed scheduled day.
- Publish `habit.completed` on the event bus (consumed later by analytics in Phase 12, harmless no-op consumer until then).
- Tests: unit (streak math across frequency types, especially edge cases: timezone midnight rollover, custom-day gaps), integration (duplicate-completion idempotency under concurrent requests).

**Exit criteria:** E2E steps 5–6 (complete habit, verify streak) pass.

## Phase 5 — Scheduler + Missed-Habit Detection ✅ DONE

Idempotency is anchored in Postgres (`INSERT ... ON CONFLICT DO NOTHING` on
`activity_logs`), not Redis — a Redis-only guard would re-fire everything after
a cache flush. Redis holds only the tick lock and a publish-recovery marker.
Each sweep also re-examines the previous local day, so a deadline missed while
the scheduler was down across midnight is still detected.

### Original scope

- `scheduler-service`: cron evaluation (per-user timezone-aware) of each active habit's `scheduled_time` + `reminder_offset_mins` window; when the deadline passes with no matching `activity_logs` row for that date, mark `missed` and publish `habit.missed`.
- Idempotency: `missed_fired:{habitId}:{date}` Redis key (documented TTL 24h) checked-and-set atomically before publishing, so a scheduler restart or duplicate cron tick cannot double-publish. This is the mechanism that satisfies the brief's explicit "scheduler restart must not generate duplicate missed events" requirement — treat it as a hard exit criterion, not a nice-to-have.
- Reminder publishing (`reminder.trigger` → notification-service) ahead of the deadline, separate from the missed-detection path.
- Tests: unit (deadline/window math, timezone correctness), integration (restart simulation — kill and restart the scheduler mid-run, assert no duplicate `habit.missed` publish), failure test (Redis unavailable during the idempotency check — must fail safe, not double-fire).

**Exit criteria:** E2E steps 7–8 (miss habit, verify missed event) pass; scheduler-restart duplicate test passes.

## Phase 6 — RabbitMQ Accountability Engine ✅ DONE

See `docs/EVENT_ARCHITECTURE.md`. The motivation engine recommends; the policy
gate authorizes, and can only downgrade — never escalate. Three independent
idempotency layers. Malformed messages are dead-lettered immediately rather
than retried. Verified live: no call is placed for a user who never consented.

### Original scope

- Finalize and document exchange/queue/routing-key topology in `docs/EVENT_ARCHITECTURE.md` (from the docx's §3/§7.4/§14.1, resolved per the audit's conflict-resolution note on `habit.missed`).
- DLQs for every queue that can fail terminally (`habit.missed.dlq`, `call.trigger.dlq`, `notification.push.dlq`, `notification.whatsapp.dlq`, plus adding the two the docx left out: `notification.sms.dlq`, and a policy decision for `reminder.trigger`/`analytics.events` — these are lower-stakes and can retry-then-drop rather than DLQ, documented explicitly rather than left silent).
- Retry strategy: bounded retry count with backoff before DLQ; malformed messages must not crash a worker (catch, log, DLQ — never let one bad message take down the consumer).
- `call-engine`: consumes `habit.missed`, applies the full eligibility gate order from the audit (§4), decides call vs. fallback, publishes `call.trigger` or a notification-fallback event; owns the `CallProvider` interface and a `MockCallProvider`/local-dev provider (no real Exotel calls without credentials).
- Idempotency at the consumer level too (not just the publisher): a redelivered `habit.missed` must not trigger two calls — use `call_logs` existence-check or a Redis dedup key keyed on `(habitId, scheduledDate)`.
- Tests: integration (publish → consumer side effect), failure tests (RabbitMQ unavailable at publish time, malformed message on the queue, duplicate delivery).

**Exit criteria:** E2E step 9 (accountability decision recorded) passes; duplicate-message and malformed-message failure tests pass.

## Phase 7 — Notifications ✅ DONE

Provider abstraction with mocks for every channel, an FCM adapter gated behind
real credentials, template rendering with a safe fallback, and per-channel
consumers with retry/DLQ. Which implementation backs each channel is decided in
one factory from the credentials present, and logged loudly at startup — a
mocked provider says so.

### Original scope

- `notification-service`: provider abstraction (`NotificationProvider` per channel — push/WhatsApp/SMS/email), each with a mock/local-dev implementation; template rendering from `notification_templates` (already seeded); dispatch on `notification.push`/`notification.whatsapp`/`notification.sms` events; writes `notification_logs` with provider message ID, retries on transient failure, never re-sends on redelivery of the same event (idempotency key).
- Respect `notification_preferences` (channel opt-outs, quiet hours) before sending.

**Exit criteria:** E2E step 10 (notification workflow) passes for the push/WhatsApp fallback path.

## Phase 8 — Call Engine (provider integration layer) ✅ DONE

`MockCallProvider` places no call and returns `mock-call-…`, never `ANSWERED` —
a call this process did not place cannot be known to have been answered.
`ExotelCallProvider` is written to the documented API but has never reached
Exotel; no account was available. Eligibility is **re-checked at dispatch**
against the live row, since decision and dispatch are separated by a queue and
consent can be withdrawn in between. The status webhook is guarded by a
constant-time secret comparison, and an unknown call id is ignored rather than
inserted.

### Original scope

- `ExotelCallProvider` implementing `CallProvider`, gated behind real credentials (`.env`); `MockCallProvider` remains the default for local dev/CI.
- Exotel status-webhook endpoint updates `call_logs.status`; on missed/failed/busy, publishes the WhatsApp/push fallback event (closing the loop documented in the audit's eligibility gate order).
- Daily call-count enforcement via the documented Redis rate-limit key, re-verified at call time (not just at decision time) to close any race between decision and dispatch.

**Exit criteria:** E2E step 10 extended to the full call → fallback path using the mock provider; webhook handler tested with recorded/fixture payloads.

## Phase 9 — Subscriptions / Payment Abstraction

- `user-service` (or a clearly-scoped module within it — the docx doesn't warrant a 10th service for this): `PaymentProvider` interface, mock implementation, subscription lifecycle (`trial`/`active`/`cancelled`/`expired`), gates call-engine's "premium/enterprise only" eligibility check from Phase 6 against real subscription state instead of a stub.
- Webhook handlers for provider payment events, abstracted the same way as the call provider.

**Exit criteria:** subscription state correctly gates call eligibility end-to-end.

## Phase 10 — React Native Mobile App (`apps/mobile`)

- Scaffold via `@nx/react-native` (or Expo inside Nx — decide at implementation time based on current `@nx/react-native` generator maturity; either preserves the monorepo, so this is a low-stakes call deferred to when the generator is actually run).
- Design system first (typography/spacing/radius/color/elevation tokens, light+dark), then screens per the audit's confirmed screen list (auth → onboarding → home → goals → habits → progress → accountability → settings).
- API integration against the gateway, with loading/empty/error states for every data-fetching screen from day one (not bolted on later).
- Dark mode across all screens, contrast-checked.

**Exit criteria:** app builds/typechecks; golden path (login → onboarding → complete a habit → see streak update) walked manually in a simulator/device and screenshotted.

## Phase 11 — Angular Admin (`apps/admin`)

- Scaffold via `@nx/angular`. Modules per the audit's confirmed list (auth, dashboard, users, user detail w/ timeline, goals, habits, calls, notifications, subscriptions, analytics, settings, audit logs).
- Paginated/filtered tables everywhere (AG Grid or Angular Material table) — never load unbounded datasets.
- User-detail timeline view (registration → goals → habits → completions/misses → interventions → calls → notifications → subscription changes) as specified.

**Exit criteria:** admin builds; login → dashboard → user detail → intervention history walked manually.

## Phase 12 — Analytics

- `analytics-service`: consumes the domain events (`habit.completed`, `habit.missed`, `call.*`, `notification.sent`, `subscription.*`, `user.registered`) into `analytics_events`; aggregation endpoints backing the admin dashboard KPIs (completion rate, missed ratio, calls today, conversion, churn) and the mobile app's progress screens.

**Exit criteria:** admin dashboard KPIs and mobile progress screens are backed by real aggregated data, not mocks.

## Phase 13 — AI-Ready Motivation Architecture

- `RuleBasedMotivationEngine` implementing the `MotivationEngine` interface defined in Phase 1 — deterministic tone/channel/message selection from completion history, streak, category, time of day. Returns the `MotivationDecision` shape (message, tone, recommendedChannel, confidence, reasonCodes) from the brief.
- Policy-engine validation layer that call-engine/notification-service already apply (consent, limits, quiet hours) is proven to also gate this engine's output — i.e. confirm the existing Phase 6/7 policy checks sit _between_ the motivation engine and dispatch, not that a new gate needs inventing.
- Explicitly do not implement `AIMotivationEngine` yet (no requirement forces it) — the interface and one working rule-based implementation is the deliverable; swapping in an AI-backed implementation later requires zero changes to call-engine or notification-service.

**Exit criteria:** call-engine/notification-service consume `MotivationEngine` only through the interface (verified by a quick grep — no concrete class references outside the DI wiring).

## Phase 14 — Testing + Security Hardening Pass

- Fill any gaps left by the per-phase tests above: the full failure-testing matrix from the brief (DB/Redis/RabbitMQ unavailable, provider timeout/failure, duplicate event, worker/scheduler/API restart, malformed message, expired JWT/OTP).
- Security pass: confirm rate limiting, RBAC, CORS, secure headers, no sensitive data in logs (OTP/password/JWT/secrets), account deletion (soft-delete where required by FK/audit constraints).
- Full E2E suite from the brief's 11-step flow run together, not just per-phase in isolation.

## Phase 15 — Performance + Deployment Readiness

- N+1 query audit across all services now that real queries exist.
- Confirm all provider calls (Exotel, FCM, WhatsApp, payment) are dispatched from workers/queue consumers, never synchronously inside a request handler.
- Docker: production Dockerfiles per service if not already covered by Nx's webpack build output; health-check endpoints; graceful shutdown (drain in-flight RabbitMQ messages, close DB pool) on SIGTERM.
- `docs/DEPLOYMENT.md` written against what's actually implemented.

---

## Documentation Deliverables (written alongside the phase that makes them true, not upfront)

| Doc                                | Written during                                             |
| ---------------------------------- | ---------------------------------------------------------- |
| `ARCHITECTURE_AUDIT.md`            | Phase 0 ✅                                                 |
| `IMPLEMENTATION_PLAN.md`           | Phase 0 ✅ (this file)                                     |
| `DATABASE_AUDIT.md`, `DATABASE.md` | Phase 1                                                    |
| `ARCHITECTURE.md`                  | Phase 1, updated through Phase 9                           |
| `EVENT_ARCHITECTURE.md`            | Phase 6                                                    |
| `ACCOUNTABILITY_ENGINE.md`         | Phase 6/8                                                  |
| `API.md`                           | Phase 2 onward, incrementally — started ✅ (auth + health) |
| `AI_ARCHITECTURE.md`               | Phase 13                                                   |
| `MOBILE.md`                        | Phase 10                                                   |
| `ADMIN.md`                         | Phase 11                                                   |
| `SECURITY.md`                      | Phase 14                                                   |
| `TESTING.md`                       | Phase 14                                                   |
| `DEPLOYMENT.md`                    | Phase 15                                                   |

## How "done" is judged (per phase, and overall)

A phase is not done because code compiles. It's done when: the exit criteria above are met, tests for that phase pass, CI (`nx run-many -t lint test build typecheck e2e-ci`) is green, and the relevant doc is updated to match reality. The project overall is not declared complete until every item in the brief's own §40 completion checklist is true — that checklist is not repeated here since it's already explicit in the brief.

## Repository location

The project was consolidated into `/Users/sasha97/Documents/TRACKER/motivation-platform` on 2026-08-30, by fast-forwarding it from the previously-active copy at `own project/motivational` — so full history is preserved and that copy is now retired (left in place, untouched, as a backup).

Two things did not travel with the git history and were handled manually:

- `.env` is gitignored. It was copied across; the pre-existing one is kept as `.env.pre-migration.bak`. It holds placeholders only, identical to `.env.example`.
- The compose project name differs between the two copies, so this repo's Postgres volume is `motivation-platform_postgres_data`. It still held a stale Jun-2026 schema that had been applied by running `schema.sql` directly, leaving an empty `migrations` table — migrations failed with `type "user_plan" already exists`. Resolved by dumping it to scratch, then `DROP SCHEMA public CASCADE` followed by `migration:run` and `seed`.

## Immediate next step

Phase 9 (Subscriptions + payment abstraction), then the frontends.

Neither carries product ambiguity — the schema and the auth contracts already settle it — so they proceed without further check-ins. Where a later phase hits a genuine ambiguity not already resolved in the audit, it'll be flagged inline with a recommendation rather than blocking.
