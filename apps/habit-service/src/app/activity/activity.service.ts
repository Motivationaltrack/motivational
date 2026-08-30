import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, DataSource, EntityManager, IsNull, Repository } from 'typeorm';
import { AppLoggerService } from '@org/logger';
import {
  ActivityLogEntity,
  HabitEntity,
  StreakLogEntity,
  UserEntity,
} from '@org/database';
import {
  ActivityStatus,
  IsoDate,
  PaginatedResponse,
  addDays,
  calculateStreak,
  daysBetween,
  isIsoDate,
  isScheduledOn,
  localDateFor,
  paginated,
} from '@org/shared';
import {
  ActivityResultView,
  ActivityView,
  CalendarDayView,
  CalendarQueryDto,
  ListActivityDto,
  LogActivityDto,
  MAX_BACKDATE_DAYS,
  StreakView,
} from './dto';

/**
 * How much history the streak recomputation reads. Long enough that any streak
 * worth reporting is fully contained, short enough that the query stays bounded
 * as a user's history grows indefinitely.
 */
const STREAK_WINDOW_DAYS = 400;

/** Upper bound on a calendar request, so one call cannot ask for a decade. */
const MAX_CALENDAR_DAYS = 366;

const DEFAULT_CALENDAR_DAYS = 30;

@Injectable()
export class ActivityService {
  constructor(
    @InjectRepository(ActivityLogEntity)
    private readonly activities: Repository<ActivityLogEntity>,
    @InjectRepository(HabitEntity)
    private readonly habits: Repository<HabitEntity>,
    @InjectRepository(UserEntity)
    private readonly users: Repository<UserEntity>,
    private readonly dataSource: DataSource,
    private readonly logger: AppLoggerService,
  ) {
    this.logger.setContext(ActivityService.name);
  }

  /**
   * Records a completion (or a deliberate skip) and recomputes the streak.
   *
   * Idempotent by construction: `activity_logs` carries
   * `UNIQUE(habit_id, scheduled_date)`, and this upserts on that constraint. A
   * double-tap or a retried request updates the same row instead of raising a
   * 500 or creating a second record for the day.
   *
   * The write and the streak update share one transaction, so a habit's
   * counters can never reflect an activity row that was rolled back.
   */
  async logActivity(
    userId: string,
    habitId: string,
    dto: LogActivityDto,
    status: ActivityStatus,
  ): Promise<ActivityResultView> {
    const habit = await this.requireHabit(userId, habitId);
    const timezone = await this.timezoneFor(userId);
    const today = localDateFor(new Date(), timezone);
    const date = this.resolveDate(dto.date, today);

    if (!isScheduledOn(habit, date)) {
      throw new BadRequestException(
        `This habit is not scheduled on ${date} (frequency: ${habit.frequency})`,
      );
    }

    if (!habit.isActive) {
      throw new BadRequestException(
        'This habit is paused; resume it before logging activity',
      );
    }

    return this.dataSource.transaction(async (manager) => {
      const activity = await this.upsertActivity(manager, {
        habitId: habit.id,
        userId,
        status,
        scheduledDate: date,
        dto,
      });

      const streak = await this.recomputeStreak(manager, habit, today, timezone);

      this.logger.log('Activity logged', {
        habitId: habit.id,
        date,
        status,
        currentStreak: streak.currentStreak,
      });

      return { activity: this.toActivityView(activity), streak };
    });
  }

  /**
   * Removes a logged activity for one date and recomputes the streak.
   *
   * Deleting rather than marking undone: the row means "this is what happened
   * that day", and an undo means it did not happen. Leaving a tombstone would
   * make the scheduler's "is there a record for this date?" check ambiguous.
   */
  async undoActivity(
    userId: string,
    habitId: string,
    date: string,
  ): Promise<StreakView> {
    const habit = await this.requireHabit(userId, habitId);
    const timezone = await this.timezoneFor(userId);
    const today = localDateFor(new Date(), timezone);

    if (!isIsoDate(date)) {
      throw new BadRequestException('date must be a valid YYYY-MM-DD date');
    }

    return this.dataSource.transaction(async (manager) => {
      const result = await manager
        .getRepository(ActivityLogEntity)
        .delete({ habitId: habit.id, userId, scheduledDate: date });

      if (!result.affected) {
        throw new NotFoundException(`No activity recorded for ${date}`);
      }

      return this.recomputeStreak(manager, habit, today, timezone);
    });
  }

