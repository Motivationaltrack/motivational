import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { GoalEntity, HabitEntity } from '@org/database';
import { JwtVerificationModule } from '@org/shared';
import { HabitsController } from './habits.controller';
import { HabitsService } from './habits.service';

@Module({
  imports: [
    // GoalEntity is read-only here — it is needed to prove the caller owns the
    // goal a habit is being attached to.
    TypeOrmModule.forFeature([HabitEntity, GoalEntity]),
    JwtVerificationModule,
  ],
  controllers: [HabitsController],
  providers: [HabitsService],
})
export class HabitsModule {}
