import { UserEntity } from './user.entity';
import { AdminUserEntity } from './admin-user.entity';
import { GoalEntity } from './goal.entity';
import { HabitEntity } from './habit.entity';
import { ActivityLogEntity } from './activity-log.entity';
import { CallLogEntity } from './call-log.entity';
import { NotificationLogEntity } from './notification-log.entity';
import { SubscriptionEntity } from './subscription.entity';
import { NotificationPreferenceEntity } from './notification-preference.entity';
import { NotificationTemplateEntity } from './notification-template.entity';
import { AnalyticsEventEntity } from './analytics-event.entity';
import { DeviceTokenEntity } from './device-token.entity';
import { AuditLogEntity } from './audit-log.entity';
import { FeatureFlagEntity } from './feature-flag.entity';
import { StreakLogEntity } from './streak-log.entity';

export * from './user.entity';
export * from './admin-user.entity';
export * from './goal.entity';
export * from './habit.entity';
export * from './activity-log.entity';
export * from './call-log.entity';
export * from './notification-log.entity';
export * from './subscription.entity';
export * from './notification-preference.entity';
export * from './notification-template.entity';
export * from './analytics-event.entity';
export * from './device-token.entity';
export * from './audit-log.entity';
export * from './feature-flag.entity';
export * from './streak-log.entity';

/** All entities, for `TypeOrmModule.forRootAsync` and the CLI `DataSource` — keep in sync with schema.sql's tables. */
export const entities = [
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
  StreakLogEntity,
];