  async listActivity(
    userId: string,
    habitId: string,
    query: ListActivityDto,
  ): Promise<PaginatedResponse<ActivityView>> {
    const habit = await this.requireHabit(userId, habitId);

    const where: Record<string, unknown> = { habitId: habit.id, userId };
    if (query.status) where.status = query.status;
    if (query.from && query.to) {
      where.scheduledDate = Between(query.from, query.to);
    }

    const [rows, total] = await this.activities.findAndCount({
      where,
      order: { scheduledDate: 'DESC' },
      skip: query.skip,
      take: query.limit,
    });

    return paginated(rows.map((row) => this.toActivityView(row)), total, query);
  }

  /**
   * A day-by-day view over a range, including days with no record.
   *
   * `scheduled` is reported per day so the client can render "nothing was due"
   * differently from "something was due and not done" — the distinction the
   * whole product turns on.
   */
  async getCalendar(
    userId: string,
    habitId: string,
    query: CalendarQueryDto,
  ): Promise<CalendarDayView[]> {
    const habit = await this.requireHabit(userId, habitId);
    const timezone = await this.timezoneFor(userId);
    const today = localDateFor(new Date(), timezone);

    const to = query.to ?? today;
    const from = query.from ?? addDays(to, -(DEFAULT_CALENDAR_DAYS - 1));

    if (!isIsoDate(from) || !isIsoDate(to)) {
      throw new BadRequestException('from and to must be valid YYYY-MM-DD dates');
    }

    const span = daysBetween(from, to);
    if (span < 0) {
      throw new BadRequestException('from must not be after to');
    }
    if (span >= MAX_CALENDAR_DAYS) {
      throw new BadRequestException(
        `Calendar range is limited to ${MAX_CALENDAR_DAYS} days`,
      );
    }

    const rows = await this.activities.find({
      where: { habitId: habit.id, userId, scheduledDate: Between(from, to) },
    });
    const byDate = new Map(rows.map((row) => [row.scheduledDate, row]));

    const days: CalendarDayView[] = [];
    for (let offset = 0; offset <= span; offset += 1) {
      const date = addDays(from, offset);
      const row = byDate.get(date);
      days.push({
        date,
        scheduled: isScheduledOn(habit, date),
        status: row?.status ?? null,
        mood: row?.mood ?? null,
      });
    }

    return days;
  }

  /** The habit's streak as it currently stands, without writing anything. */
  async getStreak(userId: string, habitId: string): Promise<StreakView> {
    const habit = await this.requireHabit(userId, habitId);
    const timezone = await this.timezoneFor(userId);
    const today = localDateFor(new Date(), timezone);

    const history = await this.activities.find({
      where: {
        habitId: habit.id,
        scheduledDate: Between(addDays(today, -STREAK_WINDOW_DAYS), today),
      },
    });

    return this.streakFrom(habit, history, today, timezone);
  }

  // ----------------------------------------------------------------- helpers

  private async upsertActivity(
    manager: EntityManager,
    input: {
      habitId: string;
      userId: string;
      status: ActivityStatus;
      scheduledDate: IsoDate;
      dto: LogActivityDto;
    },
  ): Promise<ActivityLogEntity> {
    const repo = manager.getRepository(ActivityLogEntity);

    const existing = await repo.findOne({
      where: { habitId: input.habitId, scheduledDate: input.scheduledDate },
    });

    const row =
      existing ??
      repo.create({
        habitId: input.habitId,
        userId: input.userId,
        scheduledDate: input.scheduledDate,
      });

    row.status = input.status;
    row.completedAt =
      input.status === ActivityStatus.DONE ? (existing?.completedAt ?? new Date()) : null;

    // Only overwrite optional fields the caller actually sent, so re-completing
    // a day does not silently erase notes or a mood recorded earlier.
    if (input.dto.notes !== undefined) row.notes = input.dto.notes;
    if (input.dto.mood !== undefined) row.mood = input.dto.mood;
    if (input.dto.proofUrl !== undefined) row.proofUrl = input.dto.proofUrl;

    return repo.save(row);
  }

  /**
   * Recomputes streak counters from the activity rows and persists them, along
   * with the open `streak_logs` span.
   */
  private async recomputeStreak(
    manager: EntityManager,
    habit: HabitEntity,
    today: IsoDate,
    timezone: string,
  ): Promise<StreakView> {
    const history = await manager.getRepository(ActivityLogEntity).find({
      where: {
        habitId: habit.id,
        scheduledDate: Between(addDays(today, -STREAK_WINDOW_DAYS), today),
      },
    });

    const streak = this.streakFrom(habit, history, today, timezone);

    await manager.getRepository(HabitEntity).update(habit.id, {
      currentStreak: streak.currentStreak,
      // Never let a recomputation lower the historical best: the window is
      // bounded, so an older record may sit outside it.
      longestStreak: Math.max(streak.longestStreak, habit.longestStreak),
      totalCompletions: streak.totalCompletions,
    });

    await this.syncStreakLog(manager, habit, streak, today);

    return streak;
  }

