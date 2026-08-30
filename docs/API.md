# MAP — API Reference

Documents endpoints that are **implemented and verified**, not planned ones. Grows one phase at a time; see `docs/IMPLEMENTATION_PLAN.md` for what is still to come.

Currently implemented: **api-gateway**, **auth-service** and **user-service** (Phase 2), **goal-service** and **habit-service** (Phase 3), plus the per-service health probe.

---

## Conventions

### Base path

Every service mounts under `/api/v1`. **Clients address the gateway on `:3000`**, which forwards each prefix to the service that owns it; the paths below are identical either way. Services also remain individually reachable in local development (auth-service `:3001`, user-service `:3002`), which is what the per-service Swagger pages document.

| Prefix           | Service        | Direct port |
| ---------------- | -------------- | ----------- |
| `/api/v1/auth`   | auth-service   | 3001        |
| `/api/v1/users`  | user-service   | 3002        |
| `/api/v1/goals`  | goal-service   | 3003        |
| `/api/v1/habits` | habit-service  | 3004        |

The gateway forwards method, path, query, headers and body unchanged and streams the response straight back — it never re-envelopes a response or validates a DTO. It does **not** enforce authentication: each service validates its own tokens, so a service is safe even if reached without passing through the gateway.

Two failures originate at the gateway rather than a service:

| Condition                                  | Status | `error.code`          |
| ------------------------------------------ | ------ | --------------------- |
| Upstream refused the connection            | 503    | `SERVICE_UNAVAILABLE` |
| Upstream accepted but did not respond (25s) | 504    | `GATEWAY_TIMEOUT`     |

Interactive Swagger for a running service: `http://localhost:<port>/api/docs`.

### Response envelope

Every endpoint returns the same shape, applied globally by `ResponseInterceptor` and `AllExceptionsFilter` in `@org/shared`.

Success:

```json
{ "success": true, "data": { }, "requestId": "10509338-f831-4e9a-9210-e5717c94197a" }
```

Failure:

```json
{
  "success": false,
  "error": { "code": "BAD_REQUEST", "message": "Incorrect OTP." },
  "requestId": "79799b32-a311-45df-a725-9274cbea5f52"
}
```

`requestId` is the correlation ID — it is generated per request (or taken from an inbound `x-correlation-id`), attached to every structured log line for that request, and returned here so a user-reported failure can be traced to its logs.

Health endpoints opt out of the envelope via `@RawResponse()` so external probes get a plain body.

### Validation

Global `ValidationPipe` runs with `whitelist` and `forbidNonWhitelisted`, so an unknown property is a 400 (`"property evil should not exist"`) rather than being silently dropped.

### Authentication

Protected endpoints take `Authorization: Bearer <accessToken>`. Absent or invalid tokens give 401; a valid token whose role is insufficient gives 403.

---

## Health

### `GET /api/v1/health`

Unauthenticated. Present on every bootstrapped service. Returns raw JSON (no envelope).

```json
{
  "status": "ok",
  "service": "auth-service",
  "database": { "connected": true },
  "redis": { "connected": true }
}
```

`status` is `degraded` when Postgres or Redis is unreachable. The endpoint still answers 200 while degraded — it reports dependency state rather than failing, so a load balancer can distinguish "process is up but Redis is down" from "process is gone". user-service additionally returns a `tableCounts` map covering every entity.

**On the gateway** the same path reports reachability of each routed service instead, since the gateway holds no database or queue of its own:

```json
{
  "status": "ok",
  "service": "api-gateway",
  "upstreams": [
    { "name": "auth-service", "prefix": "/api/v1/auth", "reachable": true, "status": 200 },
    { "name": "user-service", "prefix": "/api/v1/users", "reachable": true, "status": 200 }
  ]
}
```

---

## Authentication

Login is phone + OTP. There is no password for end users; passwords exist only for back-office admins.

### `POST /api/v1/auth/otp/request`

Sends a 6-digit code to the phone. Unauthenticated.

```json
{ "phone": "+919810000001" }
```

`phone` must match `/^\+?[1-9]\d{7,14}$/`.

Returns `{}` — deliberately empty, so the code is only ever available out of band. When `OTP_MOCK_MODE=true` and `NODE_ENV` is not `production`, the response instead carries `{ "mockOtp": "817726" }` for local development and e2e tests.

