import { RecommendedChannel } from '@org/shared';

/**
 * Why a channel was chosen or refused. These are stable identifiers, not prose:
 * they are persisted with the intervention, surfaced in the admin timeline, and
 * asserted on in tests, so they must not be reworded casually.
 */
export const ReasonCode = {
  USER_INACTIVE: 'user_inactive',
  NO_CALL_CONSENT: 'no_call_consent',
  CALL_NOT_ENTITLED: 'call_not_entitled',
  OUTSIDE_CALL_WINDOW: 'outside_call_window',
  DAILY_CALL_LIMIT_REACHED: 'daily_call_limit_reached',
  CALL_GAP_TOO_SHORT: 'call_gap_too_short',
  NO_PHONE_NUMBER: 'no_phone_number',
  QUIET_HOURS: 'quiet_hours',
  PUSH_DISABLED: 'push_disabled',
  WHATSAPP_DISABLED: 'whatsapp_disabled',
  NO_PUSH_DEVICE: 'no_push_device',
  INTERVENTION_CAP_REACHED: 'intervention_cap_reached',
  CHANNEL_ALLOWED: 'channel_allowed',
  DOWNGRADED_FROM_CALL: 'downgraded_from_call',
  NO_CHANNEL_AVAILABLE: 'no_channel_available',
} as const;

export type ReasonCodeValue = (typeof ReasonCode)[keyof typeof ReasonCode];

/**
 * Everything the gate needs, resolved once by the caller.
 *
 * Passed in rather than fetched here so the policy stays a pure function: no
 * database, no clock, no network. That is what makes every branch below
 * directly testable, which matters more here than anywhere else in the system —
 * this is the code that decides whether to phone somebody.
 */
export interface PolicyContext {
  userActive: boolean;

  /** Explicit opt-in to accountability calls, plus when it was given. */
  callOptIn: boolean;
  callOptInAt: Date | null;

  /** True when the user's plan/subscription entitles them to calls. */
  callEntitled: boolean;

  phone: string | null;
  whatsappNumber: string | null;
  hasActivePushDevice: boolean;

  /** `HH:MM:SS`, local to the user. */
  callWindowStart: string;
  callWindowEnd: string;
  maxCallsPerDay: number;
  callsMadeToday: number;
  /** Minutes since the most recent call; null when there has been none. */
  minutesSinceLastCall: number | null;

  pushEnabled: boolean;
  whatsappEnabled: boolean;
  quietHoursStart: string | null;
  quietHoursEnd: string | null;

  /** The user's current local time, `HH:MM:SS`. */
  localTime: string;

  /** Interventions already delivered for this habit today. */
  interventionsToday: number;
}

export interface PolicyDecision {
  /** The channel that may actually be used, or null when none may. */
  channel: RecommendedChannel | null;
  reasonCodes: ReasonCodeValue[];
}

/**
 * Hard ceiling on interventions per habit per day, across all channels.
 *
 * Distinct from the call limit: a user who has exhausted their calls should not
 * then receive unlimited pushes about the same habit. The product corrects
 * behaviour; it does not nag.
 */
export const MAX_INTERVENTIONS_PER_HABIT_PER_DAY = 3;

/** Minimum spacing between calls, so two misses close together do not double-dial. */
export const MIN_MINUTES_BETWEEN_CALLS = 60;

/**
 * Decides which channel — if any — may be used, given what the motivation
 * engine asked for.
 *
 * The engine only ever *recommends*. This function is the sole authority on
 * what is permitted, and it can only ever downgrade: call → whatsapp → push →
 * nothing. A recommendation is never escalated, so no future engine (including
 * an AI-backed one) can talk its way up to a phone call the user never
 * consented to.
 */
