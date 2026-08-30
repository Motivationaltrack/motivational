import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { RedisService } from '@org/redis';
import { AppLoggerService } from '@org/logger';
import {
  AuditAction,
  AuditService,
  DeviceTokenEntity,
  NotificationPreferenceEntity,
  UserEntity,
} from '@org/database';
import { DevicePlatform, UserPlan, UserRole } from '@org/shared';
import { UsersService } from './users.service';

const USER_ID = 'a8b4c7e7-e66d-47b7-a114-aa6b0a72dfa3';
const PG_UNIQUE_VIOLATION = '23505';

function buildUser(overrides: Partial<UserEntity> = {}): UserEntity {
  return {
    id: USER_ID,
    phone: '+919810000001',
    email: null,
    name: 'Aisha Sharma',
    passwordHash: null,
    plan: UserPlan.FREE,
    role: UserRole.USER,
    callOptIn: false,
    callOptInAt: null,
    callWindowStart: '07:00:00',
    callWindowEnd: '21:00:00',
    maxCallsPerDay: 3,
    whatsappNumber: null,
    timezone: 'Asia/Kolkata',
    isActive: true,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    deletedAt: null,
    ...overrides,
  } as UserEntity;
}

describe('UsersService', () => {
  let service: UsersService;
  let users: {
    findOne: jest.Mock;
    save: jest.Mock;
  };
  let deviceTokens: {
    find: jest.Mock;
    findOne: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    update: jest.Mock;
  };
  let preferences: {
    findOne: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
  };
  let redisDel: jest.Mock;
  let auditRecord: jest.Mock;
  let transactionalUserRepo: { softRemove: jest.Mock };
  let transactionalTokenRepo: { update: jest.Mock };

  beforeEach(async () => {
    users = {
      findOne: jest.fn().mockResolvedValue(buildUser()),
      save: jest.fn().mockImplementation(async (u: UserEntity) => u),
    };
    deviceTokens = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation((row) => ({ ...row })),
      save: jest.fn().mockImplementation(async (row) => ({
        id: 'token-row-id',
        createdAt: new Date(),
        ...row,
      })),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    preferences = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation((row) => ({
        pushEnabled: true,
        whatsappEnabled: false,
        smsEnabled: false,
        quietHoursStart: null,
        quietHoursEnd: null,
        ...row,
      })),
      save: jest.fn().mockImplementation(async (row) => row),
    };
    redisDel = jest.fn().mockResolvedValue(undefined);
    auditRecord = jest.fn().mockResolvedValue(undefined);
    transactionalUserRepo = { softRemove: jest.fn().mockResolvedValue(undefined) };
    transactionalTokenRepo = { update: jest.fn().mockResolvedValue({ affected: 2 }) };

    const dataSource = {
      transaction: jest.fn().mockImplementation(async (cb) =>
        cb({
          getRepository: (entity: unknown) =>
            entity === UserEntity ? transactionalUserRepo : transactionalTokenRepo,
        }),
      ),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: getRepositoryToken(UserEntity), useValue: users },
        { provide: getRepositoryToken(DeviceTokenEntity), useValue: deviceTokens },
        {
          provide: getRepositoryToken(NotificationPreferenceEntity),
          useValue: preferences,
        },
        { provide: DataSource, useValue: dataSource },
        { provide: RedisService, useValue: { del: redisDel } },
        { provide: AuditService, useValue: { record: auditRecord } },
        {
          provide: AppLoggerService,
          useValue: { setContext: jest.fn(), log: jest.fn(), error: jest.fn() },
        },
      ],
    }).compile();

    service = moduleRef.get(UsersService);
  });

  describe('profile', () => {
    it('never exposes the password hash', async () => {
      users.findOne.mockResolvedValue(buildUser({ passwordHash: 'super-secret-hash' }));

      const profile = await service.getProfile(USER_ID);

      expect(JSON.stringify(profile)).not.toContain('super-secret-hash');
      expect('passwordHash' in profile).toBe(false);
    });

    it('treats a soft-deleted user as not found', async () => {
      // TypeORM filters deleted rows out of findOne, so the repo returns null.
      users.findOne.mockResolvedValue(null);

      await expect(service.getProfile(USER_ID)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('translates the email unique violation into a 409', async () => {
      users.save.mockRejectedValue(
        Object.assign(new Error('duplicate key'), { code: PG_UNIQUE_VIOLATION }),
      );

      await expect(
        service.updateProfile(USER_ID, { email: 'taken@example.com' }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('audits which fields changed but never their values', async () => {
      await service.updateProfile(USER_ID, { name: 'Aisha S.', email: 'a@b.com' });

      const entry = auditRecord.mock.calls[0][0];
      expect(entry.action).toBe(AuditAction.USER_UPDATED);
      expect(entry.metadata).toEqual({ fields: ['name', 'email'] });
      expect(JSON.stringify(entry)).not.toContain('a@b.com');
    });
  });

  describe('account deletion', () => {
    it('soft-deletes, deactivates push targets and revokes the session', async () => {
      await service.deleteAccount(USER_ID);

      expect(transactionalUserRepo.softRemove).toHaveBeenCalled();
      expect(transactionalTokenRepo.update).toHaveBeenCalledWith(
        { userId: USER_ID, isActive: true },
        { isActive: false },
      );
      expect(redisDel).toHaveBeenCalledWith(`session:${USER_ID}`);
      expect(auditRecord).toHaveBeenCalledWith(
        expect.objectContaining({ action: AuditAction.USER_DELETED }),
      );
    });
  });

  describe('call settings', () => {
    it('stamps the consent timestamp when the user opts in', async () => {
      const saved = await service.updateCallSettings(USER_ID, { callOptIn: true });

      expect(saved.callOptIn).toBe(true);
      expect(saved.callOptInAt).toBeInstanceOf(Date);
      expect(auditRecord).toHaveBeenCalledWith(
        expect.objectContaining({ action: AuditAction.CALL_CONSENT_GRANTED }),
      );
    });

    it('clears the consent timestamp when the user opts out', async () => {
      users.findOne.mockResolvedValue(
        buildUser({ callOptIn: true, callOptInAt: new Date('2026-02-01T00:00:00Z') }),
      );

      const saved = await service.updateCallSettings(USER_ID, { callOptIn: false });

      expect(saved.callOptIn).toBe(false);
      expect(saved.callOptInAt).toBeNull();
      expect(auditRecord).toHaveBeenCalledWith(
        expect.objectContaining({ action: AuditAction.CALL_CONSENT_REVOKED }),
      );
    });

    it('does not re-stamp consent when the value is unchanged', async () => {
      const originalConsent = new Date('2026-02-01T00:00:00Z');
      users.findOne.mockResolvedValue(
        buildUser({ callOptIn: true, callOptInAt: originalConsent }),
      );

      const saved = await service.updateCallSettings(USER_ID, {
        callOptIn: true,
        maxCallsPerDay: 2,
      });

      expect(saved.callOptInAt).toBe(originalConsent);
      expect(auditRecord).not.toHaveBeenCalled();
    });

    it('rejects a call window that wraps midnight', async () => {
      await expect(
        service.updateCallSettings(USER_ID, {
          callWindowStart: '21:00',
          callWindowEnd: '07:00',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects a zero-length call window', async () => {
      await expect(
        service.updateCallSettings(USER_ID, {
          callWindowStart: '09:00',
          callWindowEnd: '09:00',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('normalizes HH:MM to the HH:MM:SS Postgres stores', async () => {
      const saved = await service.updateCallSettings(USER_ID, {
        callWindowStart: '08:30',
        callWindowEnd: '20:15',
      });

      expect(saved.callWindowStart).toBe('08:30:00');
      expect(saved.callWindowEnd).toBe('20:15:00');
    });

    it('validates a partial update against the stored window, not the default', async () => {
      users.findOne.mockResolvedValue(buildUser({ callWindowEnd: '09:00:00' }));

      // 10:00 start is invalid only because the *stored* end is 09:00.
      await expect(
        service.updateCallSettings(USER_ID, { callWindowStart: '10:00' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('notification preferences', () => {
    it('lazily creates the row on first read', async () => {
      const view = await service.getNotificationPreferences(USER_ID);

      expect(preferences.create).toHaveBeenCalledWith({ userId: USER_ID });
      expect(view.pushEnabled).toBe(true);
    });

    it('re-reads the winner when two first-time requests race', async () => {
      const winner = {
        userId: USER_ID,
        pushEnabled: false,
        whatsappEnabled: true,
        smsEnabled: false,
        quietHoursStart: null,
        quietHoursEnd: null,
      };
      preferences.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce(winner);
      preferences.save.mockRejectedValueOnce(
        Object.assign(new Error('duplicate key'), { code: PG_UNIQUE_VIOLATION }),
      );

      const view = await service.getNotificationPreferences(USER_ID);

      expect(view.whatsappEnabled).toBe(true);
    });

    it('rejects half a quiet-hours window', async () => {
      await expect(
        service.updateNotificationPreferences(USER_ID, { quietHoursStart: '22:00' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('accepts a quiet-hours window that wraps midnight', async () => {
      const view = await service.updateNotificationPreferences(USER_ID, {
        quietHoursStart: '22:00',
        quietHoursEnd: '07:00',
      });

      expect(view.quietHoursStart).toBe('22:00:00');
      expect(view.quietHoursEnd).toBe('07:00:00');
    });

    it('allows clearing both halves together', async () => {
      preferences.findOne.mockResolvedValue({
        userId: USER_ID,
        pushEnabled: true,
        whatsappEnabled: false,
        smsEnabled: false,
        quietHoursStart: '22:00:00',
        quietHoursEnd: '07:00:00',
      });

      const view = await service.updateNotificationPreferences(USER_ID, {
        quietHoursStart: null,
        quietHoursEnd: null,
      });

      expect(view.quietHoursStart).toBeNull();
      expect(view.quietHoursEnd).toBeNull();
    });
  });

  describe('device tokens', () => {
    it('returns only the last 4 characters of a token', async () => {
      deviceTokens.find.mockResolvedValue([
        {
          id: 'row-1',
          token: 'fcm-token-secret-value-abc123',
          platform: DevicePlatform.ANDROID,
          deviceId: null,
          isActive: true,
          lastUsedAt: null,
          createdAt: new Date(),
        },
      ]);

      const [view] = await service.listDeviceTokens(USER_ID);

      expect(view.tokenSuffix).toBe('c123');
      expect(JSON.stringify(view)).not.toContain('fcm-token-secret-value');
    });

    it('updates in place when the same token re-registers', async () => {
      deviceTokens.findOne.mockResolvedValue({
        id: 'existing-row',
        userId: USER_ID,
        token: 'fcm-abc12345',
        platform: DevicePlatform.ANDROID,
        deviceId: null,
        isActive: false,
        lastUsedAt: null,
        createdAt: new Date(),
      });

      await service.registerDeviceToken(USER_ID, {
        token: 'fcm-abc12345',
        platform: DevicePlatform.ANDROID,
      });

      expect(deviceTokens.create).not.toHaveBeenCalled();
      // Re-registering revives a token previously marked invalid.
      expect(deviceTokens.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'existing-row', isActive: true }),
      );
    });

    it('reassigns a token that was registered to another user', async () => {
      deviceTokens.findOne.mockResolvedValue({
        id: 'existing-row',
        userId: 'some-other-user',
        token: 'fcm-abc12345',
        platform: DevicePlatform.ANDROID,
        deviceId: null,
        isActive: true,
        lastUsedAt: null,
        createdAt: new Date(),
      });

      await service.registerDeviceToken(USER_ID, {
        token: 'fcm-abc12345',
        platform: DevicePlatform.IOS,
      });

      expect(deviceTokens.save).toHaveBeenCalledWith(
        expect.objectContaining({ userId: USER_ID }),
      );
    });

    it('never records the raw token in the audit trail', async () => {
      await service.registerDeviceToken(USER_ID, {
        token: 'fcm-super-secret-token',
        platform: DevicePlatform.IOS,
        deviceId: 'iphone-1',
      });

      const entry = auditRecord.mock.calls[0][0];
      expect(JSON.stringify(entry)).not.toContain('fcm-super-secret-token');
      expect(entry.metadata).toEqual({
        platform: DevicePlatform.IOS,
        deviceId: 'iphone-1',
      });
    });

    it('scopes removal to the caller so one user cannot unregister another', async () => {
      deviceTokens.findOne.mockResolvedValue({ id: 'row-1', userId: USER_ID, isActive: true });

      await service.removeDeviceToken(USER_ID, 'row-1');

      expect(deviceTokens.findOne).toHaveBeenCalledWith({
        where: { id: 'row-1', userId: USER_ID },
      });
      expect(deviceTokens.update).toHaveBeenCalledWith(
        { id: 'row-1', userId: USER_ID },
        { isActive: false },
      );
    });

    it('404s when the token does not belong to the caller', async () => {
      deviceTokens.findOne.mockResolvedValue(null);

      await expect(
        service.removeDeviceToken(USER_ID, 'someone-elses-row'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('is idempotent on repeat removal without re-auditing', async () => {
      deviceTokens.findOne.mockResolvedValue({
        id: 'row-1',
        userId: USER_ID,
        isActive: false,
      });

      await expect(service.removeDeviceToken(USER_ID, 'row-1')).resolves.toBeUndefined();

      expect(deviceTokens.update).not.toHaveBeenCalled();
      expect(auditRecord).not.toHaveBeenCalled();
    });
  });
});
