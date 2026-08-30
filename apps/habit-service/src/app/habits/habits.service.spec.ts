import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { AppLoggerService } from '@org/logger';
import { GoalEntity, HabitEntity } from '@org/database';
import { GoalCategory, GoalStatus, HabitFrequency } from '@org/shared';
import { HabitsService } from './habits.service';
import { ListHabitsDto } from './dto';

const USER_ID = 'a8b4c7e7-e66d-47b7-a114-aa6b0a72dfa3';
const GOAL_ID = '6f1d0a3e-1f6b-4a0e-9a52-3d5f7c2b8e11';
const HABIT_ID = '2c9a7b41-5e8d-4c1a-b3f6-9d0e4a7c1b28';

function buildGoal(overrides: Partial<GoalEntity> = {}): GoalEntity {
  return {
    id: GOAL_ID,
    userId: USER_ID,
    title: 'Crack UPSC 2027',
    description: null,
    category: GoalCategory.EXAM,
    targetDate: null,
    status: GoalStatus.ACTIVE,
    callPriority: 2,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    ...overrides,
  } as GoalEntity;
}

function buildHabit(overrides: Partial<HabitEntity> = {}): HabitEntity {
  return {
    id: HABIT_ID,
    goalId: GOAL_ID,
    userId: USER_ID,
    title: 'Study 4 hours',
    description: null,
    frequency: HabitFrequency.DAILY,
    customDays: null,
    scheduledTime: '06:00:00',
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

function listQuery(overrides: Partial<ListHabitsDto> = {}): ListHabitsDto {
  return Object.assign(new ListHabitsDto(), overrides);
}

const baseCreate = {
  goalId: GOAL_ID,
  title: 'Study 4 hours',
  scheduledTime: '06:00',
  frequency: HabitFrequency.DAILY,
  reminderOffsetMins: 30,
};

describe('HabitsService', () => {
  let service: HabitsService;
  let habits: {
    create: jest.Mock;
    save: jest.Mock;
    findOne: jest.Mock;
    findAndCount: jest.Mock;
    softRemove: jest.Mock;
  };
  let goals: { findOne: jest.Mock };

  beforeEach(async () => {
    habits = {
      create: jest.fn().mockImplementation((row) => ({ ...row })),
      save: jest.fn().mockImplementation(async (row) => ({
        id: HABIT_ID,
        createdAt: new Date(),
        deletedAt: null,
        ...row,
      })),
      findOne: jest.fn().mockResolvedValue(buildHabit()),
      findAndCount: jest.fn().mockResolvedValue([[buildHabit()], 1]),
      softRemove: jest.fn().mockResolvedValue(undefined),
    };
    goals = { findOne: jest.fn().mockResolvedValue(buildGoal()) };

    const moduleRef = await Test.createTestingModule({
      providers: [
        HabitsService,
        { provide: getRepositoryToken(HabitEntity), useValue: habits },
        { provide: getRepositoryToken(GoalEntity), useValue: goals },
        {
          provide: AppLoggerService,
          useValue: { setContext: jest.fn(), log: jest.fn(), error: jest.fn() },
        },
      ],
    }).compile();

    service = moduleRef.get(HabitsService);
  });

  describe('goal ownership', () => {
    it('resolves the goal through the caller, not by id alone', async () => {
      await service.create(USER_ID, baseCreate);

      expect(goals.findOne).toHaveBeenCalledWith({
        where: { id: GOAL_ID, userId: USER_ID },
      });
    });

    it("refuses to attach a habit to another user's goal", async () => {
      goals.findOne.mockResolvedValue(null);

      await expect(service.create(USER_ID, baseCreate)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('refuses to add a habit to a completed goal', async () => {
      goals.findOne.mockResolvedValue(buildGoal({ status: GoalStatus.COMPLETED }));

      await expect(service.create(USER_ID, baseCreate)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('allows a habit on a paused goal', async () => {
      goals.findOne.mockResolvedValue(buildGoal({ status: GoalStatus.PAUSED }));

      await expect(service.create(USER_ID, baseCreate)).resolves.toBeDefined();
    });
  });

  describe('frequency and customDays coupling', () => {
    it('requires customDays for the custom frequency', async () => {
      await expect(
        service.create(USER_ID, { ...baseCreate, frequency: HabitFrequency.CUSTOM }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects an empty customDays for the custom frequency', async () => {
      await expect(
        service.create(USER_ID, {
          ...baseCreate,
          frequency: HabitFrequency.CUSTOM,
          customDays: [],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects customDays on a non-custom frequency rather than ignoring them', async () => {
      await expect(
        service.create(USER_ID, {
          ...baseCreate,
          frequency: HabitFrequency.DAILY,
          customDays: [1, 3],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('stores customDays sorted, so the order is canonical', async () => {
      const view = await service.create(USER_ID, {
        ...baseCreate,
        frequency: HabitFrequency.CUSTOM,
        customDays: [5, 1, 3],
      });

      expect(view.customDays).toEqual([1, 3, 5]);
    });

    it('nulls customDays for non-custom frequencies', async () => {
      const view = await service.create(USER_ID, {
        ...baseCreate,
        frequency: HabitFrequency.WEEKDAYS,
      });

      expect(view.customDays).toBeNull();
    });

    it('clears customDays when switching away from custom', async () => {
      habits.findOne.mockResolvedValue(
        buildHabit({ frequency: HabitFrequency.CUSTOM, customDays: [1, 3] }),
      );

      const view = await service.update(USER_ID, HABIT_ID, {
        frequency: HabitFrequency.DAILY,
      });

      expect(view.frequency).toBe(HabitFrequency.DAILY);
      expect(view.customDays).toBeNull();
    });

    it('still rejects days explicitly supplied alongside a non-custom frequency', async () => {
      habits.findOne.mockResolvedValue(
        buildHabit({ frequency: HabitFrequency.CUSTOM, customDays: [1, 3] }),
      );

      await expect(
        service.update(USER_ID, HABIT_ID, {
          frequency: HabitFrequency.DAILY,
          customDays: [2, 4],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuses to switch to custom without supplying days', async () => {
      habits.findOne.mockResolvedValue(
        buildHabit({ frequency: HabitFrequency.DAILY, customDays: null }),
      );

      await expect(
        service.update(USER_ID, HABIT_ID, { frequency: HabitFrequency.CUSTOM }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('allows changing only the days of an already-custom habit', async () => {
      habits.findOne.mockResolvedValue(
        buildHabit({ frequency: HabitFrequency.CUSTOM, customDays: [1, 3] }),
      );

      const view = await service.update(USER_ID, HABIT_ID, { customDays: [2, 4, 6] });

      expect(view.customDays).toEqual([2, 4, 6]);
    });
  });

  describe('scheduling', () => {
    it('normalizes HH:MM to the HH:MM:SS Postgres stores', async () => {
      const view = await service.create(USER_ID, {
        ...baseCreate,
        scheduledTime: '06:30',
      });

      expect(view.scheduledTime).toBe('06:30:00');
    });

    it('leaves an already-normalized time untouched', async () => {
      const view = await service.create(USER_ID, {
        ...baseCreate,
        scheduledTime: '06:30:15',
      });

      expect(view.scheduledTime).toBe('06:30:15');
    });

    it('starts streak counters at zero', async () => {
      const view = await service.create(USER_ID, baseCreate);

      expect(view.currentStreak).toBe(0);
      expect(view.longestStreak).toBe(0);
      expect(view.totalCompletions).toBe(0);
    });

    it('pauses tracking without archiving', async () => {
      const view = await service.update(USER_ID, HABIT_ID, { isActive: false });

      expect(view.isActive).toBe(false);
      expect(view.isArchived).toBe(false);
    });
  });

  describe('habit ownership', () => {
    it('scopes the lookup by user id', async () => {
      await service.findOne(USER_ID, HABIT_ID);

      expect(habits.findOne).toHaveBeenCalledWith({
        where: { id: HABIT_ID, userId: USER_ID },
      });
    });

    it("404s on another user's habit", async () => {
      habits.findOne.mockResolvedValue(null);

      await expect(service.findOne(USER_ID, HABIT_ID)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('listing', () => {
    it('validates a goal filter against the caller before using it', async () => {
      goals.findOne.mockResolvedValue(null);

      await expect(
        service.list(USER_ID, listQuery({ goalId: GOAL_ID })),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('excludes archived habits by default', async () => {
      await service.list(USER_ID, listQuery());

      expect(habits.findAndCount).toHaveBeenCalledWith(
        expect.objectContaining({ withDeleted: false, where: { userId: USER_ID } }),
      );
    });

    it('filters by active state when asked', async () => {
      await service.list(USER_ID, listQuery({ isActive: false }));

      expect(habits.findAndCount).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId: USER_ID, isActive: false },
        }),
      );
    });

    it('returns pagination metadata', async () => {
      habits.findAndCount.mockResolvedValue([[buildHabit()], 7]);

      const result = await service.list(USER_ID, listQuery({ page: 1, limit: 5 }));

      expect(result.meta).toEqual({ page: 1, limit: 5, total: 7, totalPages: 2 });
    });
  });

  describe('archiving', () => {
    it('soft-removes rather than deleting', async () => {
      await service.archive(USER_ID, HABIT_ID);

      expect(habits.softRemove).toHaveBeenCalled();
    });
  });
});
