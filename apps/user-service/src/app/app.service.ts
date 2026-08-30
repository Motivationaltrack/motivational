import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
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

export interface HealthReport {
  status: 'ok' | 'degraded';
  service: string;
  database: { connected: boolean; tableCounts: Record<string, number> };
  redis: { connected: boolean };
}

@Injectable()
export class AppService {
  constructor(
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
    @InjectRepository(AdminUserEntity) private readonly adminUsers: Repository<AdminUserEntity>,
    @InjectRepository(GoalEntity) private readonly goals: Repository<GoalEntity>,
    @InjectRepository(HabitEntity) private readonly habits: Repository<HabitEntity>,
    @InjectRepository(ActivityLogEntity) private readonly activityLogs: Repository<ActivityLogEntity>,
    @InjectRepository(CallLogEntity) private readonly callLogs: Repository<CallLogEntity>,
    @InjectRepository(NotificationLogEntity) private readonly notificationLogs: Repository<NotificationLogEntity>,
    @InjectRepository(SubscriptionEntity) private readonly subscriptions: Repository<SubscriptionEntity>,
    @InjectRepository(NotificationPreferenceEntity)
    private readonly notificationPreferences: Repository<NotificationPreferenceEntity>,
    @InjectRepository(NotificationTemplateEntity)
    private readonly notificationTemplates: Repository<NotificationTemplateEntity>,
    @InjectRepository(AnalyticsEventEntity) private readonly analyticsEvents: Repository<AnalyticsEventEntity>,
    @InjectRepository(DeviceTokenEntity) private readonly deviceTokens: Repository<DeviceTokenEntity>,
    @InjectRepository(AuditLogEntity) private readonly auditLogs: Repository<AuditLogEntity>,
    @InjectRepository(FeatureFlagEntity) private readonly featureFlags: Repository<FeatureFlagEntity>,
    private readonly redis: RedisService,
    private readonly logger: AppLoggerService
  ) {
    this.logger.setContext(AppService.name);
  }

  /**
   * Proves the Phase 1 exit criterion: this service can run a real query
   * against every entity in `@org/database`, plus Redis connectivity.
   */
  async getHealth(): Promise<HealthReport> {
    try {
      const [
        users,
        adminUsers,
        goals,
        habits,
        activityLogs,
        callLogs,
        notificationLogs,
        subscriptions,
        notificationPreferences,
        notificationTemplates,
        analyticsEvents,
        deviceTokens,
        auditLogs,
        featureFlags,
      ] = await Promise.all([
          this.users.count(),
          this.adminUsers.count(),
          this.goals.count(),
          this.habits.count(),
          this.activityLogs.count(),
          this.callLogs.count(),
          this.notificationLogs.count(),
          this.subscriptions.count(),
          this.notificationPreferences.count(),
          this.notificationTemplates.count(),
          this.analyticsEvents.count(),
          this.deviceTokens.count(),
          this.auditLogs.count(),
          this.featureFlags.count(),
        ]);

      const redisPingKey = 'health:ping';
      await this.redis.set(redisPingKey, '1', 5);
      const redisConnected = (await this.redis.get(redisPingKey)) === '1';

      this.logger.log('Health check succeeded');

      return {
        status: redisConnected ? 'ok' : 'degraded',
        service: process.env.SERVICE_NAME ?? 'user-service',
        database: {
          connected: true,
          tableCounts: {
            users,
            adminUsers,
            goals,
            habits,
            activityLogs,
            callLogs,
            notificationLogs,
            subscriptions,
            notificationPreferences,
            notificationTemplates,
            analyticsEvents,
            deviceTokens,
            auditLogs,
            featureFlags,
          },
        },
        redis: { connected: redisConnected },
      };
    } catch (err) {
      this.logger.error('Health check failed', (err as Error).stack);
      return {
        status: 'degraded',
        service: process.env.SERVICE_NAME ?? 'user-service',
        database: { connected: false, tableCounts: {} },
        redis: { connected: false },
      };
    }
  }
}
