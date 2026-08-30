import { Injectable } from '@nestjs/common';
import { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import { AppLoggerService, getCurrentRequestId } from '@org/logger';

/** Envelope wrapped around every published payload. */
export interface EventEnvelope<T> {
  /** Stable per-event identity, used by consumers for idempotency. */
  eventId: string;
  /** Routing key the event was published under. */
  eventType: string;
  /** ISO timestamp of publication. */
  publishedAt: string;
  /** Correlation id, carried from the originating request where there is one. */
  correlationId: string | null;
  payload: T;
}

export interface PublishOptions {
  /**
   * Deterministic event id. Supply one derived from the domain fact (e.g.
   * `habit.missed:{habitId}:{date}`) so a republish after a crash carries the
   * *same* id and consumers can recognise it as a duplicate. Without it a
   * random id is generated, which makes the event unique every time.
   */
  eventId?: string;
}

/**
 * The single place events are published.
 *
 * Every service publishes through this rather than calling `AmqpConnection`
 * directly, so the envelope shape, the correlation id and the "publishing must
 * never break the request" policy are defined once instead of per caller.
 */
@Injectable()
export class EventPublisher {
  constructor(
    private readonly amqp: AmqpConnection,
    private readonly logger: AppLoggerService,
  ) {
    this.logger.setContext(EventPublisher.name);
  }

  /**
   * Publishes an event, returning whether it reached the broker.
   *
   * Failures are logged and swallowed rather than thrown. A domain action that
   * has already been committed — a habit marked missed, an activity written —
   * must not be reported as failed to the caller because the broker was
   * briefly unreachable. Callers that need delivery guarantees should record
   * their own outbox row; the return value is there so they can tell.
   */
  async publish<T>(
    exchange: string,
    routingKey: string,
    payload: T,
    options: PublishOptions = {},
  ): Promise<boolean> {
    const envelope: EventEnvelope<T> = {
      eventId: options.eventId ?? crypto.randomUUID(),
      eventType: routingKey,
      publishedAt: new Date().toISOString(),
      correlationId: getCurrentRequestId() ?? null,
      payload,
    };

    try {
      await this.amqp.publish(exchange, routingKey, envelope, {
        persistent: true,
        messageId: envelope.eventId,
        correlationId: envelope.correlationId ?? undefined,
        contentType: 'application/json',
      });

      this.logger.log('Event published', {
        exchange,
        routingKey,
        eventId: envelope.eventId,
      });
      return true;
    } catch (err) {
      this.logger.error(
        `Failed to publish ${routingKey} to ${exchange}`,
        (err as Error).stack,
        { exchange, routingKey, eventId: envelope.eventId },
      );
      return false;
    }
  }
}
