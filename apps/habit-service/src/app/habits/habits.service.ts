import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { FindOptionsWhere, Repository } from 'typeorm';
import { AppLoggerService } from '@org/logger';
import { GoalEntity, HabitEntity } from '@org/database';
import {
  GoalStatus,
  HabitFrequency,
  PaginatedResponse,
  paginated,
} from '@org/shared';
import {
  CreateHabitDto,
  HabitView,
  ListHabitsDto,
  UpdateHabitDto,
} from './dto';

const SORT_COLUMNS = {
  createdAt: 'createdAt',
  scheduledTime: 'scheduledTime',
  title: 'title',
  currentStreak: 'currentStreak',
} as const;

/** Normalizes `HH:MM` to the `HH:MM:SS` Postgres `time` stores. */
function toSqlTime(value: string): string {
  return value.length === 5 ? `${value}:00` : value;
}

@Injectable()
export class HabitsService {
  constructor(
    @InjectRepository(HabitEntity)
    private readonly habits: Repository<HabitEntity>,
    @InjectRepository(GoalEntity)
    private readonly goals: Repository<GoalEntity>,
    private readonly logger: AppLoggerService,
  ) {
    this.logger.setContext(HabitsService.name);
  }

  async create(userId: string, dto: CreateHabitDto): Promise<HabitView> {
    const goal = await this.requireGoal(userId, dto.goalId);

    // A completed goal is terminal; hanging new habits off it would create work
    // that can be missed against something the user has already finished.
    if (goal.status === GoalStatus.COMPLETED) {
      throw new BadRequestException('Cannot add a habit to a completed goal');
    }

    const customDays = this.resolveCustomDays(dto.frequency, dto.customDays);

    const habit = this.habits.create({
      userId,
      goalId: goal.id,
      title: dto.title,
      description: dto.description ?? null,
      frequency: dto.frequency,
      customDays,
      scheduledTime: toSqlTime(dto.scheduledTime),
      reminderOffsetMins: dto.reminderOffsetMins,
      currentStreak: 0,
      longestStreak: 0,
      totalCompletions: 0,
      isActive: true,
    });

    const saved = await this.habits.save(habit);
    this.logger.log('Habit created', { habitId: saved.id, goalId: goal.id });

    return this.toView(saved);
  }

  async list(
    userId: string,
    query: ListHabitsDto,
  ): Promise<PaginatedResponse<HabitView>> {
    const where: FindOptionsWhere<HabitEntity> = { userId };

    if (query.goalId) {
      // Resolved through the caller's own goals, so filtering by someone else's
      // goal id yields 404 rather than an empty list that leaks nothing but
      // still costs a query.
      await this.requireGoal(userId, query.goalId);
      where.goalId = query.goalId;
    }
    if (query.isActive !== undefined) {
      where.isActive = query.isActive;
    }

    const [rows, total] = await this.habits.findAndCount({
      where,
      withDeleted: query.includeArchived,
      order: { [SORT_COLUMNS[query.sortBy]]: query.sortOrder },
      skip: query.skip,
      take: query.limit,
    });

    return paginated(rows.map((row) => this.toView(row)), total, query);
  }

  async findOne(userId: string, habitId: string): Promise<HabitView> {
    return this.toView(await this.requireHabit(userId, habitId));
  }

  async update(
    userId: string,
    habitId: string,
    dto: UpdateHabitDto,
  ): Promise<HabitView> {
    const habit = await this.requireHabit(userId, habitId);

    if (dto.title !== undefined) habit.title = dto.title;
    if (dto.description !== undefined) habit.description = dto.description;
    if (dto.scheduledTime !== undefined) {
      habit.scheduledTime = toSqlTime(dto.scheduledTime);
    }
    if (dto.reminderOffsetMins !== undefined) {
      habit.reminderOffsetMins = dto.reminderOffsetMins;
    }
    if (dto.isActive !== undefined) habit.isActive = dto.isActive;

    // Frequency and customDays are validated together against the *resulting*
    // state, so changing one without the other cannot leave an inconsistent
    // pair (e.g. frequency "custom" with the previous value's null days).
    if (dto.frequency !== undefined || dto.customDays !== undefined) {
      const frequency = dto.frequency ?? habit.frequency;

      // Existing days are carried forward only while the habit stays custom.
      // Switching away from custom means the caller wants the days gone, so
      // they are dropped rather than carried into a validation error the
      // caller could not have avoided without restating them.
      let customDays: number[] | undefined;
      if (dto.customDays !== undefined) {
        customDays = dto.customDays;
      } else if (frequency === HabitFrequency.CUSTOM) {
        customDays = habit.customDays ?? undefined;
      }

      habit.frequency = frequency;
      habit.customDays = this.resolveCustomDays(frequency, customDays);
    }

    return this.toView(await this.habits.save(habit));
  }

  /** Archives the habit (soft delete). Activity history is preserved. */
  async archive(userId: string, habitId: string): Promise<void> {
    const habit = await this.requireHabit(userId, habitId);
    await this.habits.softRemove(habit);
    this.logger.log('Habit archived', { habitId });
  }

  /**
   * Enforces the coupling between `frequency` and `customDays`: the days are
   * required and non-empty for `custom`, and meaningless for every other
   * frequency. Storing days alongside `daily` would leave the scheduler with
   * two contradictory sources of truth, so it is rejected rather than ignored.
   */
  private resolveCustomDays(
    frequency: HabitFrequency,
    customDays: number[] | undefined,
  ): number[] | null {
    if (frequency === HabitFrequency.CUSTOM) {
      if (!customDays || customDays.length === 0) {
        throw new BadRequestException(
          'customDays is required and must be non-empty when frequency is "custom"',
        );
      }
      // Sorted so equality checks and scheduler logic see a canonical order.
      return [...customDays].sort((a, b) => a - b);
    }

    if (customDays && customDays.length > 0) {
      throw new BadRequestException(
        `customDays is only valid when frequency is "custom", not "${frequency}"`,
      );
    }

    return null;
  }

  private async requireGoal(userId: string, goalId: string): Promise<GoalEntity> {
    const goal = await this.goals.findOne({ where: { id: goalId, userId } });
    if (!goal) {
      throw new NotFoundException('Goal not found');
    }
    return goal;
  }

  private async requireHabit(
    userId: string,
    habitId: string,
  ): Promise<HabitEntity> {
    const habit = await this.habits.findOne({ where: { id: habitId, userId } });
    if (!habit) {
      throw new NotFoundException('Habit not found');
    }
    return habit;
  }

  private toView(habit: HabitEntity): HabitView {
    return {
      id: habit.id,
      goalId: habit.goalId,
      title: habit.title,
      description: habit.description,
      frequency: habit.frequency,
      customDays: habit.customDays,
      scheduledTime: habit.scheduledTime,
      reminderOffsetMins: habit.reminderOffsetMins,
      currentStreak: habit.currentStreak,
      longestStreak: habit.longestStreak,
      totalCompletions: habit.totalCompletions,
      isActive: habit.isActive,
      isArchived: habit.deletedAt !== null,
      createdAt: habit.createdAt,
    };
  }
}
