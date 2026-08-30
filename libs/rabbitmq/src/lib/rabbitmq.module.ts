import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { RabbitMQModule as GolevelupRabbitMQModule } from '@golevelup/nestjs-rabbitmq';
import { LoggerModule } from '@org/logger';
import {
  DEAD_LETTER_QUEUES,
  EXCHANGES,
  EXCHANGE_TYPES,
} from './rabbitmq.constants';
import { EventPublisher } from './event-publisher.service';

/**
 * Declares the exchange topology centrally; individual services declare their
 * own queues/bindings via `@RabbitSubscribe` at the consumer site (golevelup's
 * decentralized-consumer pattern) using the queue name constants from
 * `rabbitmq.constants.ts` — never a hardcoded string.
 */
@Module({
  imports: [
    ConfigModule,
    LoggerModule,
    GolevelupRabbitMQModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        uri: config.get<string>('RABBITMQ_URI', 'amqp://admin:admin@localhost:5672'),
        exchanges: Object.values(EXCHANGES).map((name) => ({
          name,
          type: EXCHANGE_TYPES[name],
        })),
        // Dead-letter queues are declared centrally rather than at a consumer.
        // A DLQ has no consumer by definition, so nothing would ever declare it
        // — and a message dead-lettered to a queue that does not exist is
        // silently dropped by the default exchange, which is the one outcome a
        // DLQ exists to prevent.
        queues: Object.values(DEAD_LETTER_QUEUES).map((name) => ({
          name,
          createQueueIfNotExists: true,
          options: { durable: true },
        })),
        connectionInitOptions: { wait: false },
      }),
    }),
  ],
  providers: [EventPublisher],
  exports: [GolevelupRabbitMQModule, EventPublisher],
})
export class RabbitmqModule {}
