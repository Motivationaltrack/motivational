import { IsoDate, isScheduledOn, localDateFor } from '@org/shared';
import type { HabitScheduleSpec } from '@org/shared';

/** A habit's local clock position, evaluated in its owner's timezone. */
export interface LocalClock {
  /** The user's current calendar date. */
  date: IsoDate;
  /** The user's current wall-clock time as `HH:MM:SS`, comparable as a string. */
  time: string;
}

/**
 * Where an instant falls in a given timezone.
 *
 * `en-CA` yields `YYYY-MM-DD` and `en-GB` with hour12:false yields `HH:MM:SS`,
 * so both parts come out directly comparable as strings — no manual part
 * assembly, and no arithmetic that could drift across a DST boundary.
 */
export function localClockFor(instant: Date, timezone: string): LocalClock {
  return {
    date: localDateFor(instant, timezone),
    time: new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(instant),
  };
}

export interface DeadlineSpec extends HabitScheduleSpec {
  /** `HH:MM:SS` local deadline. */
  scheduledTime: string;
  /** Minutes before the deadline that the reminder fires. */
  reminderOffsetMins: number;
}

/**
 * Whether the habit's deadline for `clock.date` has already passed.
 *
 * Returns false when the habit is not scheduled that day at all — an
 * unscheduled day has no deadline to miss, which is what keeps a weekdays habit
 * from being marked missed every Saturday.
 */
export function isDeadlinePassed(spec: DeadlineSpec, clock: LocalClock): boolean {
  if (!isScheduledOn(spec, clock.date)) {
    return false;
  }
  return clock.time >= normalizeTime(spec.scheduledTime);
}

/**
 * Whether the habit is inside its reminder window: the reminder offset has been
 * reached but the deadline itself has not.
 *
 * A window rather than an instant because the scheduler ticks on an interval and
 * will never land exactly on the reminder minute.
 */
export function isInReminderWindow(
  spec: DeadlineSpec,
  clock: LocalClock,
): boolean {
  if (!isScheduledOn(spec, clock.date)) {
    return false;
  }

  const deadline = toMinutes(normalizeTime(spec.scheduledTime));
  const now = toMinutes(clock.time);
  const remindAt = deadline - spec.reminderOffsetMins;

  return now >= remindAt && now < deadline;
}

/** Minutes since local midnight. */
export function toMinutes(time: string): number {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

/** Accepts `HH:MM` or `HH:MM:SS`, always returns `HH:MM:SS`. */
export function normalizeTime(time: string): string {
  return time.length === 5 ? `${time}:00` : time;
}
