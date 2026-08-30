import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { GoalEntity } from '@org/database';
import { JwtVerificationModule } from '@org/shared';
import { GoalsController } from './goals.controller';
import { GoalsService } from './goals.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([GoalEntity]),
    // Supplies the JwtStrategy that JwtAuthGuard resolves.
    JwtVerificationModule,
  ],
  controllers: [GoalsController],
  providers: [GoalsService],
})
export class GoalsModule {}
