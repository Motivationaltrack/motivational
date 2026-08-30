import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { AppLoggerService } from '@org/logger';
import { RedisService } from '@org/redis';
import { EventPublisher } from '@org/rabbitmq';
import {
  DeviceTokenEntity,
  NotificationLogEntity,
  NotificationPreferenceEntity,
  UserEntity,
} from '@org/database';
import {
  NOTIFICATION_PROVIDERS,
  NotificationChannel,
  NotificationStatus,
  NotificationType,
} from '@org/shared';
import { DispatchService } from './dispatch.service';
import { TemplateService } from './template.service';

const USER_ID = 'a8b4c7e7-e66d-47b7-a114-aa6b0a72dfa3';

function request(overrides: Record<string, unknown> = {}) {
  return {
    userId: USER_ID,
    channel: NotificationChannel.PUSH,
    type: NotificationType.MISSED,
    body: 'You missed a habit.',
    title: 'Run 5km',
    idempotencyKey: 'push:habit-1:2026-03-06',
    ...overrides,
  } as Parameters<DispatchService['dispatch']>[0];
}

describe('DispatchService', () => {
  let service: DispatchService;
  let pushSend: jest.Mock;
  let whatsappSend: jest.Mock;
  let userFindOne: jest.Mock;
  let prefsFindOne: jest.Mock;
  let deviceFind: jest.Mock;
  let logSave: jest.Mock;
  let redisSetNx: jest.Mock;
  let redisDel: jest.Mock;
  let publish: jest.Mock;

  beforeEach(async () => {
    pushSend = jest.fn().mockResolvedValue({
      providerMessageId: 'mock-push-1',
      status: NotificationStatus.SENT,
    });
    whatsappSend = jest.fn().mockResolvedValue({
      providerMessageId: 'mock-wa-1',
      status: NotificationStatus.SENT,
    });
    userFindOne = jest.fn().mockResolvedValue({
      id: USER_ID,
      isActive: true,
      phone: '+919810000001',
      whatsappNumber: null,
      email: 'a@b.com',
    });
    prefsFindOne = jest.fn().mockResolvedValue({
      userId: USER_ID,
      pushEnabled: true,
      whatsappEnabled: true,
      smsEnabled: true,
    });
    deviceFind = jest.fn().mockResolvedValue([{ token: 'device-token-1' }]);
    logSave = jest.fn().mockImplementation(async (row) => row);
    redisSetNx = jest.fn().mockResolvedValue(true);
    redisDel = jest.fn().mockResolvedValue(undefined);
    publish = jest.fn().mockResolvedValue(true);

    const moduleRef = await Test.createTestingModule({
      providers: [
        DispatchService,
        {
          provide: NOTIFICATION_PROVIDERS,
          useValue: [
            { channel: NotificationChannel.PUSH, send: pushSend },
            { channel: NotificationChannel.WHATSAPP, send: whatsappSend },
          ],
        },
        { provide: getRepositoryToken(UserEntity), useValue: { findOne: userFindOne } },
        {
          provide: getRepositoryToken(DeviceTokenEntity),
          useValue: { find: deviceFind, update: jest.fn().mockResolvedValue({}) },
        },
        {
          provide: getRepositoryToken(NotificationLogEntity),
          useValue: { save: logSave, create: (row: unknown) => row },
        },
        {
          provide: getRepositoryToken(NotificationPreferenceEntity),
          useValue: { findOne: prefsFindOne },
        },
        {
          provide: TemplateService,
          useValue: {
            render: jest
              .fn()
              .mockImplementation(async (_t, _c, _p, body, title) => ({ body, title: title ?? null })),
          },
        },
        {
          provide: RedisService,
          useValue: { setIfNotExists: redisSetNx, del: redisDel },
        },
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

    service = moduleRef.get(DispatchService);
  });

  describe('delivery', () => {
    it('sends through the provider for the channel', async () => {
      const result = await service.dispatch(request());

      expect(pushSend).toHaveBeenCalled();
      expect(whatsappSend).not.toHaveBeenCalled();
      expect(result.delivered).toBe(1);
    });

    it('records the attempt with the provider message id', async () => {
      await service.dispatch(request());

      expect(logSave).toHaveBeenCalledWith(
        expect.objectContaining({
          providerMessageId: 'mock-push-1',
          status: NotificationStatus.SENT,
        }),
      );
    });

    it('fans out across every registered device', async () => {
      deviceFind.mockResolvedValue([
        { token: 'device-1' },
        { token: 'device-2' },
        { token: 'device-3' },
      ]);

      const result = await service.dispatch(request());

      expect(pushSend).toHaveBeenCalledTimes(3);
      expect(result.delivered).toBe(3);
    });

    it('continues after one device fails', async () => {
      deviceFind.mockResolvedValue([{ token: 'device-1' }, { token: 'device-2' }]);
      pushSend
        .mockResolvedValueOnce({ status: NotificationStatus.FAILED })
        .mockResolvedValueOnce({
          providerMessageId: 'ok',
          status: NotificationStatus.SENT,
        });

      const result = await service.dispatch(request());

      expect(result.delivered).toBe(1);
      expect(result.failed).toBe(1);
    });

    it('records failed attempts too, so delivery stays auditable', async () => {
      pushSend.mockResolvedValue({ status: NotificationStatus.FAILED });

      await service.dispatch(request());

      expect(logSave).toHaveBeenCalledWith(
        expect.objectContaining({ status: NotificationStatus.FAILED }),
      );
    });
  });

  describe('idempotency', () => {
    it('skips a duplicate without sending', async () => {
      redisSetNx.mockResolvedValue(false);

      const result = await service.dispatch(request());

      expect(result.skipped).toBe(true);
      expect(result.reason).toBe('duplicate');
      expect(pushSend).not.toHaveBeenCalled();
    });

    it('releases the claim when every recipient failed, so a retry can try again', async () => {
      pushSend.mockResolvedValue({ status: NotificationStatus.FAILED });

      await service.dispatch(request());

      expect(redisDel).toHaveBeenCalled();
    });

    it('keeps the claim when something was delivered', async () => {
      await service.dispatch(request());

      expect(redisDel).not.toHaveBeenCalled();
    });

    it('proceeds when Redis is unavailable rather than dropping the message', async () => {
      redisSetNx.mockRejectedValue(new Error('redis down'));

      const result = await service.dispatch(request());

      expect(result.delivered).toBe(1);
    });
  });

  describe('preference re-check at delivery time', () => {
    // Deliberate duplication of the engine's policy gate: the two are separated
    // by a queue, and a user can disable a channel in between.
    it('refuses a channel the user disabled', async () => {
      prefsFindOne.mockResolvedValue({
        userId: USER_ID,
        pushEnabled: false,
        whatsappEnabled: true,
        smsEnabled: true,
      });

      const result = await service.dispatch(request());

      expect(result.skipped).toBe(true);
      expect(result.reason).toBe('channel_disabled');
      expect(pushSend).not.toHaveBeenCalled();
    });

    it('defaults to push-only when the user has no preference row', async () => {
      prefsFindOne.mockResolvedValue(null);

      const push = await service.dispatch(request());
      const whatsapp = await service.dispatch(
        request({
          channel: NotificationChannel.WHATSAPP,
          idempotencyKey: 'wa:habit-1:2026-03-06',
        }),
      );

      expect(push.delivered).toBe(1);
      expect(whatsapp.skipped).toBe(true);
    });

    it('refuses to contact an inactive user', async () => {
      userFindOne.mockResolvedValue({ id: USER_ID, isActive: false });

      const result = await service.dispatch(request());

      expect(result.reason).toBe('user_unavailable');
      expect(pushSend).not.toHaveBeenCalled();
    });

    it('refuses to contact a user who no longer exists', async () => {
      userFindOne.mockResolvedValue(null);

      const result = await service.dispatch(request());

      expect(result.reason).toBe('user_unavailable');
    });
  });

  describe('recipient resolution', () => {
    it('skips when the user has no registered device', async () => {
      deviceFind.mockResolvedValue([]);

      const result = await service.dispatch(request());

      expect(result.reason).toBe('no_recipient');
    });

    it('resolves whatsapp to the login phone when no dedicated number is set', async () => {
      await service.dispatch(
        request({
          channel: NotificationChannel.WHATSAPP,
          idempotencyKey: 'wa:1',
        }),
      );

      expect(whatsappSend).toHaveBeenCalledWith(
        expect.objectContaining({ recipient: '+919810000001' }),
      );
    });

    it('prefers an explicit recipient over resolution', async () => {
      await service.dispatch(
        request({
          channel: NotificationChannel.WHATSAPP,
          recipient: '+919999999999',
          idempotencyKey: 'wa:2',
        }),
      );

      expect(whatsappSend).toHaveBeenCalledWith(
        expect.objectContaining({ recipient: '+919999999999' }),
      );
    });

    it('never carries a device token on the event, resolving it at dispatch', async () => {
      // A token can rotate between publish and consume, so it is read now.
      await service.dispatch(request());

      expect(deviceFind).toHaveBeenCalledWith({
        where: { userId: USER_ID, isActive: true },
      });
    });
  });

  describe('missing provider', () => {
    it('skips rather than retrying a channel with no provider', async () => {
      const result = await service.dispatch(
        request({ channel: NotificationChannel.SMS, idempotencyKey: 'sms:1' }),
      );

      expect(result.reason).toBe('no_provider');
    });
  });

  describe('result events', () => {
    it('publishes a sent event when something was delivered', async () => {
      await service.dispatch(request());

      expect(publish).toHaveBeenCalledWith(
        expect.anything(),
        'notification.sent',
        expect.objectContaining({ delivered: 1 }),
        expect.anything(),
      );
    });

    it('publishes a failed event when nothing was delivered', async () => {
      pushSend.mockResolvedValue({ status: NotificationStatus.FAILED });

      await service.dispatch(request());

      expect(publish).toHaveBeenCalledWith(
        expect.anything(),
        'notification.failed',
        expect.anything(),
        expect.anything(),
      );
    });
  });
});
