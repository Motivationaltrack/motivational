import { Injectable } from '@nestjs/common';
import { Nack, RabbitSubscribe } from '@golevelup/nestjs-rabbitmq';
import type { ConsumeMessage } from 'amqplib';
import { AppLoggerService } from '@org/logger';
import type { EventEnvelope } from '@org/rabbitmq';
import {
  DEAD_LETTER_QUEUES,
  EXCHANGES,
  MAX_RETRY_ATTEMPTS,
  QUEUES,
} from '@org/rabbitmq';
import type {
  NotificationPushEvent,
  NotificationSmsEvent,
  NotificationWhatsappEvent,
  ReminderTriggerEvent,
} from '@org/shared';
import {
  NOTIFICATION_PUSH_ROUTING_KEY,
  NOTIFICATION_SMS_ROUTING_KEY,
  NOTIFICATION_WHATSAPP_ROUTING_KEY,
  NotificationChannel,
  NotificationType,
  REMINDER_TRIGGER_ROUTING_KEY,
} from '@org/shared';
import { DispatchService } from './dispatch.service';

const RETRY_HEADER = 'x-map-retry-count';

@Injectable()
export class NotificationConsumer {
  constructor(
    private readonly dispatch: DispatchService,
    private readonly logger: AppLoggerService,
  ) {
    this.logger.setContext(NotificationConsumer.name);
  }

  @RabbitSubscribe({
    exchange: EXCHANGES.NOTIFICATION,
    routingKey: NOTIFICATION_PUSH_ROUTING_KEY,
    queue: QUEUES.NOTIFICATION_PUSH,
    queueOptions: {
      durable: true,
      deadLetterExchange: '',
      deadLetterRoutingKey: DEAD_LETTER_QUEUES.NOTIFICATION_PUSH,
    },
  })
  async handlePush(
    envelope: EventEnvelope<NotificationPushEvent>,
    msg: ConsumeMessage,
  ): Promise<void | Nack> {
    return this.run(envelope, msg, 'push', async (payload) => {
      await this.dispatch.dispatch({
        userId: payload.userId,
        channel: NotificationChannel.PUSH,
        type: payload.type ?? NotificationType.MISSED,
        title: payload.title,
        body: payload.body,
        habitId: payload.data?.habitId,
        params: { habitTitle: payload.title, message: payload.body },
        idempotencyKey: envelope.eventId,
      });
    });
  }

  @RabbitSubscribe({
    exchange: EXCHANGES.NOTIFICATION,
    routingKey: NOTIFICATION_WHATSAPP_ROUTING_KEY,
    queue: QUEUES.NOTIFICATION_WHATSAPP,
    queueOptions: {
      durable: true,
      deadLetterExchange: '',
      deadLetterRoutingKey: DEAD_LETTER_QUEUES.NOTIFICATION_WHATSAPP,
    },
  })
  async handleWhatsapp(
    envelope: EventEnvelope<NotificationWhatsappEvent>,
    msg: ConsumeMessage,
  ): Promise<void | Nack> {
    return this.run(envelope, msg, 'whatsapp', async (payload) => {
      await this.dispatch.dispatch({
        userId: payload.userId,
        channel: NotificationChannel.WHATSAPP,
        type: payload.template ?? NotificationType.MISSED,
        body: payload.params?.message ?? '',
        params: payload.params ?? {},
        recipient: payload.phone,
        idempotencyKey: envelope.eventId,
      });
    });
  }

  @RabbitSubscribe({
    exchange: EXCHANGES.NOTIFICATION,
    routingKey: NOTIFICATION_SMS_ROUTING_KEY,
    queue: QUEUES.NOTIFICATION_SMS,
    queueOptions: {
      durable: true,
      deadLetterExchange: '',
      deadLetterRoutingKey: DEAD_LETTER_QUEUES.NOTIFICATION_SMS,
    },
  })
  async handleSms(
    envelope: EventEnvelope<NotificationSmsEvent>,
    msg: ConsumeMessage,
  ): Promise<void | Nack> {
    return this.run(envelope, msg, 'sms', async (payload) => {
      await this.dispatch.dispatch({
        userId: payload.userId,
        channel: NotificationChannel.SMS,
        type: NotificationType.MISSED,
        body: payload.message,
        recipient: payload.phone,
        idempotencyKey: envelope.eventId,
      });
    });
  }

  /**
   * Pre-deadline reminders. A separate path from the missed-habit flow: a
   * reminder is a nudge before the fact, not an intervention after it, and it
   * carries no DLQ — a lost reminder is a far smaller harm than the operational
   * weight of a queue nobody drains.
   */
  @RabbitSubscribe({
    exchange: EXCHANGES.SCHEDULER,
    routingKey: REMINDER_TRIGGER_ROUTING_KEY,
    queue: QUEUES.REMINDER_TRIGGER,
    queueOptions: { durable: true },
  })
  async handleReminder(
    envelope: EventEnvelope<ReminderTriggerEvent>,
    msg: ConsumeMessage,
  ): Promise<void | Nack> {
    return this.run(envelope, msg, 'reminder', async (payload) => {
      await this.dispatch.dispatch({
        userId: payload.userId,
        channel: NotificationChannel.PUSH,
        type: NotificationType.REMINDER,
        body: `Due at ${payload.scheduledTime.slice(0, 5)}.`,
        habitId: payload.habitId,
        params: { scheduledTime: payload.scheduledTime.slice(0, 5) },
        idempotencyKey: envelope.eventId,
      });
    });
  }

  /**
   * Shared envelope handling: validate, run, and classify any failure.
   *
   * Every consumer routes through this so the retry/dead-letter policy is
   * defined once. A handler that threw its own way would quietly diverge.
   */
  private async run<T extends { userId?: unknown }>(
    envelope: EventEnvelope<T>,
    msg: ConsumeMessage,
    label: string,
    handler: (payload: T) => Promise<void>,
  ): Promise<void | Nack> {
    if (!this.hasUserId(envelope)) {
      this.logger.error(`Malformed ${label} message; dead-lettering`, undefined, {
        eventId: (envelope as { eventId?: string })?.eventId,
      });
      return new Nack(false);
    }

    const attempt = this.attemptOf(msg);

    try {
      await handler(envelope.payload);
    } catch (err) {
      if (attempt >= MAX_RETRY_ATTEMPTS) {
        this.logger.error(
          `${label} failed ${attempt} times; dead-lettering`,
          (err as Error).stack,
          { eventId: envelope.eventId },
        );
        return new Nack(false);
      }

      this.logger.error(
        `${label} failed (attempt ${attempt}); requeueing`,
        (err as Error).stack,
        { eventId: envelope.eventId },
      );
      return new Nack(true);
    }
  }

  /** The one field every notification payload must carry to be actionable. */
  private hasUserId<T>(envelope: unknown): envelope is EventEnvelope<T> {
    if (!envelope || typeof envelope !== 'object') return false;

    const payload = (envelope as EventEnvelope<{ userId?: unknown }>).payload;
    return Boolean(payload) && typeof payload?.userId === 'string';
  }

  private attemptOf(msg: ConsumeMessage): number {
    const raw = msg?.properties?.headers?.[RETRY_HEADER];
    const parsed = typeof raw === 'number' ? raw : Number(raw ?? 0);
    return Number.isFinite(parsed) ? parsed + 1 : 1;
  }
}
