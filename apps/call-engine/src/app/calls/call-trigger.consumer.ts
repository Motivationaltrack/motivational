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
import type { CallTriggerEvent } from '@org/shared';
import { CALL_TRIGGER_ROUTING_KEY } from '@org/shared';
import { CallsService } from './calls.service';

const RETRY_HEADER = 'x-map-retry-count';

/**
 * Executes call requests.
 *
 * Deliberately a separate queue from the decision: placing a call talks to a
 * third party over the network and can be slow or fail, and that must not block
 * or retry the decision step behind it.
 */
@Injectable()
export class CallTriggerConsumer {
  constructor(
    private readonly calls: CallsService,
    private readonly logger: AppLoggerService,
  ) {
    this.logger.setContext(CallTriggerConsumer.name);
  }

  @RabbitSubscribe({
    exchange: EXCHANGES.CALL,
    routingKey: CALL_TRIGGER_ROUTING_KEY,
    queue: QUEUES.CALL_TRIGGER,
    queueOptions: {
      durable: true,
      deadLetterExchange: '',
      deadLetterRoutingKey: DEAD_LETTER_QUEUES.CALL_TRIGGER,
    },
  })
  async handle(
    envelope: EventEnvelope<CallTriggerEvent>,
    msg: ConsumeMessage,
  ): Promise<void | Nack> {
    if (!this.isValid(envelope)) {
      this.logger.error('Malformed call.trigger message; dead-lettering', undefined, {
        eventId: (envelope as { eventId?: string })?.eventId,
      });
      return new Nack(false);
    }

    const attempt = this.attemptOf(msg);

    try {
      const outcome = await this.calls.placeCall(envelope.payload);

      this.logger.log('call.trigger handled', {
        eventId: envelope.eventId,
        placed: outcome.placed,
        reason: outcome.reason,
      });
    } catch (err) {
      if (attempt >= MAX_RETRY_ATTEMPTS) {
        this.logger.error(
          `call.trigger failed ${attempt} times; dead-lettering`,
          (err as Error).stack,
          { eventId: envelope.eventId },
        );
        return new Nack(false);
      }

      this.logger.error(
        `call.trigger failed (attempt ${attempt}); requeueing`,
        (err as Error).stack,
        { eventId: envelope.eventId },
      );
      return new Nack(true);
    }
  }

  private isValid(envelope: unknown): envelope is EventEnvelope<CallTriggerEvent> {
    if (!envelope || typeof envelope !== 'object') return false;

    const payload = (envelope as EventEnvelope<CallTriggerEvent>).payload;
    if (!payload || typeof payload !== 'object') return false;

    return (
      typeof payload.userId === 'string' &&
      typeof payload.habitId === 'string' &&
      typeof payload.phone === 'string'
    );
  }

  private attemptOf(msg: ConsumeMessage): number {
    const raw = msg?.properties?.headers?.[RETRY_HEADER];
    const parsed = typeof raw === 'number' ? raw : Number(raw ?? 0);
    return Number.isFinite(parsed) ? parsed + 1 : 1;
  }
}
