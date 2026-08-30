import { Inject, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, MoreThan, Repository } from 'typeorm';
import { AppLoggerService } from '@org/logger';
import { RedisService, RedisTtlSeconds } from '@org/redis';
import { EXCHANGES, EventPublisher } from '@org/rabbitmq';
import {
  ActivityLogEntity,
  CallLogEntity,
  DeviceTokenEntity,
  GoalEntity,
  HabitEntity,
  NotificationLogEntity,
  NotificationPreferenceEntity,
  SubscriptionEntity,
  UserEntity,
} from '@org/database';
import type { MotivationEngine } from '@org/shared';
import {
  ActivityStatus,
  CALL_TRIGGER_ROUTING_KEY,
  CallTriggerEvent,
  HabitMissedEvent,
  MOTIVATION_ENGINE,
  NOTIFICATION_PUSH_ROUTING_KEY,
  NOTIFICATION_WHATSAPP_ROUTING_KEY,
  NotificationPushEvent,
  NotificationType,
  NotificationWhatsappEvent,
  SubscriptionStatus,
  UserPlan,
  addDays,
  localDateFor,
} from '@org/shared';
import { PolicyContext, ReasonCode, evaluatePolicy } from './policy';

/** Days of recent history the decision reasons over. */
const HISTORY_WINDOW_DAYS = 30;

export interface InterventionOutcome {
  habitId: string;
  userId: string;
  channel: string | null;
  reasonCodes: string[];
  /** False when the event was a duplicate and nothing was dispatched. */
  dispatched: boolean;
}

/**
 * Turns a `habit.missed` event into at most one intervention.
 *
 * Two things guard against duplicates, because they fail differently:
 *  - a Redis claim keyed on `(habitId, localDate)`, which stops a redelivered
 *    message from being acted on twice, and
 *  - the policy's per-habit daily cap, which bounds the total regardless.
 *
 * The claim is taken *before* dispatch. A crash between claiming and
 * dispatching loses one intervention; the alternative — claiming afterwards —
 * risks phoning somebody twice, which is far worse for this product.
 */
@Injectable()
export class AccountabilityService {
  constructor(
    @InjectRepository(UserEntity)
    private readonly users: Repository<UserEntity>,
    @InjectRepository(HabitEntity)
    private readonly habits: Repository<HabitEntity>,
    @InjectRepository(GoalEntity)
    private readonly goals: Repository<GoalEntity>,
    @InjectRepository(ActivityLogEntity)
    private readonly activities: Repository<ActivityLogEntity>,
    @InjectRepository(CallLogEntity)
    private readonly callLogs: Repository<CallLogEntity>,
    @InjectRepository(NotificationLogEntity)
    private readonly notificationLogs: Repository<NotificationLogEntity>,
    @InjectRepository(NotificationPreferenceEntity)
    private readonly preferences: Repository<NotificationPreferenceEntity>,
    @InjectRepository(SubscriptionEntity)
    private readonly subscriptions: Repository<SubscriptionEntity>,
    @InjectRepository(DeviceTokenEntity)
    private readonly deviceTokens: Repository<DeviceTokenEntity>,
    @Inject(MOTIVATION_ENGINE)
    private readonly motivation: MotivationEngine,
    private readonly redis: RedisService,
    private readonly publisher: EventPublisher,
    private readonly logger: AppLoggerService,
  ) {
    this.logger.setContext(AccountabilityService.name);
  }

