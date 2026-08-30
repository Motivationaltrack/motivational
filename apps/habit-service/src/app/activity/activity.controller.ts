import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { ActivityStatus, CurrentUser, JwtAuthGuard } from '@org/shared';
import type { AuthenticatedUser } from '@org/shared';
import { ActivityService } from './activity.service';
import {
  ActivityResultView,
  CalendarDayView,
  CalendarQueryDto,
  ListActivityDto,
  LogActivityDto,
  StreakView,
} from './dto';

/**
 * Activity is addressed under its habit, and the habit is always resolved
 * against the caller — so one user can neither read nor write another's history.
 */
@ApiTags('activity')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('habits/:habitId')
export class ActivityController {
  constructor(private readonly activity: ActivityService) {}

  @Post('complete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Mark the habit done for a date (default today). Idempotent — a repeat updates the same day rather than duplicating it.',
  })
  @ApiOkResponse({ type: ActivityResultView })
  complete(
    @CurrentUser() user: AuthenticatedUser,
    @Param('habitId', ParseUUIDPipe) habitId: string,
    @Body() dto: LogActivityDto,
  ) {
    return this.activity.logActivity(user.id, habitId, dto, ActivityStatus.DONE);
  }

  @Post('skip')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Deliberately skip a scheduled day. Neutral for streaks — it neither extends nor breaks them.',
  })
  @ApiOkResponse({ type: ActivityResultView })
  skip(
    @CurrentUser() user: AuthenticatedUser,
    @Param('habitId', ParseUUIDPipe) habitId: string,
    @Body() dto: LogActivityDto,
  ) {
    return this.activity.logActivity(
      user.id,
      habitId,
      dto,
      ActivityStatus.SKIPPED,
    );
  }

  @Delete('activity/:date')
  @ApiOperation({
    summary: 'Undo the record for one date and recompute the streak.',
  })
  @ApiOkResponse({ type: StreakView })
  undo(
    @CurrentUser() user: AuthenticatedUser,
    @Param('habitId', ParseUUIDPipe) habitId: string,
    @Param('date') date: string,
  ) {
    return this.activity.undoActivity(user.id, habitId, date);
  }

  @Get('activity')
  @ApiOperation({ summary: 'Completion history for the habit, paginated.' })
  listActivity(
    @CurrentUser() user: AuthenticatedUser,
    @Param('habitId', ParseUUIDPipe) habitId: string,
    @Query() query: ListActivityDto,
  ) {
    return this.activity.listActivity(user.id, habitId, query);
  }

  @Get('calendar')
  @ApiOperation({
    summary:
      'Day-by-day view over a range, including days with no record. Reports whether each day was scheduled.',
  })
  @ApiOkResponse({ type: [CalendarDayView] })
  calendar(
    @CurrentUser() user: AuthenticatedUser,
    @Param('habitId', ParseUUIDPipe) habitId: string,
    @Query() query: CalendarQueryDto,
  ) {
    return this.activity.getCalendar(user.id, habitId, query);
  }

  @Get('streak')
  @ApiOperation({ summary: 'The habit\'s streak as it currently stands.' })
  @ApiOkResponse({ type: StreakView })
  streak(
    @CurrentUser() user: AuthenticatedUser,
    @Param('habitId', ParseUUIDPipe) habitId: string,
  ) {
    return this.activity.getStreak(user.id, habitId);
  }
}
