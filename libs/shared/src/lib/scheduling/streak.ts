import { ActivityStatus } from '../enums';
import {
  HabitScheduleSpec,
  IsoDate,
  addDays,
  isScheduledOn,
} from './habit-schedule';

export interface ActivityRecord {
  scheduledDate: IsoDate;
  status: ActivityStatus;
}

export interface StreakResult {
  /** Consecutive scheduled days completed, counting back from `asOf`. */
  currentStreak: number;
  /** The longest run ever achieved, across the supplied history. */
  longestStreak: number;
  /** Total `done` records, regardless of adjacency. */
  totalCompletions: number;
  /** First date of the running streak; null when the streak is 0. */
  currentStreakStart: IsoDate | null;
}

/**
 * Recomputes streaks from activity history.
 *
 * Deliberately a full recomputation rather than an incremental counter bump.
 * Incremental updates drift the moment anything unusual happens — a backdated
 * completion, an undo, a schedule change, a replayed request — and the resulting
 * counter is silently wrong with no way to detect it. Recomputing from the rows
 * that actually exist is always correct, is trivially testable, and is cheap:
 * the caller passes a bounded window, not a user's entire history.
 *
 * Rules:
 * - Only *scheduled* days count. A `weekdays` habit is not expected on Saturday,
 *   so a bare Saturday never breaks its streak.
 * - `skipped` is neutral. It is an explicit "not today, deliberately", so it
 *   neither extends nor breaks a streak — it is passed over like an unscheduled
 *   day. `missed` breaks it; so does a scheduled day with no record at all.
 * - Today is not yet a failure. A scheduled day whose deadline has not passed
 *   is still open, so the walk starts at the last *settled* day.
 */
export function calculateStreak(
  spec: HabitScheduleSpec,
  activities: ActivityRecord[],
  options: {
    /** The user's local "today" — the streak is evaluated as of this date. */
    asOf: IsoDate;
    /**
     * Whether `asOf` itself is still open (its deadline has not passed). When
     * true and no completion exists for it yet, the walk starts the day before
     * rather than counting it as a miss.
     */
    todayStillOpen?: boolean;
  },
): StreakResult {
  const byDate = new Map<IsoDate, ActivityStatus>();
  for (const activity of activities) {
    byDate.set(activity.scheduledDate, activity.status);
  }

  const totalCompletions = activities.filter(
    (a) => a.status === ActivityStatus.DONE,
  ).length;

  const currentRun = walkCurrentStreak(spec, byDate, options);
  const longestStreak = findLongestStreak(spec, byDate, currentRun.length);

  return {
    currentStreak: currentRun.length,
    longestStreak,
    totalCompletions,
    currentStreakStart: currentRun.start,
  };
}

function walkCurrentStreak(
  spec: HabitScheduleSpec,
  byDate: Map<IsoDate, ActivityStatus>,
  options: { asOf: IsoDate; todayStillOpen?: boolean },
): { length: number; start: IsoDate | null } {
  let cursor = options.asOf;

  // An open deadline is not a miss. If today is scheduled, still open, and has
  // no completion yet, begin the walk yesterday — otherwise every streak would
  // read as broken for most of the day.
  if (
    options.todayStillOpen &&
    isScheduledOn(spec, cursor) &&
    byDate.get(cursor) !== ActivityStatus.DONE
  ) {
    cursor = addDays(cursor, -1);
  }

  let length = 0;
  let start: IsoDate | null = null;

  // Bounded so a corrupt schedule can never spin: a decade of daily history is
  // far beyond any streak the product needs to report.
  for (let guard = 0; guard < 3660; guard += 1) {
    if (!isScheduledOn(spec, cursor)) {
      cursor = addDays(cursor, -1);
      continue;
    }

    const status = byDate.get(cursor);

    if (status === ActivityStatus.DONE) {
      length += 1;
      start = cursor;
      cursor = addDays(cursor, -1);
      continue;
    }

    if (status === ActivityStatus.SKIPPED) {
      // Neutral: step over it without extending or breaking.
      cursor = addDays(cursor, -1);
      continue;
    }

    // `missed`, or a scheduled day with no record at all.
    break;
  }

  return { length, start };
}

/**
 * The longest completed run in the supplied history.
 *
 * Scans only the dates that actually have records — the gaps between them are
 * what break runs, so there is no need to iterate every calendar day.
 */
function findLongestStreak(
  spec: HabitScheduleSpec,
  byDate: Map<IsoDate, ActivityStatus>,
  currentStreak: number,
): number {
  const dates = [...byDate.keys()].sort();
  if (dates.length === 0) {
    return currentStreak;
  }

  let longest = currentStreak;
  let run = 0;
  let previousDone: IsoDate | null = null;

  for (const date of dates) {
    const status = byDate.get(date);

    if (status === ActivityStatus.SKIPPED) {
      continue;
    }

    if (status !== ActivityStatus.DONE) {
      run = 0;
      previousDone = null;
      continue;
    }

    if (previousDone && isContiguous(spec, previousDone, date, byDate)) {
      run += 1;
    } else {
      run = 1;
    }

    previousDone = date;
    longest = Math.max(longest, run);
  }

  return longest;
}

/**
 * Whether two completed dates are adjacent in the schedule — i.e. no scheduled
 * day between them was missed or left unrecorded.
 */
function isContiguous(
  spec: HabitScheduleSpec,
  earlier: IsoDate,
  later: IsoDate,
  byDate: Map<IsoDate, ActivityStatus>,
): boolean {
  let cursor = addDays(earlier, 1);

  while (cursor < later) {
    if (isScheduledOn(spec, cursor)) {
      const status = byDate.get(cursor);
      // A scheduled day between them must have been deliberately skipped;
      // anything else (missed, or no record) breaks the run.
      if (status !== ActivityStatus.SKIPPED) {
        return false;
      }
    }
    cursor = addDays(cursor, 1);
  }

  return true;
}
