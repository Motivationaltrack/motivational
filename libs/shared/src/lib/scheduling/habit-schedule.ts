import { HabitFrequency } from '../enums';

/** Day-of-week numbering used throughout: 0 = Sunday .. 6 = Saturday. */
export const SUNDAY = 0;
export const SATURDAY = 6;

/** An ISO calendar date, `YYYY-MM-DD`, with no time or zone attached. */
export type IsoDate = string;

export interface HabitScheduleSpec {
  frequency: HabitFrequency;
  /** Required and non-empty when frequency is `custom`; ignored otherwise. */
  customDays?: number[] | null;
}

/**
 * Calendar helpers over `YYYY-MM-DD` strings.
 *
 * Deliberately string-based rather than `Date`-based. A habit's schedule is a
 * *calendar* concept in the user's own timezone — "did they do it on the 3rd?" —
 * and routing that through `Date` invites the classic bug where a UTC instant
 * lands on the previous or next local day. Converting an instant to the user's
 * local date happens once, in `localDateFor`, and everything downstream works on
 * plain date strings where no zone can creep back in.
 */

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: unknown): value is IsoDate {
  if (typeof value !== 'string' || !ISO_DATE_PATTERN.test(value)) {
    return false;
  }
  // Rejects impossible dates that still match the shape, e.g. 2026-02-31.
  const [y, m, d] = value.split('-').map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d));
  return (
    utc.getUTCFullYear() === y &&
    utc.getUTCMonth() === m - 1 &&
    utc.getUTCDate() === d
  );
}

/**
 * The calendar date an instant falls on in the given IANA timezone.
 *
 * `en-CA` is used because it formats as `YYYY-MM-DD` natively, avoiding manual
 * part assembly and the off-by-one padding mistakes that come with it.
 */
export function localDateFor(instant: Date, timezone: string): IsoDate {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);
}

/** Day of week (0=Sun..6=Sat) for a calendar date, zone-independent. */
export function dayOfWeek(date: IsoDate): number {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** Shifts a calendar date by whole days. Negative moves backwards. */
export function addDays(date: IsoDate, days: number): IsoDate {
  const [y, m, d] = date.split('-').map(Number);
  const shifted = new Date(Date.UTC(y, m - 1, d + days));
  return shifted.toISOString().slice(0, 10);
}

/** Whole days from `from` to `to`; negative when `to` precedes `from`. */
export function daysBetween(from: IsoDate, to: IsoDate): number {
  const toMs = (date: IsoDate) => {
    const [y, m, d] = date.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((toMs(to) - toMs(from)) / 86_400_000);
}

/**
 * Whether the habit is meant to be performed on this calendar date.
 *
 * This is what makes streaks schedule-aware: a `weekdays` habit is not expected
 * on a Saturday, so a Saturday with no activity must not break its streak.
 */
export function isScheduledOn(spec: HabitScheduleSpec, date: IsoDate): boolean {
  const day = dayOfWeek(date);

  switch (spec.frequency) {
    case HabitFrequency.DAILY:
      return true;
    case HabitFrequency.WEEKDAYS:
      return day !== SUNDAY && day !== SATURDAY;
    case HabitFrequency.WEEKENDS:
      return day === SUNDAY || day === SATURDAY;
    case HabitFrequency.CUSTOM:
      return (spec.customDays ?? []).includes(day);
    default: {
      // Exhaustiveness: a new frequency must be handled here explicitly rather
      // than silently defaulting to "every day".
      const unreachable: never = spec.frequency;
      throw new Error(`Unhandled habit frequency: ${String(unreachable)}`);
    }
  }
}

/**
 * Walks backwards from `from` to the most recent scheduled date, inclusive.
 * Returns null when the schedule matches no day at all (an empty custom set),
 * rather than looping forever.
 */
export function previousScheduledDate(
  spec: HabitScheduleSpec,
  from: IsoDate,
): IsoDate | null {
  // Seven days is enough to hit every weekly pattern; beyond that the schedule
  // genuinely matches nothing.
  for (let offset = 0; offset < 7; offset += 1) {
    const candidate = addDays(from, -offset);
    if (isScheduledOn(spec, candidate)) {
      return candidate;
    }
  }
  return null;
}

/** Every scheduled date in `[start, end]`, ascending. */
export function scheduledDatesBetween(
  spec: HabitScheduleSpec,
  start: IsoDate,
  end: IsoDate,
): IsoDate[] {
  const dates: IsoDate[] = [];
  const total = daysBetween(start, end);

  for (let offset = 0; offset <= total; offset += 1) {
    const date = addDays(start, offset);
    if (isScheduledOn(spec, date)) {
      dates.push(date);
    }
  }

  return dates;
}
