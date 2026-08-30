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
import { CurrentUser, JwtAuthGuard } from '@org/shared';
import type { AuthenticatedUser } from '@org/shared';
import { HabitsService } from './habits.service';
import {
  CreateHabitDto,
  HabitView,
  ListHabitsDto,
  UpdateHabitDto,
} from './dto';

/**
 * Habits are always resolved by id *and* the caller's user id, and creating one
 * resolves its goal the same way — so a habit can never be attached to, or read
 * from, another user's goal.
 */
@ApiTags('habits')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('habits')
export class HabitsController {
  constructor(private readonly habits: HabitsService) {}

  @Post()
  @ApiOperation({ summary: "Create a habit under one of the caller's goals." })
  @ApiOkResponse({ type: HabitView })
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateHabitDto) {
    return this.habits.create(user.id, dto);
  }

  @Get()
  @ApiOperation({
    summary: "The caller's habits, optionally scoped to one goal.",
  })
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: ListHabitsDto) {
    return this.habits.list(user.id, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'A single habit owned by the caller.' })
  @ApiOkResponse({ type: HabitView })
  findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.habits.findOne(user.id, id);
  }

  @Patch(':id')
  @ApiOperation({
    summary:
      'Update a habit. Frequency and customDays are validated together against the resulting state.',
  })
  @ApiOkResponse({ type: HabitView })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateHabitDto,
  ) {
    return this.habits.update(user.id, id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Archive a habit (soft delete). Activity history is preserved.',
  })
  @ApiNoContentResponse()
  async archive(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.habits.archive(user.id, id);
  }
}
