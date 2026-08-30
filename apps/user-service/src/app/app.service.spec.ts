import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { RedisService } from '@org/redis';
import { AppLoggerService } from '@org/logger';
import {
  ActivityLogEntity,
  AdminUserEntity,
  AnalyticsEventEntity,
  AuditLogEntity,
  CallLogEntity,
  DeviceTokenEntity,
  FeatureFlagEntity,
  GoalEntity,
  HabitEntity,
  NotificationLogEntity,
  NotificationPreferenceEntity,
  NotificationTemplateEntity,
  SubscriptionEntity,
  UserEntity,
} from '@org/database';
import { AppService } from './app.service';

const entities = [
  UserEntity,
  AdminUserEntity,
  GoalEntity,
  HabitEntity,
  ActivityLogEntity,
  CallLogEntity,
  NotificationLogEntity,
  SubscriptionEntity,
  NotificationPreferenceEntity,
  NotificationTemplateEntity,
  AnalyticsEventEntity,
  DeviceTokenEntity,
  AuditLogEntity,
  FeatureFlagEntity,
];

describe('AppService', () => {
  let service: AppService;
  let redisSet: jest.Mock;
  let redisGet: jest.Mock;

  beforeEach(async () => {
    redisSet = jest.fn().mockResolvedValue(undefined);
    redisGet = jest.fn().mockResolvedValue('1');

    const moduleRef = await Test.createTestingModule({
      providers: [
        AppService,
        ...entities.map((entity) => ({
          provide: getRepositoryToken(entity),
          useValue: { count: jest.fn().mockResolvedValue(0) },
        })),
        { provide: RedisService, useValue: { set: redisSet, get: redisGet } },
        {
          provide: AppLoggerService,
          useValue: { setContext: jest.fn(), log: jest.fn(), error: jest.fn() },
        },
      ],
    }).compile();

    service = moduleRef.get(AppService);
  });

  it('reports status "ok" when the database and Redis both respond', async () => {
    const report = await service.getHealth();

    expect(report.status).toBe('ok');
    expect(report.database.connected).toBe(true);
    expect(report.redis.connected).toBe(true);
    expect(Object.keys(report.database.tableCounts)).toHaveLength(entities.length);
  });

  it('reports status "degraded" when Redis does not confirm the write', async () => {
    redisGet.mockResolvedValueOnce(null);

    const report = await service.getHealth();

    expect(report.status).toBe('degraded');
    expect(report.redis.connected).toBe(false);
  });
});
