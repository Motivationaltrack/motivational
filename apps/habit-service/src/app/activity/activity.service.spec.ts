import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AppLoggerService } from '@org/logger';
import {
  ActivityLogEntity,
  HabitEntity,
  StreakLogEntity,
  UserEntity,
} from '@org/database';
import { ActivityStatus, HabitFrequency, addDays, localDateFor } from '@org/shared';
import { ActivityService } from './activity.service';

const USER_ID = 'a8b4c7e7-e66d-47b7-a114-aa6b0a72dfa3';
const HABIT_ID = '2c9a7b41-5e8d-4c1a-b3f6-9d0e4a7c1b28';
const TIMEZONE = 'Asia/Kolkata';

/** Today in the test user's zone, so assertions never straddle midnight. */
const today = () => localDateFor(new Date(), TIMEZONE);

function buildHabit(overrides: Partial<HabitEntity> = {}): HabitEntity {
  return {
    id: HABIT_ID,
    goalId: 'goal-1',
    userId: USER_ID,
    title: 'Run 5km',
    description: null,
    frequency: HabitFrequency.DAILY,
    customDays: null,
    // Late enough that "today" is still open during any test run.
    scheduledTime: '23:59:00',
    reminderOffsetMins: 30,
    currentStreak: 0,
    longestStreak: 0,
    totalCompletions: 0,
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    ...overrides,
  } as HabitEntity;
}

