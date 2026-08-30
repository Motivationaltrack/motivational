import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { AppLoggerService } from '@org/logger';
import { RedisService } from '@org/redis';
import { EventPublisher } from '@org/rabbitmq';
import { CallLogEntity, HabitEntity, UserEntity } from '@org/database';
import { CALL_PROVIDER, CallStatus, CallTriggerEvent } from '@org/shared';
import { CallsService } from './calls.service';

const USER_ID = 'a8b4c7e7-e66d-47b7-a114-aa6b0a72dfa3';
const HABIT_ID = '2c9a7b41-5e8d-4c1a-b3f6-9d0e4a7c1b28';

function buildUser(overrides: Partial<UserEntity> = {}): UserEntity {
  return {
    id: USER_ID,
    isActive: true,
    phone: '+919810000001',
    whatsappNumber: null,
    callOptIn: true,
    callOptInAt: new Date('2026-01-01T00:00:00Z'),
    // Wide open, so tests narrow it deliberately rather than fighting the clock.
    callWindowStart: '00:00:00',
    callWindowEnd: '23:59:59',
    maxCallsPerDay: 3,
    timezone: 'UTC',
    ...overrides,
  } as UserEntity;
}

const trigger: CallTriggerEvent = {
  userId: USER_ID,
  habitId: HABIT_ID,
  priority: 1,
  phone: '+919810000001',
  callWindowStart: '00:00:00',
  callWindowEnd: '23:59:59',
  maxCallsPerDay: 3,
};

