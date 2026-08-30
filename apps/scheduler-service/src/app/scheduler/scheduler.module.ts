import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ActivityLogEntity, HabitEntity } from '@org/database';
import { RedisModule } from '@org/redis';
import { RabbitmqModule } from '@org/rabbitmq';
import { JwtVerificationModule } from '@org/shared';
import { SchedulerController } from './scheduler.controller';
import { SchedulerCron } from './scheduler.cron';
import { SchedulerService } from './scheduler.service';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    TypeOrmModule.forFeature([HabitEntity, ActivityLogEntity]),
    // Not @Global(): the tick lock and the publish markers both live in Redis.
    RedisModule,
    RabbitmqModule,
    // Supplies the JwtStrategy that JwtAuthGuard resolves; without it the
    // admin-only sweep route 500s with "Unknown authentication strategy".
    JwtVerificationModule,
  ],
  controllers: [SchedulerController],
  providers: [SchedulerService, SchedulerCron],
  exports: [SchedulerService],
})
export class SchedulerModule {}
