import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { AppLoggerService } from '@org/logger';
import { RedisKeys, RedisService, RedisTtlSeconds } from '@org/redis';
import { EXCHANGES, EventPublisher } from '@org/rabbitmq';
import { ActivityLogEntity, HabitEntity } from '@org/database';
import {
  ActivityStatus,
  GoalStatus,
  HABIT_MISSED_ROUTING_KEY,
  HabitFrequency,
  HabitMissedEvent,
  IsoDate,
  REMINDER_TRIGGER_ROUTING_KEY,
  ReminderTriggerEvent,
  addDays,
  isScheduledOn,
} from '@org/shared';
import { isDeadlinePassed, isInReminderWindow, localClockFor } from './deadline';

/**
 * How many past local days each sweep re-examines.
 *
 * One day is enough to cover a scheduler outage spanning local midnight, which
 * is the realistic gap. Going further would keep re-marking habits from a long
 * downtime as missed days after the fact, firing interventions for deadlines
 * the user can no longer do anything about.
 */
const LOOKBACK_DAYS = 1;

/** One row of the candidate query: a habit plus the context needed to judge it. */
interface HabitCandidate {
  habitId: string;
  goalId: string;
  userId: string;
  frequency: HabitFrequency;
  customDays: number[] | null;
  scheduledTime: string;
  reminderOffsetMins: number;
  timezone: string;
  priority: number;
}

export interface SweepResult {
  examined: number;
  missed: number;
  reminded: number;
  republished: number;
  skippedAlreadyHandled: number;
}

/**
 * Detects habits whose deadline passed uncompleted and publishes `habit.missed`.
 *
 * **Idempotency is anchored in Postgres, not Redis.** The guard is an
 * `INSERT ... ON CONFLICT DO NOTHING` against `activity_logs`, whose
 * `UNIQUE(habit_id, scheduled_date)` makes exactly one caller the winner — even
 * across concurrent scheduler instances, and even after a Redis flush. A
 * Redis-only guard would silently re-fire every missed event if the cache were
 * cleared or evicted, which is precisely the "scheduler restart must not
 * generate duplicate missed events" requirement.
 *
 * Redis holds two things that are allowed to be lossy: the tick lock (so
 * parallel instances do not duplicate work) and a publish marker (so a crash
 * between the DB write and the publish can be recovered).
 */
@Injectable()
export class SchedulerService {
  constructor(
    @InjectRepository(HabitEntity)
    private readonly habits: Repository<HabitEntity>,
    @InjectRepository(ActivityLogEntity)
    private readonly activities: Repository<ActivityLogEntity>,
    private readonly dataSource: DataSource,
    private readonly redis: RedisService,
    private readonly publisher: EventPublisher,
    private readonly logger: AppLoggerService,
  ) {
    this.logger.setContext(SchedulerService.name);
  }

  /**
   * One evaluation pass over every active habit.
   *
   * Safe to call concurrently: the DB guard makes duplicate work harmless, and
   * the caller's lock merely makes it unnecessary.
   */
  async sweep(now: Date = new Date()): Promise<SweepResult> {
    const candidates = await this.loadCandidates();
    const result: SweepResult = {
      examined: candidates.length,
      missed: 0,
      reminded: 0,
      republished: 0,
      skippedAlreadyHandled: 0,
    };

    for (const candidate of candidates) {
      try {
        const clock = localClockFor(now, candidate.timezone);

        // Evaluate the recent past as well as today. A sweep that only looked
        // at the current local date would permanently miss any deadline that
        // passed while the scheduler was down across local midnight — the
        // process would come back up and never revisit yesterday. Every date in
        // the lookback is guarded by the same DB claim, so re-examining them
        // costs one cheap insert attempt and can never double-fire.
        for (let back = LOOKBACK_DAYS; back >= 1; back -= 1) {
          const past = addDays(clock.date, -back);
          if (!isScheduledOn(candidate, past)) {
            continue;
          }
          const outcome = await this.handleMissedDeadline(candidate, past, now);
          this.tally(result, outcome);
        }

        if (isDeadlinePassed(candidate, clock)) {
          this.tally(result, await this.handleMissedDeadline(candidate, clock.date, now));
          continue;
        }

        if (isInReminderWindow(candidate, clock)) {
          if (await this.sendReminder(candidate, clock.date)) {
            result.reminded += 1;
          }
        }
      } catch (err) {
        // One bad habit must not abort the sweep for everyone else.
        this.logger.error(
          `Failed to evaluate habit ${candidate.habitId}`,
          (err as Error).stack,
          { habitId: candidate.habitId, userId: candidate.userId },
        );
      }
    }

    this.logger.log('Sweep complete', { ...result });
    return result;
  }

  private tally(
    result: SweepResult,
    outcome: 'missed' | 'republished' | 'already-handled' | 'completed',
  ): void {
    if (outcome === 'missed') result.missed += 1;
    if (outcome === 'republished') result.republished += 1;
    if (outcome === 'already-handled') result.skippedAlreadyHandled += 1;
  }