describe('CallsService', () => {
  let service: CallsService;
  let userFindOne: jest.Mock;
  let callCount: jest.Mock;
  let callSave: jest.Mock;
  let callFindOne: jest.Mock;
  let placeCall: jest.Mock;
  let redisIncr: jest.Mock;
  let publish: jest.Mock;

  beforeEach(async () => {
    userFindOne = jest.fn().mockResolvedValue(buildUser());
    callCount = jest.fn().mockResolvedValue(0);
    callSave = jest.fn().mockImplementation(async (row) => ({ id: 'call-1', ...row }));
    callFindOne = jest.fn().mockResolvedValue(null);
    placeCall = jest.fn().mockResolvedValue({
      providerCallId: 'mock-call-1',
      status: CallStatus.INITIATED,
    });
    redisIncr = jest.fn().mockResolvedValue(1);
    publish = jest.fn().mockResolvedValue(true);

    const moduleRef = await Test.createTestingModule({
      providers: [
        CallsService,
        {
          provide: getRepositoryToken(CallLogEntity),
          useValue: {
            count: callCount,
            save: callSave,
            findOne: callFindOne,
            create: (row: unknown) => row,
          },
        },
        { provide: getRepositoryToken(UserEntity), useValue: { findOne: userFindOne } },
        {
          provide: getRepositoryToken(HabitEntity),
          useValue: { findOne: jest.fn().mockResolvedValue({ id: HABIT_ID, title: 'Study' }) },
        },
        {
          provide: CALL_PROVIDER,
          useValue: { providerName: 'mock', placeCall },
        },
        { provide: RedisService, useValue: { incr: redisIncr } },
        { provide: EventPublisher, useValue: { publish } },
        {
          provide: AppLoggerService,
          useValue: {
            setContext: jest.fn(),
            log: jest.fn(),
            warn: jest.fn(),
            error: jest.fn(),
          },
        },
      ],
    }).compile();

    service = moduleRef.get(CallsService);
  });

  describe('placing a call', () => {
    it('places the call and records it', async () => {
      const outcome = await service.placeCall(trigger);

      expect(outcome.placed).toBe(true);
      expect(placeCall).toHaveBeenCalledWith(
        expect.objectContaining({ phone: '+919810000001' }),
      );
      expect(callSave).toHaveBeenCalled();
    });

    it('publishes call.started', async () => {
      await service.placeCall(trigger);

      expect(publish).toHaveBeenCalledWith(
        expect.anything(),
        'call.started',
        expect.objectContaining({ userId: USER_ID }),
        expect.anything(),
      );
    });

    it('never reports a mocked call as answered', async () => {
      // A call this process did not place cannot be known to be answered.
      const outcome = await service.placeCall(trigger);

      expect(outcome.placed).toBe(true);
      expect(callSave).toHaveBeenCalledWith(
        expect.objectContaining({ status: CallStatus.INITIATED }),
      );
    });
  });

  describe('re-checking eligibility at dispatch time', () => {
    // Decision and dispatch are separated by a queue; anything can change in
    // between, so the engine's checks are re-run against the live row.
    it('refuses when consent was withdrawn after the decision', async () => {
      userFindOne.mockResolvedValue(buildUser({ callOptIn: false }));

      const outcome = await service.placeCall(trigger);

      expect(outcome.placed).toBe(false);
      expect(outcome.reason).toBe('consent_withdrawn');
      expect(placeCall).not.toHaveBeenCalled();
    });

    it('refuses when the consent timestamp is missing', async () => {
      userFindOne.mockResolvedValue(buildUser({ callOptInAt: null }));

      const outcome = await service.placeCall(trigger);

      expect(outcome.reason).toBe('consent_withdrawn');
    });

    it('refuses when the call window has closed since the decision', async () => {
      userFindOne.mockResolvedValue(
        buildUser({ callWindowStart: '00:00:00', callWindowEnd: '00:00:01' }),
      );

      const outcome = await service.placeCall(trigger);

      expect(outcome.reason).toBe('outside_call_window');
      expect(placeCall).not.toHaveBeenCalled();
    });

    it('refuses when another habit consumed the daily allowance', async () => {
      callCount.mockResolvedValue(3);

      const outcome = await service.placeCall(trigger);

      expect(outcome.reason).toBe('daily_call_limit_reached');
      expect(placeCall).not.toHaveBeenCalled();
    });

    it('refuses when a concurrent dispatch won the last slot', async () => {
      // call_logs still reads under the limit, but the atomic counter does not.
      callCount.mockResolvedValue(2);
      redisIncr.mockResolvedValue(4);

      const outcome = await service.placeCall(trigger);

      expect(outcome.reason).toBe('daily_call_limit_reached');
      expect(placeCall).not.toHaveBeenCalled();
    });

    it('refuses to call a deactivated user', async () => {
      userFindOne.mockResolvedValue(buildUser({ isActive: false }));

      expect((await service.placeCall(trigger)).reason).toBe('user_unavailable');
    });

    it('proceeds when Redis is down, since the durable count already passed', async () => {
      redisIncr.mockRejectedValue(new Error('redis down'));

      const outcome = await service.placeCall(trigger);

      expect(outcome.placed).toBe(true);
    });
  });

  describe('provider failure', () => {
    it('falls back to another channel rather than dropping the intervention', async () => {
      placeCall.mockResolvedValue({
        providerCallId: '',
        status: CallStatus.FAILED,
      });

      const outcome = await service.placeCall(trigger);

      expect(outcome.placed).toBe(false);
      expect(publish).toHaveBeenCalledWith(
        expect.anything(),
        'notification.whatsapp',
        expect.anything(),
        expect.anything(),
      );
    });

    it('publishes call.failed', async () => {
      placeCall.mockResolvedValue({ providerCallId: '', status: CallStatus.FAILED });

      await service.placeCall(trigger);

      expect(publish).toHaveBeenCalledWith(
        expect.anything(),
        'call.failed',
        expect.anything(),
        expect.anything(),
      );
    });
  });

  describe('status webhooks', () => {
    it('applies a status to the matching call log', async () => {
      callFindOne.mockResolvedValue({
        id: 'call-1',
        userId: USER_ID,
        habitId: HABIT_ID,
        fallbackSent: false,
      });

      const accepted = await service.applyStatusUpdate({
        providerCallId: 'mock-call-1',
        status: CallStatus.ANSWERED,
        durationSecs: 42,
      });

      expect(accepted).toBe(true);
      expect(callSave).toHaveBeenCalledWith(
        expect.objectContaining({ status: CallStatus.ANSWERED, durationSecs: 42 }),
      );
    });

    it('ignores a status for a call it does not recognise', async () => {
      callFindOne.mockResolvedValue(null);

      const accepted = await service.applyStatusUpdate({
        providerCallId: 'unknown-call',
        status: CallStatus.ANSWERED,
      });

      expect(accepted).toBe(false);
      expect(callSave).not.toHaveBeenCalled();
    });

    it('sends a fallback when the call went unanswered', async () => {
      callFindOne.mockResolvedValue({
        id: 'call-1',
        userId: USER_ID,
        habitId: HABIT_ID,
        fallbackSent: false,
      });

      await service.applyStatusUpdate({
        providerCallId: 'mock-call-1',
        status: CallStatus.MISSED,
      });

      expect(publish).toHaveBeenCalledWith(
        expect.anything(),
        'notification.whatsapp',
        expect.anything(),
        expect.anything(),
      );
    });

    it('sends no fallback for an answered call', async () => {
      callFindOne.mockResolvedValue({
        id: 'call-1',
        userId: USER_ID,
        habitId: HABIT_ID,
        fallbackSent: false,
      });

      await service.applyStatusUpdate({
        providerCallId: 'mock-call-1',
        status: CallStatus.ANSWERED,
      });

      expect(publish).not.toHaveBeenCalledWith(
        expect.anything(),
        'notification.whatsapp',
        expect.anything(),
        expect.anything(),
      );
    });

    it('sends only one fallback across a redelivered webhook', async () => {
      callFindOne.mockResolvedValue({
        id: 'call-1',
        userId: USER_ID,
        habitId: HABIT_ID,
        fallbackSent: true,
      });

      await service.applyStatusUpdate({
        providerCallId: 'mock-call-1',
        status: CallStatus.MISSED,
      });

      expect(publish).not.toHaveBeenCalledWith(
        expect.anything(),
        'notification.whatsapp',
        expect.anything(),
        expect.anything(),
      );
    });
  });
});
