import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  ActivityLogEntity,
  CallLogEntity,
  DeviceTokenEntity,
  GoalEntity,
  HabitEntity,
  NotificationLogEntity,
  NotificationPreferenceEntity,
  SubscriptionEntity,
  UserEntity,
} from '@org/database';
import { RedisModule } from '@org/redis';
import { RabbitmqModule } from '@org/rabbitmq';
import { MOTIVATION_ENGINE } from '@org/shared';
import { RuleBasedMotivationEngine } from '../motivation/rule-based-motivation.engine';
import { AccountabilityService } from './accountability.service';
import { HabitMissedConsumer } from './habit-missed.consumer';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      UserEntity,
      HabitEntity,
      GoalEntity,
      ActivityLogEntity,
      CallLogEntity,
      NotificationLogEntity,
      NotificationPreferenceEntity,
      SubscriptionEntity,
      DeviceTokenEntity,
    ]),
    RedisModule,
    RabbitmqModule,
  ],
  providers: [
    AccountabilityService,
    HabitMissedConsumer,
    // The only place the concrete engine is named. Everything else depends on
    // MOTIVATION_ENGINE, so swapping in an AI-backed implementation is this
    // one line.
    { provide: MOTIVATION_ENGINE, useClass: RuleBasedMotivationEngine },
  ],
  exports: [AccountabilityService],
})
export class AccountabilityModule {}
