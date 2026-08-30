import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser, GoalStatus, JwtAuthGuard } from '@org/shared';
import type { AuthenticatedUser } from '@org/shared';
import { GoalsService } from './goals.service';
import { CreateGoalDto, GoalView, ListGoalsDto, UpdateGoalDto } from './dto';

/**
 * Every route resolves the goal by id *and* the caller's user id, so one user
 * cannot read or mutate another's goals — a mismatched owner is a 404, not a
 * 403, so the API never confirms that someone else's goal id exists.
 */
@ApiTags('goals')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('goals')
export class GoalsController {
  constructor(private readonly goals: GoalsService) {}

  @Post()
  @ApiOperation({
    summary:
      'Create a goal. Accountability priority is derived from the category, not supplied.',
  })
  @ApiOkResponse({ type: GoalView })
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateGoalDto) {
    return this.goals.create(user.id, dto);
  }

  @Get()
  @ApiOperation({ summary: "The caller's goals, paginated and filterable." })
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: ListGoalsDto) {
    return this.goals.list(user.id, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'A single goal owned by the caller.' })
  @ApiOkResponse({ type: GoalView })
  findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.goals.findOne(user.id, id);
  }

  @Patch(':id')
  @ApiOperation({
    summary:
      'Update a goal. Status is not settable here — use the transition routes below.',
  })
  @ApiOkResponse({ type: GoalView })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateGoalDto,
  ) {
    return this.goals.update(user.id, id, dto);
  }

  @Post(':id/pause')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Pause an active goal.' })
  @ApiOkResponse({ type: GoalView })
  pause(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.goals.changeStatus(user.id, id, GoalStatus.PAUSED);
  }

  @Post(':id/resume')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Resume a paused or abandoned goal.' })
  @ApiOkResponse({ type: GoalView })
  resume(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.goals.changeStatus(user.id, id, GoalStatus.ACTIVE);
  }

  @Post(':id/complete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark a goal complete. This is a terminal state.' })
  @ApiOkResponse({ type: GoalView })
  complete(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.goals.changeStatus(user.id, id, GoalStatus.COMPLETED);
  }

  @Post(':id/abandon')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Give up on a goal. Reversible via resume.' })
  @ApiOkResponse({ type: GoalView })
  abandon(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.goals.changeStatus(user.id, id, GoalStatus.ABANDONED);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Archive a goal (soft delete). Habits and history are preserved.',
  })
  @ApiNoContentResponse()
  async archive(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.goals.archive(user.id, id);
  }
}
