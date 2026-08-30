import { Inject, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { MoreThan, Repository } from 'typeorm';
import { AppLoggerService } from '@org/logger';
import { RedisKeys, RedisService, RedisTtlSeconds } from '@org/redis';
import { EXCHANGES, EventPublisher } from '@org/rabbitmq';
import { CallLogEntity, HabitEntity, UserEntity } from '@org/database';
import type { CallProvider } from '@org/shared';
import {
  CALL_PROVIDER,
  CALL_STARTED_ROUTING_KEY,
  CALL_FAILED_ROUTING_KEY,
  CallStatus,
  CallStatusUpdate,
  CallTriggerEvent,
  NOTIFICATION_WHATSAPP_ROUTING_KEY,
  NotificationType,
  NotificationWhatsappEvent,
  localDateFor,
} from '@org/shared';
import { isWithinWindow } from '../accountability/policy';

export interface CallOutcome {
  placed: boolean;
  reason?: string;
  callLogId?: string;
}

@Injectable()
export class CallsService {
  constructor(
    @InjectRepository(CallLogEntity)
    private readonly callLogs: Repository<CallLogEntity>,
    @InjectRepository(UserEntity)
    private readonly users: Repository<UserEntity>,
    @InjectRepository(HabitEntity)
    private readonly habits: Repository<HabitEntity>,
    @Inject(CALL_PROVIDER)
    private readonly provider: CallProvider,
    private readonly redis: RedisService,
    private readonly publisher: EventPublisher,
    private readonly logger: AppLoggerService,
  ) {
    this.logger.setContext(CallsService.name);
  }

  /**
   * Places one accountability call.
   *
   * The eligibility checks the engine already ran are **re-run here** against
   * the live row. Decision and dispatch are separated by a queue, and in that
   * gap a user can revoke consent, hit their daily limit from another habit's
   * intervention, or simply have the call window close. Re-checking closes that
   * race — the last word on whether to dial belongs to the code about to dial.
   */
  async placeCall(event: CallTriggerEvent): Promise<CallOutcome> {
    const user = await this.users.findOne({ where: { id: event.userId } });

    if (!user || !user.isActive) {
      return this.refuse(event, 'user_unavailable');
    }

    // Consent can be withdrawn between the decision and now.
    if (!user.callOptIn || user.callOptInAt === null) {
      return this.refuse(event, 'consent_withdrawn');
    }

    const localTime = this.localTimeFor(user.timezone);
    if (!isWithinWindow(localTime, user.callWindowStart, user.callWindowEnd)) {
      return this.refuse(event, 'outside_call_window');
    }

    // Re-counted from `call_logs`, not trusted from the event: another habit's
    // intervention may have consumed the allowance since the decision.
    const callsToday = await this.countCallsToday(user.id, user.timezone);
    if (callsToday >= user.maxCallsPerDay) {
      return this.refuse(event, 'daily_call_limit_reached');
    }

    // A Redis counter guards the narrow window where two calls are dispatched
    // concurrently and both read the same `call_logs` count.
    if (!(await this.claimDailySlot(user.id, user.timezone, user.maxCallsPerDay))) {
      return this.refuse(event, 'daily_call_limit_reached');
    }

    const habit = await this.habits.findOne({ where: { id: event.habitId } });

    const log = await this.callLogs.save(
      this.callLogs.create({
        userId: user.id,
        habitId: event.habitId,
        provider: this.provider.providerName,
        status: CallStatus.INITIATED,
      }),
    );

    const result = await this.provider.placeCall({
      userId: user.id,
      habitId: event.habitId,
      phone: user.phone,
      script: habit
        ? `You committed to ${habit.title}. There is still time today.`
        : undefined,
    });

    log.callSid = result.providerCallId || null;
    log.status = result.status;
    await this.callLogs.save(log);

    if (result.status === CallStatus.FAILED) {
      // The call could not be placed at all. Fall back to a channel that can
      // still reach the user rather than dropping the intervention entirely.
      await this.sendFallback(user, habit?.title ?? 'your habit', log);

      await this.publisher.publish(
        EXCHANGES.CALL,
        CALL_FAILED_ROUTING_KEY,
        { userId: user.id, habitId: event.habitId, callLogId: log.id, providerCallId: '' },
        { eventId: `call.failed:${log.id}` },
      );

      this.logger.error('Call failed; fallback sent', undefined, {
        callLogId: log.id,
        provider: this.provider.providerName,
      });
      return { placed: false, reason: 'provider_failed', callLogId: log.id };
    }

    await this.publisher.publish(
      EXCHANGES.CALL,
      CALL_STARTED_ROUTING_KEY,
      {
        userId: user.id,
        habitId: event.habitId,
        callLogId: log.id,
        providerCallId: result.providerCallId,
      },
      { eventId: `call.started:${log.id}` },
    );

    this.logger.log('Call placed', {
      callLogId: log.id,
      provider: this.provider.providerName,
      status: result.status,
    });

    return { placed: true, callLogId: log.id };
  }

  /**
   * Applies a provider status webhook to the matching `call_logs` row.
   *
   * A status this service did not ask for is ignored rather than creating a
   * row: an unknown call id means either a replay, a spoofed request, or a call
   * from another environment sharing the account.
   */
  async applyStatusUpdate(update: CallStatusUpdate): Promise<boolean> {
    const log = await this.callLogs.findOne({
      where: { callSid: update.providerCallId },
    });

    if (!log) {
      this.logger.warn('Status update for an unknown call id; ignoring', {
        providerCallId: update.providerCallId,
      });
      return false;
    }

    log.status = update.status;
    if (update.durationSecs !== undefined) log.durationSecs = update.durationSecs;
    if (update.answeredAt) log.answeredAt = update.answeredAt;
    if (update.endedAt) log.endedAt = update.endedAt;

    await this.callLogs.save(log);

    // A call that rang out or was declined still leaves the user un-nudged, so
    // the fallback fires here too — not only on a provider-level failure.
    const unanswered =
      update.status === CallStatus.MISSED ||
      update.status === CallStatus.BUSY ||
      update.status === CallStatus.FAILED;

    if (unanswered && !log.fallbackSent) {
      const user = await this.users.findOne({ where: { id: log.userId } });
      const habit = log.habitId
        ? await this.habits.findOne({ where: { id: log.habitId } })
        : null;

      if (user) {
        await this.sendFallback(user, habit?.title ?? 'your habit', log);
      }
    }

    this.logger.log('Call status updated', {
      callLogId: log.id,
      status: update.status,
    });
    return true;
  }

  /**
   * Sends the post-call fallback, once per call.
   *
   * `fallbackSent` is persisted so a redelivered webhook — or a webhook
   * arriving after the failure path already fell back — cannot produce a second
   * message.
   */
  private async sendFallback(
    user: UserEntity,
    habitTitle: string,
    log: CallLogEntity,
  ): Promise<void> {
    if (log.fallbackSent) {
      return;
    }

    const payload: NotificationWhatsappEvent = {
      userId: user.id,
      phone: user.whatsappNumber ?? user.phone,
      template: NotificationType.CALL_FOLLOWUP,
      params: {
        habitTitle,
        message: `We tried to reach you about ${habitTitle}. There is still time today.`,
      },
    };

    await this.publisher.publish(
      EXCHANGES.NOTIFICATION,
      NOTIFICATION_WHATSAPP_ROUTING_KEY,
      payload,
      { eventId: `call-fallback:${log.id}` },
    );

    log.fallbackSent = true;
    await this.callLogs.save(log);
  }

  /**
   * Atomically reserves one of the day's call slots.
   *
   * `INCR` returns the post-increment value, so the first caller past the limit
   * sees it and steps back — closing the read-then-write race that two
   * concurrent dispatches would otherwise hit against `call_logs`.
   */
  private async claimDailySlot(
    userId: string,
    timezone: string,
    maxPerDay: number,
  ): Promise<boolean> {
    const key = RedisKeys.rateLimitCall(userId, localDateFor(new Date(), timezone));

    try {
      const count = await this.redis.incr(key, RedisTtlSeconds.RATE_LIMIT_CALL);
      return count <= maxPerDay;
    } catch (err) {
      // Redis down. The `call_logs` count above already passed, so allow the
      // call rather than silencing the product's most important intervention;
      // the durable limit still bounds it.
      this.logger.error(
        'Could not claim a call slot; relying on the call_logs count',
        (err as Error).stack,
      );
      return true;
    }
  }

  private async countCallsToday(userId: string, timezone: string): Promise<number> {
    const localMidnight = new Date(
      `${localDateFor(new Date(), timezone)}T00:00:00Z`,
    );
    return this.callLogs.count({
      where: { userId, triggeredAt: MoreThan(localMidnight) },
    });
  }

  private localTimeFor(timezone: string): string {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date());
  }

  private refuse(event: CallTriggerEvent, reason: string): CallOutcome {
    this.logger.log('Call refused at dispatch time', {
      habitId: event.habitId,
      reason,
    });
    return { placed: false, reason };
  }
}