The code lives in Redis for **5 minutes**. A phone may request at most **3 codes per 10 minutes**; beyond that the endpoint returns 429 (`"Too many OTP requests. Try again later."`). Requesting a new code resets that phone's wrong-attempt counter.

### `POST /api/v1/auth/otp/verify`

Verifies the code and returns tokens. Handles both login and first-time registration. Unauthenticated.

```json
{ "phone": "+919810000001", "otp": "817726", "name": "Aisha Sharma" }
```

`name` (2–255 chars) is required **only** when the phone has no account yet; it is ignored for an existing one.

```json
{
  "accessToken": "eyJhbGciOi...",
  "refreshToken": "eyJhbGciOi...",
  "expiresIn": 900,
  "userId": "58919d32-7127-4bb6-b30b-5a652eb22bf3",
  "isNewUser": true
}
```

`expiresIn` is the access token's lifetime in seconds. `isNewUser` tells the client whether to route into onboarding.

Behavior worth knowing:

- **The code is validated before the account is looked up**, so the response cannot be used to discover which phone numbers are registered.
- **The code is consumed only once every other check passes.** A verify that fails for a missing `name` leaves the code usable, so the client can re-submit with the name instead of making the user wait for a new code.
- Codes are single-use — replaying a consumed one gives `"OTP expired or not found."`
- After **5 wrong attempts** the code is invalidated and a new one must be requested (429).
- A deactivated account is refused, and its code is not consumed.

| Status | Cause |
|---|---|
| 400 | Wrong code, expired/unknown code, missing `name` on registration, deactivated account |
| 429 | Wrong-attempt cap exceeded |

### `POST /api/v1/auth/refresh`

Exchanges a refresh token for a new pair. Unauthenticated (the refresh token is the credential).

```json
{ "refreshToken": "eyJhbGciOi..." }
```

Returns the same body as `otp/verify`, with `isNewUser: false`.

Refresh tokens **rotate**: each refresh issues a new one and invalidates the previous. Only the newest token per session is accepted — its `jti` is what Redis holds.

Replaying an already-rotated token is treated as evidence of capture and **revokes the entire session**: that response is a 401, and the legitimate holder's current token stops working too, forcing a fresh login. This is deliberate — the alternative leaves an attacker with a working token.

The role in the new access token is re-read from the database rather than copied from the old token, so a role change or deactivation takes effect on the next refresh.

| Status | Cause |
|---|---|
| 401 | Invalid/expired signature, an access token passed as a refresh token, a rotated-out or replayed token, a logged-out session |

### `POST /api/v1/auth/logout`

Requires `Authorization`. Revokes the session, invalidating its refresh token. Returns **204**.

The access token remains valid until it expires (it is stateless by design); the short lifetime is what bounds the window.

### `GET /api/v1/auth/me`

Requires `Authorization`. Returns the identity encoded in the access token — no database read.

```json
{ "id": "58919d32-7127-4bb6-b30b-5a652eb22bf3", "role": "user" }
```

Full profile reads belong to user-service. 401 without a valid token.

---

## Admin authentication

Back-office accounts live in `admin_users`, separate from end users, with their own Redis session key and a shorter **8-hour** session (users get 30 days).

### `POST /api/v1/auth/admin/login`

```json
{ "email": "admin@motivation.local", "password": "dev-admin-password" }
```

Returns the same token body as `otp/verify`. `role` in the access token is `admin` or `super_admin`. Records `last_login_at`.

Unknown emails are compared against a dummy hash so response time does not reveal which addresses are registered, and both cases return the same `"Invalid credentials"` 401. A deactivated admin gets the same response.

**Rate limited: 5 failed attempts per email per 15 minutes**, then 429 until the window expires — including for the correct password, so a lockout cannot be probed around. The check runs ahead of the account lookup and the bcrypt compare, so a locked account cannot be used to burn CPU either. Only a successful login clears the counter; otherwise an attacker holding one valid account could reset another's lockout by interleaving logins.

Local dev credentials come from `npm run seed` (`admin@motivation.local`, password from `SEED_ADMIN_PASSWORD`, default `dev-admin-password`).

### `POST /api/v1/auth/admin/logout`

Requires `Authorization` **and** a role of `admin` or `super_admin`. Returns 204. A valid end-user token gets 403.

---

## Users

All routes require `Authorization: Bearer <accessToken>` and are scoped to the caller's own account. There is **no user-id path parameter** anywhere in this section — the subject is always the token's owner, so one user cannot address another's data. Cross-user reads belong to the admin API (Phase 11).

