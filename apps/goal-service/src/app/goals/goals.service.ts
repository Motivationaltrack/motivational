import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { FindOptionsWhere, Repository } from 'typeorm';
import { AppLoggerService } from '@org/logger';
import { GoalEntity } from '@org/database';
import {
  GOAL_CATEGORY_PRIORITY,
  GoalCategory,
  GoalStatus,
  PaginatedResponse,
  paginated,
} from '@org/shared';
import { CreateGoalDto, GoalView, ListGoalsDto, UpdateGoalDto } from './dto';
import { canTransition } from './goal-status';

/** Maps an allow-listed sort property to its entity column. */
const SORT_COLUMNS = {
  createdAt: 'createdAt',
  targetDate: 'targetDate',
  callPriority: 'callPriority',
  title: 'title',
} as const;

@Injectable()
export class GoalsService {
  constructor(
    @InjectRepository(GoalEntity)
    private readonly goals: Repository<GoalEntity>,
    private readonly logger: AppLoggerService,
  ) {
    this.logger.setContext(GoalsService.name);
  }

  async create(userId: string, dto: CreateGoalDto): Promise<GoalView> {
    this.assertTargetDateNotPast(dto.targetDate);

    const goal = this.goals.create({
      userId,
      title: dto.title,
      description: dto.description ?? null,
      category: dto.category,
      targetDate: dto.targetDate ?? null,
      status: GoalStatus.ACTIVE,
      callPriority: this.priorityFor(dto.category),
    });

    const saved = await this.goals.save(goal);
    this.logger.log('Goal created', { goalId: saved.id, category: saved.category });

    return this.toView(saved);
  }

  async list(userId: string, query: ListGoalsDto): Promise<PaginatedResponse<GoalView>> {
    const where: FindOptionsWhere<GoalEntity> = { userId };
    if (query.status) where.status = query.status;
    if (query.category) where.category = query.category;

    const [rows, total] = await this.goals.findAndCount({
      where,
      // Archived goals are soft-deleted; TypeORM hides them unless asked.
      withDeleted: query.includeArchived,
      order: { [SORT_COLUMNS[query.sortBy]]: query.sortOrder },
      skip: query.skip,
      take: query.limit,
    });

    return paginated(rows.map((row) => this.toView(row)), total, query);
  }

  async findOne(userId: string, goalId: string): Promise<GoalView> {
    return this.toView(await this.requireGoal(userId, goalId));
  }

  async update(
    userId: string,
    goalId: string,
    dto: UpdateGoalDto,
  ): Promise<GoalView> {
    const goal = await this.requireGoal(userId, goalId);
    this.assertTargetDateNotPast(dto.targetDate);

    if (dto.title !== undefined) goal.title = dto.title;
    if (dto.description !== undefined) goal.description = dto.description;
    if (dto.targetDate !== undefined) goal.targetDate = dto.targetDate;

    if (dto.category !== undefined && dto.category !== goal.category) {
      goal.category = dto.category;
      // Priority is a function of category and is re-derived here rather than
      // accepted from the client — the accountability engine depends on the two
      // staying consistent.
      goal.callPriority = this.priorityFor(dto.category);
    }

    return this.toView(await this.goals.save(goal));
  }

  /**
   * Moves a goal to `next`, refusing transitions the lifecycle does not allow
   * (see GOAL_STATUS_TRANSITIONS). Re-applying the current status is a no-op
   * rather than an error, so a retried request is safe.
   */
  async changeStatus(
    userId: string,
    goalId: string,
    next: GoalStatus,
  ): Promise<GoalView> {
    const goal = await this.requireGoal(userId, goalId);

    if (goal.status === next) {
      return this.toView(goal);
    }

    if (!canTransition(goal.status, next)) {
      throw new BadRequestException(
        `A goal cannot move from "${goal.status}" to "${next}"`,
      );
    }

    goal.status = next;
    const saved = await this.goals.save(goal);
    this.logger.log('Goal status changed', { goalId, status: next });

    return this.toView(saved);
  }

  /**
   * Archives the goal (soft delete). Habits and activity history are preserved:
   * progress already recorded against the goal stays queryable, and the goal can
   * still be surfaced in analytics and the admin timeline.
   */
  async archive(userId: string, goalId: string): Promise<void> {
    const goal = await this.requireGoal(userId, goalId);
    await this.goals.softRemove(goal);
    this.logger.log('Goal archived', { goalId });
  }

  private priorityFor(category: GoalCategory): number {
    return GOAL_CATEGORY_PRIORITY[category];
  }

  private assertTargetDateNotPast(targetDate?: string): void {
    if (!targetDate) {
      return;
    }
    // Compared as calendar dates, not instants — "today" is still a valid
    // target regardless of the time of day the request arrives.
    const today = new Date().toISOString().slice(0, 10);
    if (targetDate < today) {
      throw new BadRequestException('targetDate cannot be in the past');
    }
  }

  /**
   * Loads a goal scoped to its owner. Scoping the *query* by `userId` rather
   * than loading and then comparing means another user's goal is indistinguish-
   * able from one that does not exist — no existence oracle.
   */
  private async requireGoal(userId: string, goalId: string): Promise<GoalEntity> {
    const goal = await this.goals.findOne({ where: { id: goalId, userId } });
    if (!goal) {
      throw new NotFoundException('Goal not found');
    }
    return goal;
  }

  private toView(goal: GoalEntity): GoalView {
    return {
      id: goal.id,
      title: goal.title,
      description: goal.description,
      category: goal.category,
      status: goal.status,
      targetDate: goal.targetDate,
      callPriority: goal.callPriority,
      isArchived: goal.deletedAt !== null,
      createdAt: goal.createdAt,
    };
  }
}