describe('ActivityService', () => {
  let service: ActivityService;
  let activityRepo: {
    find: jest.Mock;
    findOne: jest.Mock;
    findAndCount: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    delete: jest.Mock;
  };
  let habitRepo: { findOne: jest.Mock; update: jest.Mock };
  let userRepo: { findOne: jest.Mock };
  let streakRepo: { findOne: jest.Mock; create: jest.Mock; save: jest.Mock };

  beforeEach(async () => {
    activityRepo = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      findAndCount: jest.fn().mockResolvedValue([[], 0]),
      create: jest.fn().mockImplementation((row) => ({ ...row })),
      save: jest.fn().mockImplementation(async (row) => ({ id: 'act-1', ...row })),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    habitRepo = {
      findOne: jest.fn().mockResolvedValue(buildHabit()),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    userRepo = {
      findOne: jest.fn().mockResolvedValue({ id: USER_ID, timezone: TIMEZONE }),
    };
    streakRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation((row) => ({ ...row })),
      save: jest.fn().mockImplementation(async (row) => row),
    };

    const repoFor = (entity: unknown) => {
      if (entity === ActivityLogEntity) return activityRepo;
      if (entity === HabitEntity) return habitRepo;
      if (entity === StreakLogEntity) return streakRepo;
      return userRepo;
    };

    const dataSource = {
      transaction: jest
        .fn()
        .mockImplementation(async (cb) => cb({ getRepository: repoFor })),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        ActivityService,
        { provide: getRepositoryToken(ActivityLogEntity), useValue: activityRepo },
        { provide: getRepositoryToken(HabitEntity), useValue: habitRepo },
        { provide: getRepositoryToken(UserEntity), useValue: userRepo },
        { provide: getRepositoryToken(StreakLogEntity), useValue: streakRepo },
        { provide: DataSource, useValue: dataSource },
        {
          provide: AppLoggerService,
          useValue: { setContext: jest.fn(), log: jest.fn(), error: jest.fn() },
        },
      ],
    }).compile();

    service = moduleRef.get(ActivityService);
  });

  describe('date resolution', () => {
    it('defaults to the user\'s local today', async () => {
      const result = await service.logActivity(
        USER_ID,
        HABIT_ID,
        {},
        ActivityStatus.DONE,
      );

      expect(result.activity.scheduledDate).toBe(today());
    });

    it('resolves today in the user timezone, not UTC', async () => {
      userRepo.findOne.mockResolvedValue({
        id: USER_ID,
        timezone: 'Pacific/Kiritimati', // UTC+14; ahead of UTC for most of the day
      });

      const result = await service.logActivity(
        USER_ID,
        HABIT_ID,
        {},
        ActivityStatus.DONE,
      );

      expect(result.activity.scheduledDate).toBe(
        localDateFor(new Date(), 'Pacific/Kiritimati'),
      );
    });

    it('rejects a future date', async () => {
      await expect(
        service.logActivity(
          USER_ID,
          HABIT_ID,
          { date: addDays(today(), 1) },
          ActivityStatus.DONE,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects backdating beyond the window', async () => {
      await expect(
        service.logActivity(
          USER_ID,
          HABIT_ID,
          { date: addDays(today(), -30) },
          ActivityStatus.DONE,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('allows backdating inside the window', async () => {
      await expect(
        service.logActivity(
          USER_ID,
          HABIT_ID,
          { date: addDays(today(), -3) },
          ActivityStatus.DONE,
        ),
      ).resolves.toBeDefined();
    });

    it('rejects a date that is well-formed but impossible', async () => {
      await expect(
        service.logActivity(
          USER_ID,
          HABIT_ID,
          { date: '2026-02-31' },
          ActivityStatus.DONE,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('schedule enforcement', () => {
    it('refuses a day the habit is not scheduled on', async () => {
      // Custom schedule matching no day at all.
      habitRepo.findOne.mockResolvedValue(
        buildHabit({ frequency: HabitFrequency.CUSTOM, customDays: [] }),
      );

      await expect(
        service.logActivity(USER_ID, HABIT_ID, {}, ActivityStatus.DONE),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuses activity on a paused habit', async () => {
      habitRepo.findOne.mockResolvedValue(buildHabit({ isActive: false }));

      await expect(
        service.logActivity(USER_ID, HABIT_ID, {}, ActivityStatus.DONE),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('idempotency', () => {
    it('updates the existing row rather than creating a second one', async () => {
      activityRepo.findOne.mockResolvedValue({
        id: 'act-1',
        habitId: HABIT_ID,
        userId: USER_ID,
        scheduledDate: today(),
        status: ActivityStatus.DONE,
        completedAt: new Date('2026-03-01T10:00:00Z'),
        notes: 'original note',
        mood: 3,
        proofUrl: null,
      });

      await service.logActivity(USER_ID, HABIT_ID, {}, ActivityStatus.DONE);

      expect(activityRepo.create).not.toHaveBeenCalled();
      expect(activityRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'act-1' }),
      );
    });

    it('keeps the original completion timestamp on a repeat', async () => {
      const firstCompletion = new Date('2026-03-01T10:00:00Z');
      activityRepo.findOne.mockResolvedValue({
        id: 'act-1',
        scheduledDate: today(),
        status: ActivityStatus.DONE,
        completedAt: firstCompletion,
        notes: null,
        mood: null,
        proofUrl: null,
      });

      const result = await service.logActivity(
        USER_ID,
        HABIT_ID,
        {},
        ActivityStatus.DONE,
      );

      expect(result.activity.completedAt).toBe(firstCompletion);
    });

    it('does not erase fields the caller omitted', async () => {
      activityRepo.findOne.mockResolvedValue({
        id: 'act-1',
        scheduledDate: today(),
        status: ActivityStatus.DONE,
        completedAt: new Date(),
        notes: 'keep me',
        mood: 5,
        proofUrl: 'https://example.com/p.jpg',
      });

      const result = await service.logActivity(
        USER_ID,
        HABIT_ID,
        {},
        ActivityStatus.DONE,
      );

      expect(result.activity.notes).toBe('keep me');
      expect(result.activity.mood).toBe(5);
    });

    it('overwrites fields the caller did send', async () => {
      activityRepo.findOne.mockResolvedValue({
        id: 'act-1',
        scheduledDate: today(),
        status: ActivityStatus.DONE,
        completedAt: new Date(),
        notes: 'old',
        mood: 1,
        proofUrl: null,
      });

      const result = await service.logActivity(
        USER_ID,
        HABIT_ID,
        { notes: 'new', mood: 4 },
        ActivityStatus.DONE,
      );

      expect(result.activity.notes).toBe('new');
      expect(result.activity.mood).toBe(4);
    });
  });

  describe('status handling', () => {
    it('stamps completedAt for a completion', async () => {
      const result = await service.logActivity(
        USER_ID,
        HABIT_ID,
        {},
        ActivityStatus.DONE,
      );

      expect(result.activity.completedAt).toBeInstanceOf(Date);
    });

    it('leaves completedAt null for a skip', async () => {
      const result = await service.logActivity(
        USER_ID,
        HABIT_ID,
        {},
        ActivityStatus.SKIPPED,
      );

      expect(result.activity.status).toBe(ActivityStatus.SKIPPED);
      expect(result.activity.completedAt).toBeNull();
    });
  });

  describe('streak persistence', () => {
    it('writes recomputed counters back to the habit', async () => {
      activityRepo.find.mockResolvedValue([
        { scheduledDate: today(), status: ActivityStatus.DONE },
        { scheduledDate: addDays(today(), -1), status: ActivityStatus.DONE },
      ]);

      await service.logActivity(USER_ID, HABIT_ID, {}, ActivityStatus.DONE);

      expect(habitRepo.update).toHaveBeenCalledWith(
        HABIT_ID,
        expect.objectContaining({ currentStreak: 2, totalCompletions: 2 }),
      );
    });

    it('never lowers the recorded longest streak', async () => {
      // The habit's stored best exceeds anything in the bounded window.
      habitRepo.findOne.mockResolvedValue(buildHabit({ longestStreak: 40 }));
      activityRepo.find.mockResolvedValue([
        { scheduledDate: today(), status: ActivityStatus.DONE },
      ]);

      await service.logActivity(USER_ID, HABIT_ID, {}, ActivityStatus.DONE);

      expect(habitRepo.update).toHaveBeenCalledWith(
        HABIT_ID,
        expect.objectContaining({ longestStreak: 40 }),
      );
    });

    it('opens a streak span when none is running', async () => {
      activityRepo.find.mockResolvedValue([
        { scheduledDate: today(), status: ActivityStatus.DONE },
      ]);

      await service.logActivity(USER_ID, HABIT_ID, {}, ActivityStatus.DONE);

      expect(streakRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ habitId: HABIT_ID, startDate: today(), length: 1 }),
      );
    });

    it('extends the open span backwards when a past day is backfilled', async () => {
      // A streak growing backwards is the same span reaching further back —
      // closing it at `start - 1` would write end_date before start_date.
      const yesterday = addDays(today(), -1);
      streakRepo.findOne.mockResolvedValue({
        id: 'streak-1',
        habitId: HABIT_ID,
        startDate: today(),
        endDate: null,
        length: 1,
      });
      activityRepo.find.mockResolvedValue([
        { scheduledDate: today(), status: ActivityStatus.DONE },
        { scheduledDate: yesterday, status: ActivityStatus.DONE },
      ]);

      await service.logActivity(
        USER_ID,
        HABIT_ID,
        { date: yesterday },
        ActivityStatus.DONE,
      );

      expect(streakRepo.create).not.toHaveBeenCalled();
      expect(streakRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'streak-1',
          startDate: yesterday,
          length: 2,
          endDate: null,
        }),
      );
    });

    it('closes the open span on a date not before its start when the streak breaks', async () => {
      streakRepo.findOne.mockResolvedValue({
        id: 'streak-1',
        habitId: HABIT_ID,
        startDate: addDays(today(), -5),
        endDate: null,
        length: 3,
      });
      // No completions in the window: the streak is broken.
      activityRepo.find.mockResolvedValue([]);

      await service.undoActivity(USER_ID, HABIT_ID, addDays(today(), -1));

      const saved = streakRepo.save.mock.calls[0][0];
      expect(saved.brokenAt).toBeInstanceOf(Date);
      expect(saved.endDate >= saved.startDate).toBe(true);
    });
  });

  describe('undo', () => {
    it('deletes the record scoped to habit and caller', async () => {
      await service.undoActivity(USER_ID, HABIT_ID, today());

      expect(activityRepo.delete).toHaveBeenCalledWith({
        habitId: HABIT_ID,
        userId: USER_ID,
        scheduledDate: today(),
      });
    });

    it('404s when nothing was recorded for that date', async () => {
      activityRepo.delete.mockResolvedValue({ affected: 0 });

      await expect(
        service.undoActivity(USER_ID, HABIT_ID, today()),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('rejects an invalid date', async () => {
      await expect(
        service.undoActivity(USER_ID, HABIT_ID, 'not-a-date'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('ownership', () => {
    it('resolves the habit by id and caller together', async () => {
      await service.getStreak(USER_ID, HABIT_ID);

      expect(habitRepo.findOne).toHaveBeenCalledWith({
        where: { id: HABIT_ID, userId: USER_ID },
      });
    });

    it("404s on another user's habit", async () => {
      habitRepo.findOne.mockResolvedValue(null);

      await expect(service.getStreak(USER_ID, HABIT_ID)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('calendar', () => {
    it('marks unscheduled days so a gap is distinguishable from a miss', async () => {
      habitRepo.findOne.mockResolvedValue(
        buildHabit({ frequency: HabitFrequency.WEEKDAYS }),
      );
      activityRepo.find.mockResolvedValue([]);

      const days = await service.getCalendar(USER_ID, HABIT_ID, {
        from: '2026-03-06', // Friday
        to: '2026-03-08', // Sunday
      });

      expect(days.map((d) => d.scheduled)).toEqual([true, false, false]);
    });

    it('rejects a reversed range', async () => {
      await expect(
        service.getCalendar(USER_ID, HABIT_ID, {
          from: '2026-03-10',
          to: '2026-03-01',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects a range beyond the cap', async () => {
      await expect(
        service.getCalendar(USER_ID, HABIT_ID, {
          from: '2020-01-01',
          to: '2026-03-01',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });
});
