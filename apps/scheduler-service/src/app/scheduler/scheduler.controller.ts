import { Body, Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsISO8601, IsOptional } from 'class-validator';
import { JwtAuthGuard, Roles, RolesGuard, UserRole } from '@org/shared';
import { SchedulerService, SweepResult } from './scheduler.service';

export class TriggerSweepDto {
  @ApiPropertyOptional({
    example: '2026-03-02T23:45:00Z',
    description:
      'Evaluate as if it were this instant. Operational and test use only — it changes which deadlines count as passed.',
  })
  @IsOptional()
  @IsISO8601()
  now?: string;
}

/**
 * Manual sweep trigger.
 *
 * The cron drives normal operation; this exists so an operator can force a pass
 * after an incident, and so the deadline flow is testable without waiting on a
 * tick. Admin-only — an end user must not be able to make the platform decide
 * that habits were missed.
 */
@ApiTags('scheduler')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
@Controller('scheduler')
export class SchedulerController {
  constructor(private readonly scheduler: SchedulerService) {}

  @Post('sweep')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Run one deadline sweep immediately. Idempotent — re-running cannot duplicate a missed event.',
  })
  @ApiOkResponse({
    description:
      'Counts for the pass: habits examined, newly missed, reminded, republished after a lost publish, and skipped as already handled.',
  })
  sweep(@Body() dto: TriggerSweepDto): Promise<SweepResult> {
    return this.scheduler.sweep(dto.now ? new Date(dto.now) : undefined);
  }
}
