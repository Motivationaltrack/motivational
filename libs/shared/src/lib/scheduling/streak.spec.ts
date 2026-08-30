import { ActivityStatus, HabitFrequency } from '../enums';
import { ActivityRecord, calculateStreak } from './streak';
import {
  addDays,
  dayOfWeek,
  daysBetween,
  isIsoDate,
  isScheduledOn,
  localDateFor,
  previousScheduledDate,
  scheduledDatesBetween,
} from './habit-schedule';

const daily = { frequency: HabitFrequency.DAILY };
const weekdays = { frequency: HabitFrequency.WEEKDAYS };
const weekends = { frequency: HabitFrequency.WEEKENDS };
const custom = (days: number[]) => ({
  frequency: HabitFrequency.CUSTOM,
  customDays: days,
});

function done(...dates: string[]): ActivityRecord[] {
  return dates.map((scheduledDate) => ({
    scheduledDate,
    status: ActivityStatus.DONE,
  }));
}

function record(scheduledDate: string, status: ActivityStatus): ActivityRecord {
  return { scheduledDate, status };
}

// 2026-03-02 is a Monday, so the week runs Mon 02 .. Sun 08.
const MON = '2026-03-02';
const TUE = '2026-03-03';
const WED = '2026-03-04';
const THU = '2026-03-05';
const FRI = '2026-03-06';
const SAT = '2026-03-07';
const SUN = '2026-03-08';

