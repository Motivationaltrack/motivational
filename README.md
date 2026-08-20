# MAP — Motivation & Accountability Platform

A behavior-correction and accountability platform: not a reminder app. When a user
misses a habit, MAP detects it, decides on an intervention (push → WhatsApp → an
automated call, gated by consent/subscription/time-window rules), and records the
outcome so the system gets better at helping that user stay consistent.

Read [`docs/ARCHITECTURE_AUDIT.md`](docs/ARCHITECTURE_AUDIT.md) and
[`docs/IMPLEMENTATION_PLAN.md`](docs/IMPLEMENTATION_PLAN.md) first — they cover what
exists, what's being built next, and the architectural decisions already made.

## Stack

Nx monorepo · NestJS microservices · PostgreSQL (TypeORM) · Redis · RabbitMQ ·
React Native (planned, `apps/mobile`) · Angular admin (planned, `apps/admin`).

Services: `api-gateway`, `auth-service`, `user-service`, `goal-service`,
`habit-service`, `scheduler-service`, `notification-service`, `call-engine`,
`analytics-service`. Shared libs: `libs/database`, `libs/shared`, `libs/rabbitmq`,
`libs/redis`, `libs/logger`.

## Setup

```bash
npm install
cp .env.example .env
npm run dev:infra          # docker compose up -d: postgres, redis, rabbitmq, pgadmin, adminer
npm run migration:run      # applies libs/database/src/lib/migrations (matches schema.sql exactly)
npm run seed                # realistic dev fixtures — safe to re-run, truncates and reseeds
```

`docker-compose.yml` maps Postgres to host port **5434** and Redis to **6380** by
default (not the 5432/6379 standard ports), because those are commonly already
bound by other local projects. Override `POSTGRES_HOST_PORT` / `REDIS_HOST_PORT` in
your `.env` if 5432/6379 are free on your machine and you'd rather use them.

Then serve any service:

```bash
npx nx serve user-service   # http://localhost:3002/api/v1/health
```

## Commands

| Command | Does |
|---|---|
| `npm run dev:infra` / `dev:infra:down` | Start/stop Postgres, Redis, RabbitMQ, pgAdmin, Adminer |
| `npx nx serve <app>` | Run one service in watch mode |
| `npm run build` | `nx run-many -t build` — build all buildable projects |
| `npm run test` | `nx run-many -t test` — unit tests |
| `npm run lint` | `nx run-many -t lint` |
| `npm run typecheck` | `nx run-many -t typecheck` |
| `npm run migration:generate` | Diff entities against the DB, generate a new migration |
| `npm run migration:run` / `migration:revert` | Apply/roll back migrations |
| `npm run seed` | Truncate + insert realistic dev fixtures |

Prefer running tasks through `nx` (`nx run`, `nx run-many`, `nx affected`) over
calling underlying tools directly — see `AGENTS.md`/`CLAUDE.md` for the full
Nx-workspace conventions already in place for this repo.

## Database

`schema.sql` (repo root) is the human-readable, directly-runnable source of the
schema (`psql -f schema.sql`). `libs/database/src/lib/migrations/` contains the
same DDL as an executable TypeORM migration — that's what actually runs in
CI/staging/prod. If you change one, change both (see
`docs/ARCHITECTURE_AUDIT.md` §3 for why `schema.sql` is treated as authoritative
where it and the product docs disagree).

## Documentation

All living docs are in [`docs/`](docs/): architecture, database, event topology,
the accountability engine, API conventions, mobile/admin specs, security, testing,
and deployment — each written once the phase that makes it true lands, not upfront.
