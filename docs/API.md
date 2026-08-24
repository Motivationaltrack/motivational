# MAP — API Reference

Documents endpoints that are **implemented and verified**, not planned ones. Grows one phase at a time; see `docs/IMPLEMENTATION_PLAN.md` for what is still to come.

Currently implemented: **auth-service** (Phase 2) and the per-service health probe.

---

## Conventions

### Base path

Every service mounts under `/api/v1`. In local development services are reached directly (auth-service on `:3001`); once api-gateway is implemented (Phase 2's routing task) clients address the gateway instead and the paths below are unchanged.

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

Local dev credentials come from `npm run seed` (`admin@motivation.local`, password from `SEED_ADMIN_PASSWORD`, default `dev-admin-password`).

### `POST /api/v1/auth/admin/logout`

Requires `Authorization` **and** a role of `admin` or `super_admin`. Returns 204. A valid end-user token gets 403.

---

## Error codes

`error.code` is the HTTP status name — `BAD_REQUEST`, `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `TOO_MANY_REQUESTS`, `INTERNAL_SERVER_ERROR`. `error.message` is safe to surface to users. Unexpected errors are logged with a stack trace server-side but return a generic message, so internals are never leaked to the client.

---

## Not yet implemented

Users, goals, habits, activity logging, streaks, notifications, calls, subscriptions, analytics and the api-gateway routes have no endpoints yet. This file gets a section per phase as each lands.
