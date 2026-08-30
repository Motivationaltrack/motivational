import { HabitFrequency } from '@org/shared';
import {
  isDeadlinePassed,
  isInReminderWindow,
  localClockFor,
  normalizeTime,
  toMinutes,
} from './deadline';

const daily = {
  frequency: HabitFrequency.DAILY,
  scheduledTime: '09:00:00',
  reminderOffsetMins: 30,
};

const weekdays = {
  frequency: HabitFrequency.WEEKDAYS,
  scheduledTime: '09:00:00',
  reminderOffsetMins: 30,
};

// 2026-03-07 is a Saturday, 2026-03-06 a Friday.
const SATURDAY = '2026-03-07';
const FRIDAY = '2026-03-06';

describe('localClockFor', () => {
  it('splits an instant into local date and wall-clock time', () => {
    // 18:30 UTC is 00:00 the next day in Asia/Kolkata (+05:30).
    const clock = localClockFor(new Date('2026-03-02T18:30:00Z'), 'Asia/Kolkata');

    expect(clock.date).toBe('2026-03-03');
    expect(clock.time).toBe('00:00:00');
  });

  it('reports a different date either side of UTC for the same instant', () => {
    const instant = new Date('2026-03-02T02:00:00Z');

    expect(localClockFor(instant, 'UTC').date).toBe('2026-03-02');
    expect(localClockFor(instant, 'America/Los_Angeles').date).toBe('2026-03-01');
  });

  it('produces a zero-padded, string-comparable time', () => {
    const clock = localClockFor(new Date('2026-03-02T07:05:09Z'), 'UTC');

    expect(clock.time).toBe('07:05:09');
    expect(clock.time < '09:00:00').toBe(true);
  });
});

describe('time helpers', () => {
  it('normalizes HH:MM to HH:MM:SS', () => {
    expect(normalizeTime('09:00')).toBe('09:00:00');
    expect(normalizeTime('09:00:30')).toBe('09:00:30');
  });

  it('converts to minutes since midnight', () => {
    expect(toMinutes('00:00:00')).toBe(0);
    expect(toMinutes('09:30:00')).toBe(570);
    expect(toMinutes('23:59:00')).toBe(1439);
  });
});

describe('isDeadlinePassed', () => {
  it('is false before the deadline', () => {
    expect(isDeadlinePassed(daily, { date: FRIDAY, time: '08:59:59' })).toBe(false);
  });

  it('is true at the deadline', () => {
    expect(isDeadlinePassed(daily, { date: FRIDAY, time: '09:00:00' })).toBe(true);
  });

  it('is true after the deadline', () => {
    expect(isDeadlinePassed(daily, { date: FRIDAY, time: '23:00:00' })).toBe(true);
  });

  it('is false on a day the habit is not scheduled', () => {
    // The whole reason a weekdays habit is not marked missed every Saturday.
    expect(isDeadlinePassed(weekdays, { date: SATURDAY, time: '23:00:00' })).toBe(
      false,
    );
  });

  it('is true on a scheduled weekday for a weekdays habit', () => {
    expect(isDeadlinePassed(weekdays, { date: FRIDAY, time: '10:00:00' })).toBe(true);
  });

  it('honours a custom schedule', () => {
    // Friday is day 5; a Mon/Wed habit is not due.
    const monWed = {
      frequency: HabitFrequency.CUSTOM,
      customDays: [1, 3],
      scheduledTime: '09:00:00',
      reminderOffsetMins: 30,
    };

    expect(isDeadlinePassed(monWed, { date: FRIDAY, time: '23:00:00' })).toBe(false);
  });

  it('accepts an HH:MM deadline', () => {
    const habit = { ...daily, scheduledTime: '09:00' };

    expect(isDeadlinePassed(habit, { date: FRIDAY, time: '09:30:00' })).toBe(true);
    expect(isDeadlinePassed(habit, { date: FRIDAY, time: '08:30:00' })).toBe(false);
  });

  it('treats just-before-midnight deadlines correctly', () => {
    const lateHabit = { ...daily, scheduledTime: '23:59:00' };

    expect(isDeadlinePassed(lateHabit, { date: FRIDAY, time: '23:58:00' })).toBe(false);
    expect(isDeadlinePassed(lateHabit, { date: FRIDAY, time: '23:59:00' })).toBe(true);
  });
});

describe('isInReminderWindow', () => {
  it('is false before the reminder offset', () => {
    expect(isInReminderWindow(daily, { date: FRIDAY, time: '08:29:00' })).toBe(false);
  });

  it('is true from the reminder offset up to the deadline', () => {
    expect(isInReminderWindow(daily, { date: FRIDAY, time: '08:30:00' })).toBe(true);
    expect(isInReminderWindow(daily, { date: FRIDAY, time: '08:59:00' })).toBe(true);
  });

  it('is false once the deadline itself is reached', () => {
    // At the deadline it is a miss, not a reminder — the windows never overlap.
    expect(isInReminderWindow(daily, { date: FRIDAY, time: '09:00:00' })).toBe(false);
  });

  it('is false on an unscheduled day', () => {
    expect(isInReminderWindow(weekdays, { date: SATURDAY, time: '08:45:00' })).toBe(
      false,
    );
  });

  it('respects a custom offset', () => {
    const earlyReminder = { ...daily, reminderOffsetMins: 120 };

    expect(isInReminderWindow(earlyReminder, { date: FRIDAY, time: '07:00:00' })).toBe(
      true,
    );
    expect(isInReminderWindow(earlyReminder, { date: FRIDAY, time: '06:59:00' })).toBe(
      false,
    );
  });

  it('never overlaps the missed window', () => {
    // Sampled across the day, a habit is never simultaneously "remind" and "missed".
    for (let minute = 0; minute < 1440; minute += 7) {
      const hh = String(Math.floor(minute / 60)).padStart(2, '0');
      const mm = String(minute % 60).padStart(2, '0');
      const clock = { date: FRIDAY, time: `${hh}:${mm}:00` };

      const both =
        isInReminderWindow(daily, clock) && isDeadlinePassed(daily, clock);
      expect(both).toBe(false);
    }
  });
});