  /**
   * Habits eligible for evaluation.
   *
   * Filters in SQL rather than in memory so the scheduler never loads habits it
   * cannot act on: paused habits, archived habits and habits under a goal that
   * is paused, completed or abandoned all produce no deadline. A paused goal
   * generating missed events would be the single most annoying possible bug.
   */
  private async loadCandidates(): Promise<HabitCandidate[]> {
    return this.habits
      .createQueryBuilder('habit')
      .innerJoin('goals', 'goal', 'goal.id = habit.goal_id')
      .innerJoin('users', 'user', 'user.id = habit.user_id')
      .select([
        'habit.id            AS "habitId"',
        'habit.goal_id       AS "goalId"',
        'habit.user_id       AS "userId"',
        'habit.frequency     AS "frequency"',
        'habit.custom_days   AS "customDays"',
        'habit.scheduled_time AS "scheduledTime"',
        'habit.reminder_offset_mins AS "reminderOffsetMins"',
        'user.timezone       AS "timezone"',
        'goal.call_priority  AS "priority"',
      ])
      .where('habit.is_active = true')
      .andWhere('habit.deleted_at IS NULL')
      .andWhere('goal.deleted_at IS NULL')
      .andWhere('goal.status = :active', { active: GoalStatus.ACTIVE })
      .andWhere('user.deleted_at IS NULL')
      .andWhere('user.is_active = true')
      .getRawMany<HabitCandidate>();
  }

  /**
   * Claims the missed slot for one habit/date and publishes the event.
   *
   * The insert is the claim: whichever caller wins the unique constraint owns
   * the publish. A caller that loses does nothing, so a duplicate tick, a
   * second instance, or a restart mid-sweep cannot produce a second event.
   */
  private async handleMissedDeadline(
    candidate: HabitCandidate,
    date: IsoDate,
    now: Date,
  ): Promise<'missed' | 'republished' | 'already-handled' | 'completed'> {
    const claimed = await this.claimMissed(candidate, date);

    if (claimed === 'completed') {
      return 'completed';
    }

    if (claimed === 'lost') {
      // Someone already recorded this. Republish only if the publish marker is
      // absent, which means a previous run died between the write and the
      // publish — the one gap the DB guard alone cannot close.
      if (await this.hasPublishedMarker(candidate.habitId, date)) {
        return 'already-handled';
      }
      await this.publishMissed(candidate, date, now);
      return 'republished';
    }

    await this.publishMissed(candidate, date, now);
    return 'missed';
  }

  /**
   * Inserts the `missed` row, or reports that it could not.
   *
   * `ON CONFLICT DO NOTHING` makes this atomic across processes: no read-then-
   * write race, no advisory lock needed. A row that already exists may be a
   * completion, so that case is distinguished — a user who completed the habit
   * seconds before the sweep must never be told they missed it.
   */
  private async claimMissed(
    candidate: HabitCandidate,
    date: IsoDate,
  ): Promise<'won' | 'lost' | 'completed'> {
    const inserted = await this.dataSource
      .createQueryBuilder()
      .insert()
      .into(ActivityLogEntity)
      .values({
        habitId: candidate.habitId,
        userId: candidate.userId,
        status: ActivityStatus.MISSED,
        scheduledDate: date,
      })
      .orIgnore()
      .execute();

    if ((inserted.raw as unknown[])?.length) {
      return 'won';
    }

    const existing = await this.activities.findOne({
      where: { habitId: candidate.habitId, scheduledDate: date },
      select: { id: true, status: true },
    });

    // `done` or `skipped` means the user settled the day themselves.
    return existing && existing.status !== ActivityStatus.MISSED
      ? 'completed'
      : 'lost';
  }

  private async publishMissed(
    candidate: HabitCandidate,
    date: IsoDate,
    now: Date,
  ): Promise<void> {
    const event: HabitMissedEvent = {
      userId: candidate.userId,
      habitId: candidate.habitId,
      goalId: candidate.goalId,
      priority: candidate.priority,
      scheduledTime: candidate.scheduledTime,
      missedAt: now.toISOString(),
    };

    // Deterministic id: a republish after a crash carries the *same* id, so a
    // consumer that already acted on it recognises the duplicate.
    const published = await this.publisher.publish(
      EXCHANGES.HABIT,
      HABIT_MISSED_ROUTING_KEY,
      event,
      { eventId: `${HABIT_MISSED_ROUTING_KEY}:${candidate.habitId}:${date}` },
    );

    if (published) {
      await this.redis.set(
        RedisKeys.missedFired(candidate.habitId, date),
        '1',
        RedisTtlSeconds.MISSED_FIRED,
      );
    }
  }

  private async hasPublishedMarker(
    habitId: string,
    date: IsoDate,
  ): Promise<boolean> {
    try {
      return (await this.redis.get(RedisKeys.missedFired(habitId, date))) !== null;
    } catch (err) {
      // Redis down: assume it was published rather than risk a duplicate
      // intervention. Under-notifying is the safer failure for this product.
      this.logger.error(
        'Could not read the missed-publish marker; assuming published',
        (err as Error).stack,
        { habitId, date },
      );
      return true;
    }
  }

  /**
   * Publishes a pre-deadline reminder at most once per habit per day.
   *
   * Reminders are guarded by Redis alone, deliberately: unlike a missed event
   * they write no domain row, and a reminder lost to a cache flush is a far
   * smaller harm than the machinery a durable guard would need.
   */
  private async sendReminder(
    candidate: HabitCandidate,
    date: IsoDate,
  ): Promise<boolean> {
    const key = `reminder_fired:${candidate.habitId}:${date}`;

    const won = await this.redis.setIfNotExists(key, RedisTtlSeconds.MISSED_FIRED);
    if (!won) {
      return false;
    }

    const event: ReminderTriggerEvent = {
      userId: candidate.userId,
      habitId: candidate.habitId,
      scheduledTime: candidate.scheduledTime,
    };

    return this.publisher.publish(
      EXCHANGES.SCHEDULER,
      REMINDER_TRIGGER_ROUTING_KEY,
      event,
      { eventId: `${REMINDER_TRIGGER_ROUTING_KEY}:${candidate.habitId}:${date}` },
    );
  }
}