export function evaluatePolicy(
  recommended: RecommendedChannel,
  context: PolicyContext,
): PolicyDecision {
  const reasonCodes: ReasonCodeValue[] = [];

  if (!context.userActive) {
    return { channel: null, reasonCodes: [ReasonCode.USER_INACTIVE] };
  }

  if (context.interventionsToday >= MAX_INTERVENTIONS_PER_HABIT_PER_DAY) {
    return { channel: null, reasonCodes: [ReasonCode.INTERVENTION_CAP_REACHED] };
  }

  // Try the recommended channel first, then each weaker one in turn. The order
  // is fixed and descending — this loop is why the gate cannot escalate.
  const ladder = channelLadder(recommended);

  for (const channel of ladder) {
    const refusal = refuseChannel(channel, context);

    if (refusal === null) {
      if (channel !== recommended) {
        reasonCodes.push(ReasonCode.DOWNGRADED_FROM_CALL);
      }
      reasonCodes.push(ReasonCode.CHANNEL_ALLOWED);
      return { channel, reasonCodes };
    }

    reasonCodes.push(refusal);
  }

  reasonCodes.push(ReasonCode.NO_CHANNEL_AVAILABLE);
  return { channel: null, reasonCodes };
}

/** The recommended channel and every weaker fallback, strongest first. */
function channelLadder(recommended: RecommendedChannel): RecommendedChannel[] {
  const all: RecommendedChannel[] = ['call', 'whatsapp', 'push'];
  return all.slice(all.indexOf(recommended));
}

/** Returns the reason this channel is refused, or null when it is permitted. */
function refuseChannel(
  channel: RecommendedChannel,
  context: PolicyContext,
): ReasonCodeValue | null {
  switch (channel) {
    case 'call':
      return refuseCall(context);
    case 'whatsapp':
      return refuseWhatsapp(context);
    case 'push':
      return refusePush(context);
    default:
      return ReasonCode.NO_CHANNEL_AVAILABLE;
  }
}

/**
 * Call gates, in the documented order. Consent is checked before entitlement so
 * a user who never opted in is refused for that reason rather than being told
 * about their plan.
 */
function refuseCall(context: PolicyContext): ReasonCodeValue | null {
  // Consent means both the flag and the timestamp: a flag with no recorded
  // moment of consent is not evidence the user agreed to anything.
  if (!context.callOptIn || context.callOptInAt === null) {
    return ReasonCode.NO_CALL_CONSENT;
  }

  if (!context.callEntitled) {
    return ReasonCode.CALL_NOT_ENTITLED;
  }

  if (!context.phone) {
    return ReasonCode.NO_PHONE_NUMBER;
  }

  if (!isWithinWindow(context.localTime, context.callWindowStart, context.callWindowEnd)) {
    return ReasonCode.OUTSIDE_CALL_WINDOW;
  }

  if (context.callsMadeToday >= context.maxCallsPerDay) {
    return ReasonCode.DAILY_CALL_LIMIT_REACHED;
  }

  if (
    context.minutesSinceLastCall !== null &&
    context.minutesSinceLastCall < MIN_MINUTES_BETWEEN_CALLS
  ) {
    return ReasonCode.CALL_GAP_TOO_SHORT;
  }

  return null;
}

function refuseWhatsapp(context: PolicyContext): ReasonCodeValue | null {
  if (!context.whatsappEnabled) {
    return ReasonCode.WHATSAPP_DISABLED;
  }

  if (!context.whatsappNumber && !context.phone) {
    return ReasonCode.NO_PHONE_NUMBER;
  }

  if (isInQuietHours(context)) {
    return ReasonCode.QUIET_HOURS;
  }

  return null;
}

function refusePush(context: PolicyContext): ReasonCodeValue | null {
  if (!context.pushEnabled) {
    return ReasonCode.PUSH_DISABLED;
  }

  if (!context.hasActivePushDevice) {
    return ReasonCode.NO_PUSH_DEVICE;
  }

  if (isInQuietHours(context)) {
    return ReasonCode.QUIET_HOURS;
  }

  return null;
}

/**
 * Whether `time` falls in `[start, end)`.
 *
 * A call window may not wrap midnight (user-service rejects that at write
 * time), so this is a plain comparison.
 */
export function isWithinWindow(time: string, start: string, end: string): boolean {
  return time >= start && time < end;
}

/**
 * Quiet hours, which *may* wrap midnight — 22:00–07:00 is the normal case, and
 * is exactly the window a naive `start <= t < end` comparison gets backwards.
 */
export function isInQuietHours(context: PolicyContext): boolean {
  const { quietHoursStart: start, quietHoursEnd: end, localTime } = context;

  if (!start || !end) {
    return false;
  }

  if (start <= end) {
    return localTime >= start && localTime < end;
  }

  // Wrapping window: quiet if after the start OR before the end.
  return localTime >= start || localTime < end;
}
