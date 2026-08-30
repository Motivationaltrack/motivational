import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { AppLoggerService } from '@org/logger';
import { GoalEntity } from '@org/database';
import { GoalCategory, GoalStatus } from '@org/shared';
import { GoalsService } from './goals.service';
import { ListGoalsDto } from './dto';

const USER_ID = 'a8b4c7e7-e66d-47b7-a114-aa6b0a72dfa3';
const GOAL_ID = '6f1d0a3e-1f6b-4a0e-9a52-3d5f7c2b8e11';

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
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    deletedAt: null,
    ...overrides,
  } as GoalEntity;
}

function listQuery(overrides: Partial<ListGoalsDto> = {}): ListGoalsDto {
  return Object.assign(new ListGoalsDto(), overrides);
}

/** Tomorrow, as an ISO date — always a valid target. */
function futureDate(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return d.toISOString().slice(0, 10);
}

describe('GoalsService', () => {
  let service: GoalsService;
  let goals: {
    create: jest.Mock;
    save: jest.Mock;
    findOne: jest.Mock;
    findAndCount: jest.Mock;
    softRemove: jest.Mock;
  };

  beforeEach(async () => {
    goals = {
      create: jest.fn().mockImplementation((row) => ({ ...row })),
      save: jest.fn().mockImplementation(async (row) => ({
        id: GOAL_ID,
        createdAt: new Date(),
        deletedAt: null,
        ...row,
      })),
      findOne: jest.fn().mockResolvedValue(buildGoal()),
      findAndCount: jest.fn().mockResolvedValue([[buildGoal()], 1]),
      softRemove: jest.fn().mockResolvedValue(undefined),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        GoalsService,
        { provide: getRepositoryToken(GoalEntity), useValue: goals },
        {
          provide: AppLoggerService,
          useValue: { setContext: jest.fn(), log: jest.fn(), error: jest.fn() },
        },
      ],
    }).compile();

    service = moduleRef.get(GoalsService);
  });

  describe('priority derivation', () => {
    // The documented order: Addiction 1, Exam 2, Sports 3, Fitness 4, Habit 5.
    it.each([
      [GoalCategory.ADDICTION, 1],
      [GoalCategory.EXAM, 2],
      [GoalCategory.SPORTS, 3],
      [GoalCategory.FITNESS, 4],
      [GoalCategory.HABIT, 5],
    ])('derives priority %s -> %i', async (category, expected) => {
      const view = await service.create(USER_ID, { title: 'Goal', category });

      expect(view.callPriority).toBe(expected);
    });

    it('re-derives priority when the category changes', async () => {
      goals.findOne.mockResolvedValue(
        buildGoal({ category: GoalCategory.HABIT, callPriority: 5 }),
      );

      const view = await service.update(USER_ID, GOAL_ID, {
        category: GoalCategory.ADDICTION,
      });

      expect(view.callPriority).toBe(1);
    });

    it('ignores a client-supplied priority entirely', async () => {
      const view = await service.create(USER_ID, {
        title: 'Goal',
        category: GoalCategory.HABIT,
        // Not part of CreateGoalDto; proves it cannot sneak through.
        ...({ callPriority: 1 } as object),
      });

      expect(view.callPriority).toBe(5);
    });
  });

  describe('creation', () => {
    it('starts a goal active', async () => {
      const view = await service.create(USER_ID, {
        title: 'Goal',
        category: GoalCategory.EXAM,
      });

      expect(view.status).toBe(GoalStatus.ACTIVE);
    });

    it('scopes the goal to the creating user', async () => {
      await service.create(USER_ID, { title: 'Goal', category: GoalCategory.EXAM });

      expect(goals.create).toHaveBeenCalledWith(
        expect.objectContaining({ userId: USER_ID }),
      );
    });

    it('accepts a future target date', async () => {
      await expect(
        service.create(USER_ID, {
          title: 'Goal',
          category: GoalCategory.EXAM,
          targetDate: futureDate(),
        }),
      ).resolves.toBeDefined();
    });

    it('rejects a target date in the past', async () => {
      await expect(
        service.create(USER_ID, {
          title: 'Goal',
          category: GoalCategory.EXAM,
          targetDate: '2020-01-01',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('accepts today as a target date', async () => {
      const today = new Date().toISOString().slice(0, 10);

      await expect(
        service.create(USER_ID, {
          title: 'Goal',
          category: GoalCategory.EXAM,
          targetDate: today,
        }),
      ).resolves.toBeDefined();
    });
  });

  describe('ownership', () => {
    it('scopes the lookup by user id rather than checking after loading', async () => {
      await service.findOne(USER_ID, GOAL_ID);

      expect(goals.findOne).toHaveBeenCalledWith({
        where: { id: GOAL_ID, userId: USER_ID },
      });
    });

    it("404s on another user's goal, giving no existence oracle", async () => {
      goals.findOne.mockResolvedValue(null);

      await expect(service.findOne(USER_ID, GOAL_ID)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('scopes list queries to the caller', async () => {
      await service.list(USER_ID, listQuery());

      expect(goals.findAndCount).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ userId: USER_ID }) }),
      );
    });
  });

  describe('status transitions', () => {
    it.each([
      [GoalStatus.ACTIVE, GoalStatus.PAUSED],
      [GoalStatus.ACTIVE, GoalStatus.COMPLETED],
      [GoalStatus.ACTIVE, GoalStatus.ABANDONED],
      [GoalStatus.PAUSED, GoalStatus.ACTIVE],
      [GoalStatus.PAUSED, GoalStatus.COMPLETED],
      [GoalStatus.ABANDONED, GoalStatus.ACTIVE],
    ])('allows %s -> %s', async (from, to) => {
      goals.findOne.mockResolvedValue(buildGoal({ status: from }));

      const view = await service.changeStatus(USER_ID, GOAL_ID, to);

      expect(view.status).toBe(to);
    });

    it.each([
      [GoalStatus.COMPLETED, GoalStatus.ACTIVE],
      [GoalStatus.COMPLETED, GoalStatus.PAUSED],
      [GoalStatus.COMPLETED, GoalStatus.ABANDONED],
      [GoalStatus.ABANDONED, GoalStatus.PAUSED],
    ])('refuses %s -> %s', async (from, to) => {
      goals.findOne.mockResolvedValue(buildGoal({ status: from }));

      await expect(
        service.changeStatus(USER_ID, GOAL_ID, to),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('treats re-applying the current status as a no-op, so retries are safe', async () => {
      goals.findOne.mockResolvedValue(buildGoal({ status: GoalStatus.PAUSED }));

      const view = await service.changeStatus(USER_ID, GOAL_ID, GoalStatus.PAUSED);

      expect(view.status).toBe(GoalStatus.PAUSED);
      expect(goals.save).not.toHaveBeenCalled();
    });

    it('keeps completed terminal even from completed', async () => {
      goals.findOne.mockResolvedValue(buildGoal({ status: GoalStatus.COMPLETED }));

      const view = await service.changeStatus(USER_ID, GOAL_ID, GoalStatus.COMPLETED);

      expect(view.status).toBe(GoalStatus.COMPLETED);
      expect(goals.save).not.toHaveBeenCalled();
    });
  });

  describe('listing', () => {
    it('excludes archived goals by default', async () => {
      await service.list(USER_ID, listQuery());

      expect(goals.findAndCount).toHaveBeenCalledWith(
        expect.objectContaining({ withDeleted: false }),
      );
    });

    it('includes archived goals when asked', async () => {
      await service.list(USER_ID, listQuery({ includeArchived: true }));

      expect(goals.findAndCount).toHaveBeenCalledWith(
        expect.objectContaining({ withDeleted: true }),
      );
    });

    it('maps the allow-listed sort field to a column', async () => {
      await service.list(
        USER_ID,
        listQuery({ sortBy: 'callPriority', sortOrder: 'ASC' }),
      );

      expect(goals.findAndCount).toHaveBeenCalledWith(
        expect.objectContaining({ order: { callPriority: 'ASC' } }),
      );
    });

    it('returns pagination metadata', async () => {
      goals.findAndCount.mockResolvedValue([[buildGoal()], 45]);

      const result = await service.list(USER_ID, listQuery({ page: 2, limit: 20 }));

      expect(result.meta).toEqual({ page: 2, limit: 20, total: 45, totalPages: 3 });
    });

    it('reports one page when there are no results', async () => {
      goals.findAndCount.mockResolvedValue([[], 0]);

      const result = await service.list(USER_ID, listQuery());

      expect(result.meta.totalPages).toBe(1);
      expect(result.data).toEqual([]);
    });

    it('translates page into an offset', async () => {
      await service.list(USER_ID, listQuery({ page: 3, limit: 10 }));

      expect(goals.findAndCount).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 20, take: 10 }),
      );
    });
  });

  describe('archiving', () => {
    it('soft-removes rather than deleting, preserving history', async () => {
      await service.archive(USER_ID, GOAL_ID);

      expect(goals.softRemove).toHaveBeenCalled();
    });

    it('reports the archived flag in the view', async () => {
      goals.findOne.mockResolvedValue(buildGoal({ deletedAt: new Date() }));

      const view = await service.findOne(USER_ID, GOAL_ID);

      expect(view.isArchived).toBe(true);
    });
  });
});
