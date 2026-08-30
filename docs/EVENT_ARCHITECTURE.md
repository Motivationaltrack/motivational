# MAP — Event Architecture

Documents the messaging topology **as implemented**. Anything not listed here
does not exist yet; planned events live in `docs/IMPLEMENTATION_PLAN.md`.

Names are never hardcoded in a service. Exchanges, queues, DLQs and retry limits
come from `libs/rabbitmq/src/lib/rabbitmq.constants.ts`; routing keys come from
the per-domain modules in `libs/shared/src/lib/events/`.

---

## Envelope

Every message is wrapped by `EventPublisher` in `@org/rabbitmq`:

```json
{
  "eventId": "habit.missed:6f1d0a3e…:2026-03-06",
  "eventType": "habit.missed",
  "publishedAt": "2026-03-06T10:00:00.000Z",
  "correlationId": "d5591298-74d7-4bf6-aefa-87ebfb768450",
  "payload": { }
}
```

`eventId` is the idempotency key. Where a publisher can derive it from the
domain fact — and every publisher here does — it is **deterministic**, so a
republish after a crash carries the *same* id and a consumer that already acted
can recognise the duplicate. `messageId` on the AMQP properties mirrors it.

`correlationId` carries the originating request id across the hop, so one
user action can be followed through the gateway, the service, the broker and
the worker in the logs.

Publishing failures are logged and swallowed, never thrown. A domain action
already committed — a habit marked missed, an activity written — must not be
reported as failed because the broker blinked.

---

## Exchanges

| Exchange              | Type   | Carries                                  |
| --------------------- | ------ | ---------------------------------------- |
| `habit.events`        | topic  | habit lifecycle facts                    |
| `call.events`         | topic  | call requests and outcomes               |
| `notification.events` | topic  | per-channel dispatch requests            |
| `scheduler.events`    | topic  | pre-deadline reminders                   |
| `analytics.events`    | fanout | everything analytics wants to observe    |

---

## Implemented flows

### Missed habit → intervention

```
scheduler-service                     call-engine
      │                                    │
      │  habit.missed                      │
      ├───────► habit.events ──────► habit.missed queue
      │            (topic)                 │
      │                                    ├─ motivation engine  (what to say)
      │                                    ├─ policy gate        (what is allowed)
      │                                    │
      │                                    ├─ call.trigger ──────► call.events
      │                                    ├─ notification.whatsapp ─┐
      │                                    └─ notification.push ─────┴─► notification.events
      │
      └─ reminder.trigger ──► scheduler.events   (pre-deadline, separate path)
```

| Routing key          | Published by       | Consumed by | Queue           |
| -------------------- | ------------------ | ----------- | --------------- |
| `habit.missed`       | scheduler-service  | call-engine | `habit.missed`  |
| `reminder.trigger`   | scheduler-service  | *(Phase 7)* | —               |
| `call.trigger`       | call-engine        | *(Phase 8)* | `call.trigger`  |
| `notification.push`  | call-engine        | *(Phase 7)* | —               |
| `notification.whatsapp` | call-engine     | *(Phase 7)* | —               |

A routing key with no bound consumer is discarded by the exchange. That is
deliberate for now — the decision path is complete and independently
verifiable, and the delivery workers bind their queues when they land.

---

## Idempotency

Duplicates are prevented at **three** independent layers, because they fail
differently.

### 1. Publisher — Postgres

`scheduler-service` claims a missed habit with
`INSERT ... ON CONFLICT DO NOTHING` against `activity_logs`, whose
`UNIQUE(habit_id, scheduled_date)` makes exactly one caller the winner. This
holds across concurrent instances, restarts, **and a Redis flush**.

A Redis-only guard would silently re-fire every missed event if the cache were
cleared — the precise failure the "restart must not duplicate missed events"
requirement exists to prevent.

### 2. Publisher — recovery marker

The DB claim cannot cover a crash *between* the row write and the publish. A
Redis marker (`missed_fired:{habitId}:{date}`) is set after a successful
publish; a later sweep that finds a claimed row with no marker republishes it
under the same deterministic `eventId`.

If Redis is unreadable, the code assumes the event *was* published. Under-
notifying is the safer failure for this product than phoning someone twice.

