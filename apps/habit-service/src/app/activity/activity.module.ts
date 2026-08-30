import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  ActivityLogEntity,
  HabitEntity,
  StreakLogEntity,
  UserEntity,
} from '@org/database';
import { JwtVerificationModule } from '@org/shared';
import { ActivityController } from './activity.controller';
import { ActivityService } from './activity.service';

@Module({
  imports: [
    // UserEntity is read-only here — every date in this module is resolved in
    // the user's own timezone, which lives on that row.
    TypeOrmModule.forFeature([
      ActivityLogEntity,
      HabitEntity,
      StreakLogEntity,
      UserEntity,
    ]),
    JwtVerificationModule,
  ],
  controllers: [ActivityController],
  providers: [ActivityService],
  exports: [ActivityService],
})
export class ActivityModule {}