### `GET /api/v1/users/me`

The caller's profile: `id`, `phone`, `email`, `name`, `plan`, `role`, `whatsappNumber`, `timezone`, `isActive`, `createdAt`.

The response is assembled field by field rather than serialized from the entity, so a column added to `users` later cannot leak into the API just by existing. `passwordHash` is never present.

### `PATCH /api/v1/users/me`

```json
{ "name": "Aisha Sharma", "email": "aisha@example.com", "timezone": "Asia/Kolkata", "whatsappNumber": "+919810000001" }
```

Every field optional. `timezone` is validated against the runtime's ICU database, not a regex — a well-formed but unknown zone like `Foo/Bar` is a 400 here rather than an exception inside the scheduler later. A duplicate email returns 409 (uniqueness is enforced over live rows only).

### `DELETE /api/v1/users/me`

Soft-deletes the account, deactivates its push tokens and revokes the Redis session. Returns 204.

Soft rather than hard deletion because `activity_logs`, `call_logs` and `audit_logs` must outlive the account. The phone and email uniqueness indexes cover live rows only, so **the phone is immediately free for re-registration**. A token issued before deletion resolves to 404, not 500.

### `GET` / `PUT /api/v1/users/me/call-settings`

```json
{ "callOptIn": true, "callWindowStart": "08:00", "callWindowEnd": "20:00", "maxCallsPerDay": 2 }
```

Returns `callOptIn`, `callOptInAt`, `callWindowStart`, `callWindowEnd`, `maxCallsPerDay`, `timezone`.

- Toggling `callOptIn` stamps `callOptInAt`, or clears it on opt-out. This is the consent record the call engine's eligibility gate reads; nothing else writes it. Re-sending the same value does not re-stamp it.
- The call window **may not wrap midnight** (400). A wrapping window would authorize 03:00 accountability calls, against the product's "correct behaviour, never harass" position. Quiet hours, below, may wrap.
- `maxCallsPerDay` is capped at 10 regardless of plan.
- Times accept `HH:MM` or `HH:MM:SS` and are returned as `HH:MM:SS`. A partial update is validated against the stored value of the other half.

### `GET` / `PUT /api/v1/users/me/notification-preferences`

```json
{ "pushEnabled": true, "whatsappEnabled": false, "smsEnabled": false, "quietHoursStart": "22:00", "quietHoursEnd": "07:00" }
```

The row is created lazily with defaults on first read. Quiet hours **may** wrap midnight (22:00–07:00 is the normal case). Both halves must be set together or both cleared with `null` — half a window is a 400, since the notification policy would have no window to test.

### `GET /api/v1/users/me/device-tokens`

The caller's registered push devices. **Only the last 4 characters of each token are returned** (`tokenSuffix`) — the token is a delivery credential and appears in no response, log or audit entry.

### `POST /api/v1/users/me/device-tokens`

```json
{ "token": "fcm-token-abc123", "platform": "android", "deviceId": "pixel-8-a1b2c3" }
```

`platform` is `ios` | `android` | `web`. Idempotent: `device_tokens.token` is globally unique, so re-registering the same token updates that row rather than duplicating, reactivates one previously marked invalid, and reassigns a device handed to a different user.

### `DELETE /api/v1/users/me/device-tokens/:id`

Deactivates one device (single-device logout). Returns 204, and 404 if the token is not the caller's — one user cannot unregister another's device. Idempotent: repeat deletes return 204 without emitting a second audit entry.

---

## Listing conventions

Every list endpoint shares one query contract and returns a paginated envelope.

| Param       | Default | Notes                                                |
| ----------- | ------- | ---------------------------------------------------- |
| `page`      | 1       |                                                      |
| `limit`     | 20      | Capped at 100 — an unbounded page cannot be requested |
| `sortBy`    | varies  | Allow-listed property name only                      |
| `sortOrder` | varies  | `ASC` or `DESC`                                      |

`sortBy` is matched against a server-side allow-list and mapped to a column, so
no client-supplied value ever reaches a column name. Anything outside the list
is a 400, not a silently-ignored parameter.

```json
{
  "success": true,
  "data": [],
  "meta": { "page": 1, "limit": 20, "total": 45, "totalPages": 3 },
  "requestId": "…"
}
```

---

## Goals