  async handleMissedHabit(event: HabitMissedEvent): Promise<InterventionOutcome> {
    const user = await this.users.findOne({ where: { id: event.userId } });
    const habit = await this.habits.findOne({ where: { id: event.habitId } });
    const goal = await this.goals.findOne({ where: { id: event.goalId } });

    if (!user || !habit || !goal) {
      // The user deleted their account, or the goal was archived, between the
      // miss being recorded and this message being consumed. Nothing to do —
      // and not an error worth retrying.
      this.logger.log('Skipping intervention; subject no longer exists', {
        habitId: event.habitId,
        userId: event.userId,
      });
      return {
        habitId: event.habitId,
        userId: event.userId,
        channel: null,
        reasonCodes: [ReasonCode.USER_INACTIVE],
        dispatched: false,
      };
    }

    const localDate = localDateFor(new Date(), user.timezone);

    // Claim before deciding. A redelivered message finds the claim taken and
    // stops here, so no consumer retry can produce a second call.
    const claimKey = `intervention_fired:${event.habitId}:${localDate}`;
    const claimed = await this.redis.setIfNotExists(
      claimKey,
      RedisTtlSeconds.MISSED_FIRED,
    );

    if (!claimed) {
      this.logger.log('Duplicate habit.missed ignored', {
        habitId: event.habitId,
        localDate,
      });
      return {
        habitId: event.habitId,
        userId: event.userId,
        channel: null,
        reasonCodes: ['duplicate_event'],
        dispatched: false,
      };
    }

    const context = await this.buildPolicyContext(user, localDate);
    const decision = await this.motivation.decide({
      userId: user.id,
      habitId: habit.id,
      goalCategory: goal.category,
      currentStreak: habit.currentStreak,
      longestStreak: habit.longestStreak,
      missedCount: await this.countRecentMisses(habit.id, localDate),
      timeOfDay: context.localTime.slice(0, 5),
      recentInterventionCount: context.interventionsToday,
    });

    const policy = evaluatePolicy(decision.recommendedChannel, context);

    const reasonCodes = [...decision.reasonCodes, ...policy.reasonCodes];

    if (!policy.channel) {
      // Release the claim: nothing was sent, so a later miss today should still
      // be free to try (the daily cap is what bounds it, not this key).
      await this.redis.del(claimKey);

      this.logger.log('No intervention permitted', {
        habitId: habit.id,
        reasonCodes,
      });
      return {
        habitId: habit.id,
        userId: user.id,
        channel: null,
        reasonCodes,
        dispatched: false,
      };
    }

    await this.dispatch(policy.channel, user, habit, event, decision.message);

    this.logger.log('Intervention dispatched', {
      habitId: habit.id,
      channel: policy.channel,
      tone: decision.tone,
      reasonCodes,
    });

    return {
      habitId: habit.id,
      userId: user.id,
      channel: policy.channel,
      reasonCodes,
      dispatched: true,
    };
  }

  /**
   * Publishes the dispatch event for the chosen channel.
   *
   * Nothing here talks to a provider. The engine decides; a worker delivers.
   * That keeps a slow or failing provider from blocking the decision path, and
   * lets delivery be retried independently of the decision.
   */
  private async dispatch(
    channel: string,
    user: UserEntity,
    habit: HabitEntity,
    event: HabitMissedEvent,
    message: string,
  ): Promise<void> {
    // Deterministic per habit per day, so a duplicate reaching the delivery
    // worker is still recognisable there.
    const localDate = localDateFor(new Date(), user.timezone);
    const eventId = `${channel}:${habit.id}:${localDate}`;

    if (channel === 'call') {
      const payload: CallTriggerEvent = {
        userId: user.id,
        habitId: habit.id,
        priority: event.priority,
        phone: user.phone,
        callWindowStart: user.callWindowStart,
        callWindowEnd: user.callWindowEnd,
        maxCallsPerDay: user.maxCallsPerDay,
      };
      await this.publisher.publish(
        EXCHANGES.CALL,
        CALL_TRIGGER_ROUTING_KEY,
        payload,
        { eventId },
      );
      return;
    }

    if (channel === 'whatsapp') {
      const payload: NotificationWhatsappEvent = {
        userId: user.id,
        phone: user.whatsappNumber ?? user.phone,
        template: NotificationType.MISSED,
        params: { habitTitle: habit.title, message },
      };
      await this.publisher.publish(
        EXCHANGES.NOTIFICATION,
        NOTIFICATION_WHATSAPP_ROUTING_KEY,
        payload,
        { eventId },
      );
      return;
    }

    const payload: NotificationPushEvent = {
      userId: user.id,
      title: habit.title,
      body: message,
      type: NotificationType.MISSED,
      data: { habitId: habit.id },
    };
    await this.publisher.publish(
      EXCHANGES.NOTIFICATION,
      NOTIFICATION_PUSH_ROUTING_KEY,
      payload,
      { eventId },
    );
  }

