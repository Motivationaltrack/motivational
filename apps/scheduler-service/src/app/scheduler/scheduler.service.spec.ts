import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AppLoggerService } from '@org/logger';
import { RedisService } from '@org/redis';
import { EXCHANGES, EventPublisher } from '@org/rabbitmq';
import { ActivityLogEntity, HabitEntity } from '@org/database';
import {
  ActivityStatus,
  HABIT_MISSED_ROUTING_KEY,
  HabitFrequency,
  REMINDER_TRIGGER_ROUTING_KEY,
} from '@org/shared';
import { SchedulerService } from './scheduler.service';

const HABIT_ID = '2c9a7b41-5e8d-4c1a-b3f6-9d0e4a7c1b28';
const USER_ID = 'a8b4c7e7-e66d-47b7-a114-aa6b0a72dfa3';
const GOAL_ID = '6f1d0a3e-1f6b-4a0e-9a52-3d5f7c2b8e11';

/** 10:00 UTC on Friday 2026-03-06 — past a 09:00 deadline. */
const AFTER_DEADLINE = new Date('2026-03-06T10:00:00Z');
/** 08:45 UTC — inside a 30-minute reminder window before 09:00. */
const IN_REMINDER_WINDOW = new Date('2026-03-06T08:45:00Z');
const MISSED_DATE = '2026-03-06';

function candidate(overrides: Record<string, unknown> = {}) {
  return {
    habitId: HABIT_ID,
    goalId: GOAL_ID,
    userId: USER_ID,
    frequency: HabitFrequency.DAILY,
    customDays: null,
    scheduledTime: '09:00:00',
    reminderOffsetMins: 30,
    timezone: 'UTC',
    priority: 2,
    ...overrides,
  };
}