  private streakFrom(
    habit: HabitEntity,
    history: ActivityLogEntity[],
    today: IsoDate,
    timezone: string,
  ): StreakView {
    const result = calculateStreak(
      habit,
      history.map((row) => ({
        scheduledDate: row.scheduledDate,
        status: row.status,
      })),
      { asOf: today, todayStillOpen: this.isDeadlineOpen(habit, today, timezone) },
    );

    return {
      currentStreak: result.currentStreak,
      longestStreak: Math.max(result.longestStreak, habit.longestStreak),
      totalCompletions: result.totalCompletions,
      currentStreakStart: result.currentStreakStart,
    };
  }

  /**
   * Whether today's deadline is still ahead in the user's local time.
   *
   * Until it passes, an uncompleted day is not a failure — without this every
   * streak would read as broken from midnight until the habit is done.
   */
  private isDeadlineOpen(
    habit: HabitEntity,
    today: IsoDate,
    timezone: string,
  ): boolean {
    const nowLocalTime = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date());

    return nowLocalTime < habit.scheduledTime && isScheduledOn(habit, today);
  }

  /**
   * Keeps `streak_logs` in step with the computed streak: one open span per
   * habit, closed when the streak breaks. This is the history `habits.current_streak`
   * cannot hold — the accountability engine needs "you had a 12-day streak"
   * after the streak is already gone.
   */
  private async syncStreakLog(
    manager: EntityManager,
    habit: HabitEntity,
    streak: StreakView,
    today: IsoDate,
  ): Promise<void> {
    const repo = manager.getRepository(StreakLogEntity);
    // The open span is the running streak; `uq_streak_open_per_habit` guarantees
    // there is at most one.
    const open = await repo.findOne({
      where: { habitId: habit.id, endDate: IsNull() },
    });

    if (streak.currentStreak === 0) {
      if (open) {
        // Closed on the last day the span actually covered. Deriving it from
        // its own start and length keeps `end_date >= start_date` true even for
        // a one-day streak, which `today` would not.
        open.endDate = addDays(open.startDate, open.length - 1);
        open.brokenAt = new Date();
        await repo.save(open);
      }
      return;
    }

    const start = streak.currentStreakStart ?? today;

    if (!open) {
      await repo.save(
        repo.create({
          habitId: habit.id,
          userId: habit.userId,
          startDate: start,
          length: streak.currentStreak,
        }),
      );
      return;
    }

    // A streak can grow *backwards*: backfilling a past day joins it to the
    // running span. That is the same streak reaching further back, not a new
    // one — so the span is extended rather than closed. Closing it at
    // `start - 1` would write an end_date before its own start_date and trip
    // `chk_streak_dates`.
    if (start <= open.startDate) {
      open.startDate = start;
      open.length = streak.currentStreak;
      await repo.save(open);
      return;
    }

    // A later start means the old streak genuinely broke and a new one began.
    open.endDate = addDays(open.startDate, open.length - 1);
    open.brokenAt = new Date();
    await repo.save(open);

    await repo.save(
      repo.create({
        habitId: habit.id,
        userId: habit.userId,
        startDate: start,
        length: streak.currentStreak,
      }),
    );
  }

  /**
   * Resolves the date to log against, refusing the future and anything older
   * than the backdating window. Retroactively manufacturing a long streak would
   * make the accountability signal meaningless.
   */
  private resolveDate(supplied: string | undefined, today: IsoDate): IsoDate {
    if (supplied === undefined) {
      return today;
    }

    if (!isIsoDate(supplied)) {
      throw new BadRequestException('date must be a valid YYYY-MM-DD date');
    }

    const offset = daysBetween(supplied, today);

    if (offset < 0) {
      throw new BadRequestException('Cannot log activity for a future date');
    }
    if (offset > MAX_BACKDATE_DAYS) {
      throw new BadRequestException(
        `Cannot backdate activity more than ${MAX_BACKDATE_DAYS} days`,
      );
    }

    return supplied;
  }

  private async timezoneFor(userId: string): Promise<string> {
    const user = await this.users.findOne({
      where: { id: userId },
      select: { id: true, timezone: true },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    return user.timezone;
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

  private toActivityView(row: ActivityLogEntity): ActivityView {
    return {
      id: row.id,
      habitId: row.habitId,
      status: row.status,
      scheduledDate: row.scheduledDate,
      completedAt: row.completedAt,
      notes: row.notes,
      mood: row.mood,
      proofUrl: row.proofUrl,
    };
  }
}
