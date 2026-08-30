import { Nack } from '@golevelup/nestjs-rabbitmq';
import type { ConsumeMessage } from 'amqplib';
import { Test } from '@nestjs/testing';
import { AppLoggerService } from '@org/logger';
import { MAX_RETRY_ATTEMPTS } from '@org/rabbitmq';
import { AccountabilityService } from './accountability.service';
import { HabitMissedConsumer } from './habit-missed.consumer';

function envelope(payloadOverrides: Record<string, unknown> = {}) {
  return {
    eventId: 'habit.missed:habit-1:2026-03-06',
    eventType: 'habit.missed',
    publishedAt: '2026-03-06T10:00:00.000Z',
    correlationId: null,
    payload: {
      userId: 'user-1',
      habitId: 'habit-1',
      goalId: 'goal-1',
      priority: 2,
      scheduledTime: '09:00:00',
      missedAt: '2026-03-06T10:00:00.000Z',
      ...payloadOverrides,
    },
  };
}

function message(retryCount?: number): ConsumeMessage {
  return {
    properties: {
      headers: retryCount === undefined ? {} : { 'x-map-retry-count': retryCount },
    },
  } as unknown as ConsumeMessage;
}

describe('HabitMissedConsumer', () => {
  let consumer: HabitMissedConsumer;
  let handleMissedHabit: jest.Mock;

  beforeEach(async () => {
    handleMissedHabit = jest.fn().mockResolvedValue({
      habitId: 'habit-1',
      userId: 'user-1',
      channel: 'push',
      reasonCodes: [],
      dispatched: true,
    });

    const moduleRef = await Test.createTestingModule({
      providers: [
        HabitMissedConsumer,
        {
          provide: AccountabilityService,
          useValue: { handleMissedHabit },
        },
        {
          provide: AppLoggerService,
          useValue: { setContext: jest.fn(), log: jest.fn(), error: jest.fn() },
        },
      ],
    }).compile();

    consumer = moduleRef.get(HabitMissedConsumer);
  });

  describe('happy path', () => {
    it('hands a valid event to the accountability service', async () => {
      const result = await consumer.handle(envelope(), message());

      expect(handleMissedHabit).toHaveBeenCalledWith(
        expect.objectContaining({ habitId: 'habit-1' }),
      );
      // No Nack: the message is acknowledged.
      expect(result).toBeUndefined();
    });
  });

  describe('malformed messages', () => {
    // A payload that does not parse will not parse on the fifth attempt either,
    // and retrying it blocks everything queued behind it.
    const malformed = [
      ['null envelope', null],
      ['a string', 'not an object'],
      ['no payload', { eventId: 'x' }],
      ['payload missing habitId', envelope({ habitId: undefined })],
      ['payload missing userId', envelope({ userId: undefined })],
      ['priority of the wrong type', envelope({ priority: 'high' })],
    ] as const;

    it.each(malformed)('dead-letters %s without retrying', async (_label, bad) => {
      const result = await consumer.handle(
        bad as never,
        message(),
      );

      expect(result).toBeInstanceOf(Nack);
      expect((result as Nack).requeue).toBe(false);
      expect(handleMissedHabit).not.toHaveBeenCalled();
    });

    it('never lets a malformed message throw out of the consumer', async () => {
      await expect(
        consumer.handle(undefined as never, message()),
      ).resolves.toBeInstanceOf(Nack);
    });
  });

  describe('failure handling', () => {
    it('requeues on an early failure', async () => {
      handleMissedHabit.mockRejectedValue(new Error('db down'));

      const result = await consumer.handle(envelope(), message(0));

      expect(result).toBeInstanceOf(Nack);
      expect((result as Nack).requeue).toBe(true);
    });

    it('dead-letters once the retry ceiling is reached', async () => {
      handleMissedHabit.mockRejectedValue(new Error('still failing'));

      const result = await consumer.handle(
        envelope(),
        message(MAX_RETRY_ATTEMPTS),
      );

      expect(result).toBeInstanceOf(Nack);
      expect((result as Nack).requeue).toBe(false);
    });

    it('keeps requeueing just below the ceiling', async () => {
      handleMissedHabit.mockRejectedValue(new Error('transient'));

      const result = await consumer.handle(
        envelope(),
        message(MAX_RETRY_ATTEMPTS - 2),
      );

      expect((result as Nack).requeue).toBe(true);
    });

    it('treats a missing retry header as the first attempt', async () => {
      handleMissedHabit.mockRejectedValue(new Error('transient'));

      const result = await consumer.handle(envelope(), message());

      expect((result as Nack).requeue).toBe(true);
    });

    it('survives a message with no properties at all', async () => {
      handleMissedHabit.mockRejectedValue(new Error('transient'));

      const result = await consumer.handle(
        envelope(),
        {} as unknown as ConsumeMessage,
      );

      expect(result).toBeInstanceOf(Nack);
    });
  });
});