describe('SchedulerService', () => {
  let service: SchedulerService;
  let candidates: ReturnType<typeof candidate>[];
  let insertExecute: jest.Mock;
  let activityFindOne: jest.Mock;
  let redisGet: jest.Mock;
  let redisSet: jest.Mock;
  let redisSetNx: jest.Mock;
  let publish: jest.Mock;

  /**
   * Dates the sweep is allowed to claim. Because each sweep also re-examines
   * the lookback day, tests that care about one specific day restrict this to
   * that day; everything else then behaves as already-handled-and-published.
   * `null` lets every date win, which is what the lookback tests want.
   */
  let claimableDates: Set<string> | null;
  let attemptedDate: string;

  beforeEach(async () => {
    candidates = [candidate()];
    claimableDates = new Set([MISSED_DATE]);
    attemptedDate = '';

    const canClaim = () =>
      claimableDates === null || claimableDates.has(attemptedDate);

    insertExecute = jest
      .fn()
      .mockImplementation(async () =>
        canClaim() ? { raw: [{ id: 'new-activity' }] } : { raw: [] },
      );
    // A date that could not be claimed already has a `missed` row...
    activityFindOne = jest
      .fn()
      .mockImplementation(async () => ({ id: 'a', status: ActivityStatus.MISSED }));
    // ...and was already published, so it is skipped rather than republished.
    redisGet = jest.fn().mockResolvedValue('1');
    redisSet = jest.fn().mockResolvedValue(undefined);
    redisSetNx = jest.fn().mockResolvedValue(true);
    publish = jest.fn().mockResolvedValue(true);

    const queryBuilder = {
      innerJoin: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockImplementation(async () => candidates),
    };

    const insertBuilder: Record<string, unknown> = {
      insert: jest.fn(() => insertBuilder),
      into: jest.fn(() => insertBuilder),
      // Capture the date each claim is attempted for, so the mock can decide
      // per-date whether it wins.
      values: jest.fn((v: { scheduledDate: string }) => {
        attemptedDate = v.scheduledDate;
        return insertBuilder;
      }),
      orIgnore: jest.fn(() => insertBuilder),
      execute: insertExecute,
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        SchedulerService,
        {
          provide: getRepositoryToken(HabitEntity),
          useValue: { createQueryBuilder: () => queryBuilder },
        },
        {
          provide: getRepositoryToken(ActivityLogEntity),
          useValue: { findOne: activityFindOne },
        },
        {
          provide: DataSource,
          useValue: { createQueryBuilder: () => insertBuilder },
        },
        {
          provide: RedisService,
          useValue: { get: redisGet, set: redisSet, setIfNotExists: redisSetNx },
        },
        { provide: EventPublisher, useValue: { publish } },
        {
          provide: AppLoggerService,
          useValue: { setContext: jest.fn(), log: jest.fn(), error: jest.fn() },
        },
      ],
    }).compile();

    service = moduleRef.get(SchedulerService);
  });

  describe('missed detection', () => {
    it('publishes habit.missed when the deadline has passed uncompleted', async () => {
      const result = await service.sweep(AFTER_DEADLINE);

      expect(result.missed).toBe(1);
      expect(publish).toHaveBeenCalledWith(
        EXCHANGES.HABIT,
        HABIT_MISSED_ROUTING_KEY,
        expect.objectContaining({ habitId: HABIT_ID, priority: 2 }),
        expect.anything(),
      );
    });

    it('uses a deterministic event id so a republish is recognisable', async () => {
      await service.sweep(AFTER_DEADLINE);

      expect(publish).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        expect.anything(),
        { eventId: `${HABIT_MISSED_ROUTING_KEY}:${HABIT_ID}:${MISSED_DATE}` },
      );
    });

    it('does not publish before the deadline', async () => {
      const result = await service.sweep(new Date('2026-03-06T08:00:00Z'));

      expect(result.missed).toBe(0);
      expect(publish).not.toHaveBeenCalled();
    });

    it('does not publish on a day the habit is not scheduled', async () => {
      candidates = [candidate({ frequency: HabitFrequency.WEEKDAYS })];
      // Saturday the 7th, well past the deadline hour; the lookback day is
      // Friday the 6th, which a weekdays habit *was* due on.
      claimableDates = new Set(['2026-03-07']);

      const result = await service.sweep(new Date('2026-03-07T23:00:00Z'));

      expect(result.missed).toBe(0);
      expect(publish).not.toHaveBeenCalled();
    });

    it('records the missed marker only after a successful publish', async () => {
      await service.sweep(AFTER_DEADLINE);

      expect(redisSet).toHaveBeenCalledWith(
        `missed_fired:${HABIT_ID}:${MISSED_DATE}`,
        '1',
        expect.any(Number),
      );
    });

    it('does not record the marker when publishing failed', async () => {
      publish.mockResolvedValue(false);

      await service.sweep(AFTER_DEADLINE);

      expect(redisSet).not.toHaveBeenCalled();
    });
  });

  describe('idempotency', () => {
    it('does not re-publish when the row already exists and was published', async () => {
      // No date is claimable: every row already exists and was published.
      claimableDates = new Set();

      const result = await service.sweep(AFTER_DEADLINE);

      expect(result.missed).toBe(0);
      // Today and the lookback day are both recognised as already handled.
      expect(result.skippedAlreadyHandled).toBe(2);
      expect(publish).not.toHaveBeenCalled();
    });

    it('republishes when the row exists but the publish marker does not', async () => {
      // The one gap the DB claim cannot close: a crash between write and publish.
      claimableDates = new Set();
      redisGet.mockResolvedValue(null);

      const result = await service.sweep(AFTER_DEADLINE);

      // Today and the lookback day are both recovered.
      expect(result.republished).toBe(2);
      expect(publish).toHaveBeenCalledTimes(2);
    });

    it('never marks a habit missed that the user already completed', async () => {
      claimableDates = new Set();
      activityFindOne.mockResolvedValue({ id: 'a', status: ActivityStatus.DONE });

      const result = await service.sweep(AFTER_DEADLINE);

      expect(result.missed).toBe(0);
      expect(result.republished).toBe(0);
      expect(publish).not.toHaveBeenCalled();
    });

    it('treats a deliberate skip as settled, not missed', async () => {
      claimableDates = new Set();
      activityFindOne.mockResolvedValue({ id: 'a', status: ActivityStatus.SKIPPED });

      const result = await service.sweep(AFTER_DEADLINE);

      expect(result.missed).toBe(0);
      expect(publish).not.toHaveBeenCalled();
    });

    it('assumes published when Redis cannot be read, rather than risking a duplicate', async () => {
      claimableDates = new Set();
      redisGet.mockRejectedValue(new Error('redis down'));

      const result = await service.sweep(AFTER_DEADLINE);

      expect(result.skippedAlreadyHandled).toBe(2);
      expect(publish).not.toHaveBeenCalled();
    });

    it('is stable across repeated sweeps of the same tick', async () => {
      await service.sweep(AFTER_DEADLINE);

      // Second pass: every row now exists and is marked published.
      claimableDates = new Set();
      publish.mockClear();

      const second = await service.sweep(AFTER_DEADLINE);

      expect(second.missed).toBe(0);
      expect(publish).not.toHaveBeenCalled();
    });
  });

  describe('lookback across downtime', () => {
    it("catches yesterday's deadline after an outage spanning midnight", async () => {
      // 02:00 local: today's 09:00 deadline has not arrived, but yesterday's
      // has long passed. Without the lookback this would never be detected.
      claimableDates = null;
      const result = await service.sweep(new Date('2026-03-06T02:00:00Z'));

      expect(result.missed).toBe(1);
      expect(publish).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        expect.anything(),
        { eventId: `${HABIT_MISSED_ROUTING_KEY}:${HABIT_ID}:2026-03-05` },
      );
    });

    it('evaluates both yesterday and today once both deadlines have passed', async () => {
      claimableDates = null;
      const result = await service.sweep(AFTER_DEADLINE);

      expect(result.missed).toBe(2);
      expect(publish).toHaveBeenCalledTimes(2);
    });

    it('skips a lookback day the habit was not scheduled on', async () => {
      // Sunday 2026-03-08 at 02:00: the previous day is Saturday, and a
      // weekdays habit was not due on either.
      candidates = [candidate({ frequency: HabitFrequency.WEEKDAYS })];
      claimableDates = null;

      const result = await service.sweep(new Date('2026-03-08T02:00:00Z'));

      expect(result.missed).toBe(0);
      expect(publish).not.toHaveBeenCalled();
    });

    it('does not re-fire a lookback day that was already handled', async () => {
      claimableDates = new Set();

      const result = await service.sweep(AFTER_DEADLINE);

      expect(result.missed).toBe(0);
      expect(publish).not.toHaveBeenCalled();
    });
  });

  describe('reminders', () => {
    it('publishes a reminder inside the window', async () => {
      const result = await service.sweep(IN_REMINDER_WINDOW);

      expect(result.reminded).toBe(1);
      expect(publish).toHaveBeenCalledWith(
        EXCHANGES.SCHEDULER,
        REMINDER_TRIGGER_ROUTING_KEY,
        expect.objectContaining({ habitId: HABIT_ID }),
        expect.anything(),
      );
    });

    it('sends at most one reminder per habit per day', async () => {
      redisSetNx.mockResolvedValue(false);

      const result = await service.sweep(IN_REMINDER_WINDOW);

      expect(result.reminded).toBe(0);
      expect(publish).not.toHaveBeenCalled();
    });

    it('does not remind once the deadline has passed', async () => {
      const result = await service.sweep(AFTER_DEADLINE);

      expect(result.reminded).toBe(0);
    });
  });

  describe('resilience', () => {
    it('continues the sweep when one habit fails', async () => {
      candidates = [
        candidate({ habitId: 'broken', timezone: 'Not/AZone' }),
        candidate(),
      ];

      const result = await service.sweep(AFTER_DEADLINE);

      // The valid habit is still processed despite the invalid one throwing.
      expect(result.missed).toBe(1);
      expect(result.examined).toBe(2);
    });

    it('reports zero work for an empty candidate set', async () => {
      candidates = [];

      const result = await service.sweep(AFTER_DEADLINE);

      expect(result).toMatchObject({ examined: 0, missed: 0, reminded: 0 });
    });
  });

  describe('timezone handling', () => {
    it('evaluates the deadline in the user\'s zone, not the server\'s', async () => {
      // 04:00 UTC is 09:30 in Kolkata — past a 09:00 local deadline, though the
      // server clock is nowhere near it.
      candidates = [candidate({ timezone: 'Asia/Kolkata' })];

      const result = await service.sweep(new Date('2026-03-06T04:00:00Z'));

      expect(result.missed).toBe(1);
    });

    it('does not fire early for a user whose local deadline has not arrived', async () => {
      // 17:00 UTC is 09:00 in Los Angeles — exactly at, not past, the deadline
      // for a user one day behind would be wrong; here it is still 08:00 local.
      candidates = [candidate({ timezone: 'America/Los_Angeles' })];
      // Restrict to the local date so only today's (unreached) deadline counts.
      claimableDates = new Set([MISSED_DATE]);

      const result = await service.sweep(new Date('2026-03-06T16:00:00Z'));

      expect(result.missed).toBe(0);
    });

    it('uses the local date for the event id, not the UTC date', async () => {
      // 19:00 UTC on the 6th is already 00:30 on the 7th in Kolkata. The 7th's
      // 09:00 deadline has not arrived, but the 6th is now in the lookback and
      // its deadline definitively passed — so the event is keyed to the 6th.
      candidates = [candidate({ timezone: 'Asia/Kolkata' })];
      claimableDates = null;

      await service.sweep(new Date('2026-03-06T19:00:00Z'));

      expect(publish).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        expect.anything(),
        { eventId: `${HABIT_MISSED_ROUTING_KEY}:${HABIT_ID}:2026-03-06` },
      );
    });
  });
});
