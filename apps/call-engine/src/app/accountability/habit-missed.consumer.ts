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
import type { HabitMissedEvent } from '@org/shared';
import { HABIT_MISSED_ROUTING_KEY } from '@org/shared';
import { AccountabilityService } from './accountability.service';

/** Header carrying our own retry count, independent of broker redelivery flags. */
const RETRY_HEADER = 'x-map-retry-count';

@Injectable()
export class HabitMissedConsumer {
  constructor(
    private readonly accountability: AccountabilityService,
    private readonly logger: AppLoggerService,
  ) {
    this.logger.setContext(HabitMissedConsumer.name);
  }

  /**
   * Consumes `habit.missed` and decides the intervention.
   *
   * The queue is declared with a dead-letter exchange so a message that cannot
   * be processed ends up somewhere inspectable rather than being dropped or
   * redelivered forever.
   */
  @RabbitSubscribe({
    exchange: EXCHANGES.HABIT,
    routingKey: HABIT_MISSED_ROUTING_KEY,
    queue: QUEUES.HABIT_MISSED,
    queueOptions: {
      durable: true,
      deadLetterExchange: '',
      deadLetterRoutingKey: DEAD_LETTER_QUEUES.HABIT_MISSED,
    },
  })
  async handle(
    envelope: EventEnvelope<HabitMissedEvent>,
    amqpMsg: ConsumeMessage,
  ): Promise<void | Nack> {
    // Malformed messages are dead-lettered immediately, never retried: a
    // payload that does not parse will not parse on the fifth attempt either,
    // and retrying it just blocks the queue behind it.
    if (!this.isValid(envelope)) {
      this.logger.error('Malformed habit.missed message; dead-lettering', undefined, {
        eventId: (envelope as { eventId?: string })?.eventId,
      });
      return new Nack(false);
    }

    const attempt = this.attemptOf(amqpMsg);

    try {
      const outcome = await this.accountability.handleMissedHabit(envelope.payload);

      this.logger.log('habit.missed handled', {
        eventId: envelope.eventId,
        habitId: outcome.habitId,
        channel: outcome.channel,
        dispatched: outcome.dispatched,
      });
    } catch (err) {
      if (attempt >= MAX_RETRY_ATTEMPTS) {
        this.logger.error(
          `habit.missed failed ${attempt} times; dead-lettering`,
          (err as Error).stack,
          { eventId: envelope.eventId, habitId: envelope.payload.habitId },
        );
        // Drop from this queue into the DLQ rather than requeueing forever.
        return new Nack(false);
      }

      this.logger.error(
        `habit.missed failed (attempt ${attempt}); requeueing`,
        (err as Error).stack,
        { eventId: envelope.eventId, habitId: envelope.payload.habitId },
      );
      return new Nack(true);
    }
  }

  /**
   * Structural validation before touching the payload. The consumer is the
   * trust boundary for anything on the queue — a publisher bug, an old message
   * from a previous schema, or hand-injected traffic all arrive the same way.
   */
  private isValid(
    envelope: unknown,
  ): envelope is EventEnvelope<HabitMissedEvent> {
    if (!envelope || typeof envelope !== 'object') return false;

    const payload = (envelope as EventEnvelope<HabitMissedEvent>).payload;
    if (!payload || typeof payload !== 'object') return false;

    return (
      typeof payload.userId === 'string' &&
      typeof payload.habitId === 'string' &&
      typeof payload.goalId === 'string' &&
      typeof payload.priority === 'number'
    );
  }

  /** 1-based attempt number, read from our own header. */
  private attemptOf(msg: ConsumeMessage): number {
    const raw = msg?.properties?.headers?.[RETRY_HEADER];
    const parsed = typeof raw === 'number' ? raw : Number(raw ?? 0);
    return Number.isFinite(parsed) ? parsed + 1 : 1;
  }
}