describe('calendar helpers', () => {
  it('numbers days of week from Sunday', () => {
    expect(dayOfWeek(SUN)).toBe(0);
    expect(dayOfWeek(MON)).toBe(1);
    expect(dayOfWeek(SAT)).toBe(6);
  });

  it('adds and subtracts days across a month boundary', () => {
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('handles a leap day', () => {
    // 2028 is a leap year; 2026 is not.
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
  });

  it('measures signed distance between dates', () => {
    expect(daysBetween(MON, FRI)).toBe(4);
    expect(daysBetween(FRI, MON)).toBe(-4);
    expect(daysBetween(MON, MON)).toBe(0);
  });

  it('rejects impossible dates that still match the shape', () => {
    expect(isIsoDate('2026-02-31')).toBe(false);
    expect(isIsoDate('2026-13-01')).toBe(false);
    expect(isIsoDate('2026-03-02')).toBe(true);
    expect(isIsoDate('not-a-date')).toBe(false);
  });

  describe('localDateFor', () => {
    it('resolves an instant to the local calendar date', () => {
      // 18:30 UTC is 00:00 next day in Asia/Kolkata (+05:30).
      const instant = new Date('2026-03-02T18:30:00Z');

      expect(localDateFor(instant, 'UTC')).toBe('2026-03-02');
      expect(localDateFor(instant, 'Asia/Kolkata')).toBe('2026-03-03');
    });

    it('resolves west-of-UTC zones to the previous day', () => {
      // 02:00 UTC is still the previous evening in Los Angeles.
      const instant = new Date('2026-03-02T02:00:00Z');

      expect(localDateFor(instant, 'UTC')).toBe('2026-03-02');
      expect(localDateFor(instant, 'America/Los_Angeles')).toBe('2026-03-01');
    });
  });
});

describe('isScheduledOn', () => {
  it('matches every day for a daily habit', () => {
    expect(isScheduledOn(daily, SAT)).toBe(true);
    expect(isScheduledOn(daily, SUN)).toBe(true);
  });

  it('excludes the weekend for a weekdays habit', () => {
    expect(isScheduledOn(weekdays, FRI)).toBe(true);
    expect(isScheduledOn(weekdays, SAT)).toBe(false);
    expect(isScheduledOn(weekdays, SUN)).toBe(false);
  });

  it('matches only the weekend for a weekends habit', () => {
    expect(isScheduledOn(weekends, SAT)).toBe(true);
    expect(isScheduledOn(weekends, MON)).toBe(false);
  });

  it('matches the listed days for a custom habit', () => {
    const monWedFri = custom([1, 3, 5]);

    expect(isScheduledOn(monWedFri, MON)).toBe(true);
    expect(isScheduledOn(monWedFri, TUE)).toBe(false);
    expect(isScheduledOn(monWedFri, WED)).toBe(true);
  });

  it('matches nothing for an empty custom set', () => {
    expect(isScheduledOn(custom([]), MON)).toBe(false);
  });
});

describe('previousScheduledDate', () => {
  it('returns the date itself when it is scheduled', () => {
    expect(previousScheduledDate(weekdays, FRI)).toBe(FRI);
  });

  it('walks back over unscheduled days', () => {
    // Sunday for a weekdays habit walks back to Friday.
    expect(previousScheduledDate(weekdays, SUN)).toBe(FRI);
  });

  it('returns null when the schedule matches nothing', () => {
    expect(previousScheduledDate(custom([]), MON)).toBeNull();
  });
});

describe('scheduledDatesBetween', () => {
  it('lists only scheduled days in the range', () => {
    expect(scheduledDatesBetween(weekdays, MON, SUN)).toEqual([
      MON,
      TUE,
      WED,
      THU,
      FRI,
    ]);
  });

  it('is inclusive of both ends', () => {
    expect(scheduledDatesBetween(daily, MON, WED)).toEqual([MON, TUE, WED]);
  });
});

describe('calculateStreak', () => {
  describe('daily habits', () => {
    it('counts consecutive completions', () => {
      const result = calculateStreak(daily, done(MON, TUE, WED), { asOf: WED });

      expect(result.currentStreak).toBe(3);
      expect(result.currentStreakStart).toBe(MON);
      expect(result.totalCompletions).toBe(3);
    });

    it('reports zero when the most recent scheduled day was missed', () => {
      const activities = [
        ...done(MON, TUE),
        record(WED, ActivityStatus.MISSED),
      ];

      expect(calculateStreak(daily, activities, { asOf: WED }).currentStreak).toBe(0);
    });

    it('treats a scheduled day with no record as a break', () => {
      // TUE is scheduled but absent entirely.
      const result = calculateStreak(daily, done(MON, WED), { asOf: WED });

      expect(result.currentStreak).toBe(1);
    });

    it('remembers the longest run after a break', () => {
      const activities = [
        ...done(MON, TUE, WED),
        record(THU, ActivityStatus.MISSED),
        ...done(FRI),
      ];

      const result = calculateStreak(daily, activities, { asOf: FRI });

      expect(result.currentStreak).toBe(1);
      expect(result.longestStreak).toBe(3);
    });

    it('counts an empty history as no streak', () => {
      const result = calculateStreak(daily, [], { asOf: WED });

      expect(result).toMatchObject({
        currentStreak: 0,
        longestStreak: 0,
        totalCompletions: 0,
        currentStreakStart: null,
      });
    });
  });

  describe('schedule awareness', () => {
    it('does not break a weekdays streak over the weekend', () => {
      // Completed Thu and Fri, then Monday. Sat/Sun are not scheduled.
      const nextMon = '2026-03-09';
      const result = calculateStreak(weekdays, done(THU, FRI, nextMon), {
        asOf: nextMon,
      });

      expect(result.currentStreak).toBe(3);
    });

    it('breaks a weekdays streak on a missed weekday', () => {
      const nextMon = '2026-03-09';
      const activities = [
        ...done(THU),
        record(FRI, ActivityStatus.MISSED),
        ...done(nextMon),
      ];

      expect(
        calculateStreak(weekdays, activities, { asOf: nextMon }).currentStreak,
      ).toBe(1);
    });

    it('does not break a weekends streak across the working week', () => {
      const nextSat = '2026-03-14';
      const result = calculateStreak(weekends, done(SAT, SUN, nextSat), {
        asOf: nextSat,
      });

      expect(result.currentStreak).toBe(3);
    });

    it('follows a custom schedule across its gaps', () => {
      // Mon/Wed/Fri: completing all three is a 3-streak despite Tue/Thu gaps.
      const monWedFri = custom([1, 3, 5]);
      const result = calculateStreak(monWedFri, done(MON, WED, FRI), {
        asOf: FRI,
      });

      expect(result.currentStreak).toBe(3);
    });

    it('breaks a custom streak when one of its days is missed', () => {
      const monWedFri = custom([1, 3, 5]);
      const activities = [
        ...done(MON),
        record(WED, ActivityStatus.MISSED),
        ...done(FRI),
      ];

      expect(
        calculateStreak(monWedFri, activities, { asOf: FRI }).currentStreak,
      ).toBe(1);
    });

    it('ignores activity recorded on an unscheduled day', () => {
      // A Saturday completion on a weekdays habit does not extend the streak,
      // but must not corrupt it either.
      const result = calculateStreak(weekdays, done(THU, FRI, SAT), {
        asOf: FRI,
      });

      expect(result.currentStreak).toBe(2);
    });
  });

  describe('skipped days', () => {
    it('treats a skip as neutral, neither extending nor breaking', () => {
      const activities = [
        ...done(MON, TUE),
        record(WED, ActivityStatus.SKIPPED),
        ...done(THU),
      ];

      const result = calculateStreak(daily, activities, { asOf: THU });

      expect(result.currentStreak).toBe(3);
      expect(result.totalCompletions).toBe(3);
    });

    it('does not count a skip toward completions', () => {
      const activities = [record(MON, ActivityStatus.SKIPPED)];

      expect(calculateStreak(daily, activities, { asOf: MON }).totalCompletions).toBe(0);
    });

    it('leaves the streak at zero when only skips exist', () => {
      const activities = [
        record(MON, ActivityStatus.SKIPPED),
        record(TUE, ActivityStatus.SKIPPED),
      ];

      expect(calculateStreak(daily, activities, { asOf: TUE }).currentStreak).toBe(0);
    });
  });

  describe('an open deadline today', () => {
    it('does not treat an unfinished today as a break', () => {
      // Completed through Tuesday; Wednesday's deadline has not passed yet.
      const result = calculateStreak(daily, done(MON, TUE), {
        asOf: WED,
        todayStillOpen: true,
      });

      expect(result.currentStreak).toBe(2);
    });

    it('counts today once it is completed', () => {
      const result = calculateStreak(daily, done(MON, TUE, WED), {
        asOf: WED,
        todayStillOpen: true,
      });

      expect(result.currentStreak).toBe(3);
    });

    it('does break once the deadline has passed with no completion', () => {
      const result = calculateStreak(daily, done(MON, TUE), {
        asOf: WED,
        todayStillOpen: false,
      });

      expect(result.currentStreak).toBe(0);
    });

    it('skips an unscheduled open today without consuming the streak', () => {
      // Saturday on a weekdays habit: not scheduled, so the walk passes over it.
      const result = calculateStreak(weekdays, done(THU, FRI), {
        asOf: SAT,
        todayStillOpen: true,
      });

      expect(result.currentStreak).toBe(2);
    });
  });

  describe('recovery', () => {
    it('starts a fresh streak after a miss', () => {
      const activities = [
        ...done(MON),
        record(TUE, ActivityStatus.MISSED),
        ...done(WED, THU),
      ];

      const result = calculateStreak(daily, activities, { asOf: THU });

      expect(result.currentStreak).toBe(2);
      expect(result.currentStreakStart).toBe(WED);
      expect(result.longestStreak).toBe(2);
    });

    it('keeps the historical best when the new run is shorter', () => {
      const activities = [
        ...done('2026-03-09', '2026-03-10', '2026-03-11', '2026-03-12'),
        record('2026-03-13', ActivityStatus.MISSED),
        ...done('2026-03-14'),
      ];

      const result = calculateStreak(daily, activities, { asOf: '2026-03-14' });

      expect(result.currentStreak).toBe(1);
      expect(result.longestStreak).toBe(4);
    });
  });

  describe('robustness', () => {
    it('is unaffected by the order activities are supplied in', () => {
      const ordered = calculateStreak(daily, done(MON, TUE, WED), { asOf: WED });
      const shuffled = calculateStreak(daily, done(WED, MON, TUE), { asOf: WED });

      expect(shuffled).toEqual(ordered);
    });

    it('terminates on a schedule that matches no day', () => {
      const result = calculateStreak(custom([]), done(MON), { asOf: MON });

      expect(result.currentStreak).toBe(0);
    });

    it('handles a streak spanning a month boundary', () => {
      const result = calculateStreak(
        daily,
        done('2026-02-27', '2026-02-28', '2026-03-01'),
        { asOf: '2026-03-01' },
      );

      expect(result.currentStreak).toBe(3);
    });
  });
});