### 3. Consumer — intervention claim

`call-engine` takes a Redis claim on `(habitId, localDate)` **before**
dispatching. A redelivered message finds it taken and stops.

The claim is deliberately taken before dispatch, not after: a crash in between
loses one intervention, whereas the reverse order risks a second phone call.

The claim is *released* when the policy permits nothing, so a later miss the
same day is still free to try — the per-habit daily cap is what bounds volume.

---

## Retries and dead-lettering

| Setting               | Value | Source                     |
| --------------------- | ----- | -------------------------- |
| `MAX_RETRY_ATTEMPTS`  | 5     | `rabbitmq.constants.ts`    |
| `RETRY_BASE_DELAY_MS` | 2000  | `rabbitmq.constants.ts`    |

Consumers classify failures rather than blanket-retrying:

- **Malformed message** → dead-lettered immediately, never retried. A payload
  that does not parse will not parse on the fifth attempt, and retrying blocks
  everything queued behind it.
- **Transient failure** (database down, Redis unreachable) → `Nack(requeue)`
  until `MAX_RETRY_ATTEMPTS`, then dead-lettered.
- **Absent subject** (user deleted, goal archived between publish and consume)
  → acknowledged, not retried. Nothing to do, and not an error.

Dead-letter queues are declared centrally in `RabbitmqModule`, not at a
consumer: a DLQ has no consumer by definition, so nothing else would declare
it — and a message dead-lettered to a queue that does not exist is silently
dropped by the default exchange, which is the one outcome a DLQ exists to
prevent.

| Queue                    | Dead-letter queue            |
| ------------------------ | ---------------------------- |
| `habit.missed`           | `habit.missed.dlq`           |
| `call.trigger`           | `call.trigger.dlq`           |
| `notification.push`      | `notification.push.dlq`      |
| `notification.whatsapp`  | `notification.whatsapp.dlq`  |
| `notification.sms`       | `notification.sms.dlq`       |

`reminder.trigger` and `analytics.events` have no DLQ by decision, not
oversight: a lost reminder or analytics row is a far smaller harm than the
operational weight of a queue nobody drains.

---

## The decision path

`habit.missed` does **not** map to an intervention directly. Two separate
components run in order, and the separation is the point:

1. **`MotivationEngine`** — decides *what to say and how*. Returns a message,
   tone, `recommendedChannel`, confidence and reason codes. Currently
   `RuleBasedMotivationEngine` (deterministic); injected via the
   `MOTIVATION_ENGINE` token so an AI-backed implementation is a one-line swap.

2. **`evaluatePolicy`** — decides *what is permitted*. A pure function of an
   explicit context: no database, no clock, no network.

The engine only ever recommends. The policy can only ever **downgrade** —
call → whatsapp → push → nothing — never escalate. That is what stops any
future engine, AI-backed included, from talking its way up to a phone call the
user never consented to.

Gates, in order:

```
user active
  └─ per-habit daily intervention cap (3, all channels)
       └─ call:     consent + consent timestamp → entitlement → phone
                    → call window → daily call limit → 60-minute gap
       └─ whatsapp: channel enabled → a number → quiet hours
       └─ push:     channel enabled → an active device → quiet hours
```

Consent is checked before entitlement, so a user who never opted in is refused
for that reason rather than being told about their plan. Consent requires both
the flag *and* the timestamp: a flag with no recorded moment of consent is not
evidence anyone agreed to anything.

Quiet hours may wrap midnight (22:00–07:00 is the normal case). The call window
may not — user-service rejects that at write time, because a wrapping call
window would authorize 03:00 phone calls.

Every decision carries stable `reasonCodes`, persisted with the intervention and
surfaced in the admin timeline. They are identifiers, not prose: tests assert on
them, so they are not reworded casually.

---

## Verification

Covered by 73 unit tests in call-engine (40 of them on the policy gate alone)
and 15 live checks against real Postgres, Redis and RabbitMQ, including:

- topology and DLQ declaration
- a push intervention end to end from a missed deadline
- repeated sweeps dispatching nothing new
- **no call for a user who never consented**, even on a high-stakes goal
- a call dispatched for a consenting, entitled user
- quiet hours suppressing a notification
- the worker surviving the whole run with no unhandled errors