All routes require a bearer token. A goal is resolved by id **and** the caller's
user id, so another user's goal is a 404 rather than a 403 — the API never
confirms that someone else's goal id exists.

### `POST /api/v1/goals`

```json
{ "title": "Crack UPSC 2027", "category": "exam", "targetDate": "2027-06-01" }
```

`category` is one of `exam`, `fitness`, `addiction`, `habit`, `sports`. The goal
starts `active`, and `targetDate` may not be in the past (today is allowed).

**`callPriority` is derived from the category, never supplied.** It drives
accountability priority and is re-derived whenever the category changes:

| Category   | Priority |
| ---------- | -------- |
| addiction  | 1        |
| exam       | 2        |
| sports     | 3        |
| fitness    | 4        |
| habit      | 5        |

### `GET /api/v1/goals`

Paginated. Filters: `status`, `category`, `includeArchived`. Sort fields:
`createdAt` (default), `targetDate`, `callPriority`, `title`.

### `GET` / `PATCH /api/v1/goals/:id`

`PATCH` accepts `title`, `description`, `category`, `targetDate`. **`status` is
deliberately not settable here** — it moves through the transition routes below,
which enforce the legal moves.

### `POST /api/v1/goals/:id/{pause|resume|complete|abandon}`

| From        | May move to                          |
| ----------- | ------------------------------------ |
| `active`    | `paused`, `completed`, `abandoned`   |
| `paused`    | `active`, `completed`, `abandoned`   |
| `completed` | — (terminal)                         |
| `abandoned` | `active`                             |

`completed` is terminal because reopening a goal would corrupt completion-rate
and streak analytics. `abandoned` is reversible via `resume` — returning to a
goal you gave up on distorts nothing. An illegal move is a 400; re-applying the
current status is a no-op, so a retried request is safe.

### `DELETE /api/v1/goals/:id`

Archives the goal (soft delete), returning 204. Habits and activity history are
preserved, and the goal is still visible via `?includeArchived=true`.

---

## Habits

### `POST /api/v1/habits`

```json
{
  "goalId": "…",
  "title": "Study 4 hours",
  "frequency": "custom",
  "customDays": [1, 3, 5],
  "scheduledTime": "06:00",
  "reminderOffsetMins": 30
}
```

The goal must be the caller's, and must not be `completed` — adding a habit to a
finished goal would create work that can be missed against something already
done.

`frequency` is `daily` | `weekdays` | `weekends` | `custom`. **`customDays` is
required and non-empty when frequency is `custom`, and rejected otherwise** —
storing days alongside `daily` would leave the scheduler two contradictory
sources of truth, so it is a 400 rather than silently dropped. Days are
`0=Sunday..6=Saturday` and are stored sorted.

`scheduledTime` accepts `HH:MM` or `HH:MM:SS` and is returned as `HH:MM:SS`.
`reminderOffsetMins` is capped at 1440 (24h); beyond that the reminder would
land on the previous day.

### `GET /api/v1/habits`

Paginated. Filters: `goalId`, `isActive`, `includeArchived`. Sort fields:
`scheduledTime` (default), `createdAt`, `title`, `currentStreak`. Filtering by a
goal that is not the caller's is a 404.

### `PATCH /api/v1/habits/:id`

Frequency and `customDays` are validated together against the **resulting**
state, so changing one without the other cannot leave an inconsistent pair.
Switching away from `custom` clears the days rather than failing on values the
caller never restated; supplying days explicitly alongside a non-custom
frequency is still a 400.

`isActive: false` pauses tracking (the habit is not scheduled and cannot be
missed) without archiving it. `goalId` is not updatable — moving a habit between
goals would orphan its activity history from the goal it was recorded against.

### `DELETE /api/v1/habits/:id`

Archives the habit (soft delete), returning 204. Activity history is preserved.

---

## Error codes

`error.code` is the HTTP status name — `BAD_REQUEST`, `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `TOO_MANY_REQUESTS`, `INTERNAL_SERVER_ERROR` — plus `SERVICE_UNAVAILABLE` and `GATEWAY_TIMEOUT` from the gateway. `error.message` is safe to surface to users. Unexpected errors are logged with a stack trace server-side but return a generic message, so internals are never leaked to the client.

---

## Not yet implemented

Activity logging, streaks, notifications, calls, subscriptions and analytics have no endpoints yet. This file gets a section per phase as each lands.
