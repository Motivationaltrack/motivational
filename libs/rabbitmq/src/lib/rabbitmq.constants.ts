/**
 * Canonical exchange/queue/routing-key topology. Full rationale (including the
 * `habit.missed` single-publish/multi-binding resolution) lives in
 * docs/EVENT_ARCHITECTURE.md (written in Phase 6). Declared once here so no
 * service ever hardcodes a queue/exchange name string.
 */

export const EXCHANGES = {
  HABIT: 'habit.events',
  CALL: 'call.events',
  NOTIFICATION: 'notification.events',
  SCHEDULER: 'scheduler.events',
  ANALYTICS: 'analytics.events',
} as const;

export const EXCHANGE_TYPES: Record<(typeof EXCHANGES)[keyof typeof EXCHANGES], 'topic' | 'fanout'> = {
  [EXCHANGES.HABIT]: 'topic',
  [EXCHANGES.CALL]: 'topic',
  [EXCHANGES.NOTIFICATION]: 'topic',
  [EXCHANGES.SCHEDULER]: 'topic',
  [EXCHANGES.ANALYTICS]: 'fanout',
};

export const QUEUES = {
  /** call-engine: decides the intervention from a missed habit. */
  HABIT_MISSED: 'habit.missed',
  /** analytics-service: records the same `habit.missed` fact — separate binding, same routing key. */
  HABIT_MISSED_ANALYTICS: 'habit.missed.analytics',
  /** analytics-service: records habit completions. */
  HABIT_COMPLETED_ANALYTICS: 'habit.completed.analytics',
  /** call-engine: self-queued execution step, decoupled from the decision step for retry/backoff. */
  CALL_TRIGGER: 'call.trigger',
  NOTIFICATION_PUSH: 'notification.push',
  NOTIFICATION_WHATSAPP: 'notification.whatsapp',
  NOTIFICATION_SMS: 'notification.sms',
  /** notification-service: pre-deadline reminders, distinct from the missed-detection path. */
  REMINDER_TRIGGER: 'reminder.trigger',
  ANALYTICS_EVENTS: 'analytics.events',
} as const;

/** Queues with a dead-letter queue — a message that exhausts MAX_RETRY_ATTEMPTS lands here instead of being dropped. */
export const DEAD_LETTER_QUEUES = {
  HABIT_MISSED: 'habit.missed.dlq',
  CALL_TRIGGER: 'call.trigger.dlq',
  NOTIFICATION_PUSH: 'notification.push.dlq',
  NOTIFICATION_WHATSAPP: 'notification.whatsapp.dlq',
  NOTIFICATION_SMS: 'notification.sms.dlq',
} as const;

export const MAX_RETRY_ATTEMPTS = 5;
export const RETRY_BASE_DELAY_MS = 2000;