  /**
   * Resolves everything the policy gate needs in one place, so the gate itself
   * stays a pure function of its inputs.
   */
  private async buildPolicyContext(
    user: UserEntity,
    localDate: string,
  ): Promise<PolicyContext> {
    const [preferences, subscription, deviceCount, callsToday, lastCall, interventions] =
      await Promise.all([
        this.preferences.findOne({ where: { userId: user.id } }),
        this.subscriptions.findOne({
          where: { userId: user.id, status: SubscriptionStatus.ACTIVE },
        }),
        this.deviceTokens.count({ where: { userId: user.id, isActive: true } }),
        this.countCallsToday(user.id, localDate),
        this.findLastCall(user.id),
        this.countInterventionsToday(user.id, localDate),
      ]);

    const localTime = new Intl.DateTimeFormat('en-GB', {
      timeZone: user.timezone,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date());

    return {
      userActive: user.isActive,
      callOptIn: user.callOptIn,
      callOptInAt: user.callOptInAt,
      // A paid plan or an active subscription row entitles calls. Both are
      // checked because `users.plan` is the fast path and the subscription is
      // the authority once payments are live (Phase 9).
      callEntitled:
        user.plan !== UserPlan.FREE || subscription !== null,
      phone: user.phone,
      whatsappNumber: user.whatsappNumber,
      hasActivePushDevice: deviceCount > 0,
      callWindowStart: user.callWindowStart,
      callWindowEnd: user.callWindowEnd,
      maxCallsPerDay: user.maxCallsPerDay,
      callsMadeToday: callsToday,
      minutesSinceLastCall: lastCall
        ? Math.floor((Date.now() - lastCall.getTime()) / 60_000)
        : null,
      pushEnabled: preferences?.pushEnabled ?? true,
      whatsappEnabled: preferences?.whatsappEnabled ?? false,
      quietHoursStart: preferences?.quietHoursStart ?? null,
      quietHoursEnd: preferences?.quietHoursEnd ?? null,
      localTime,
      interventionsToday: interventions,
    };
  }

  private async countCallsToday(userId: string, localDate: string): Promise<number> {
    // A day either side of the local date, then trusted to the call window
    // check — call_logs stores instants, not local dates.
    return this.callLogs.count({
      where: {
        userId,
        triggeredAt: MoreThan(new Date(`${addDays(localDate, -1)}T00:00:00Z`)),
      },
    });
  }

  private async findLastCall(userId: string): Promise<Date | null> {
    const last = await this.callLogs.findOne({
      where: { userId },
      order: { triggeredAt: 'DESC' },
    });
    return last?.triggeredAt ?? null;
  }

  private async countInterventionsToday(
    userId: string,
    localDate: string,
  ): Promise<number> {
    const since = new Date(`${localDate}T00:00:00Z`);
    const [calls, notifications] = await Promise.all([
      this.callLogs.count({ where: { userId, triggeredAt: MoreThan(since) } }),
      this.notificationLogs.count({ where: { userId, sentAt: MoreThan(since) } }),
    ]);
    return calls + notifications;
  }

  /** Misses for this habit in the recent window, used to escalate tone. */
  private async countRecentMisses(
    habitId: string,
    localDate: string,
  ): Promise<number> {
    return this.activities.count({
      where: {
        habitId,
        status: ActivityStatus.MISSED,
        scheduledDate: Between(addDays(localDate, -HISTORY_WINDOW_DAYS), localDate),
      },
    });
  }
}
