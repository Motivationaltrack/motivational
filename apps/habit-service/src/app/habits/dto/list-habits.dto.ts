import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, IsUUID } from 'class-validator';
import { PaginationQueryDto } from '@org/shared';

export const HABIT_SORT_FIELDS = [
  'createdAt',
  'scheduledTime',
  'title',
  'currentStreak',
] as const;

export type HabitSortField = (typeof HABIT_SORT_FIELDS)[number];

export class ListHabitsDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'Restrict to one goal, which must be the caller\'s.' })
  @IsOptional()
  @IsUUID()
  goalId?: string;

  @ApiPropertyOptional({ description: 'Filter by paused/active tracking state.' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ enum: HABIT_SORT_FIELDS, default: 'scheduledTime' })
  @IsOptional()
  @IsIn(HABIT_SORT_FIELDS)
  sortBy: HabitSortField = 'scheduledTime';

  @ApiPropertyOptional({ enum: ['ASC', 'DESC'], default: 'ASC' })
  @IsOptional()
  @IsIn(['ASC', 'DESC'])
  sortOrder: 'ASC' | 'DESC' = 'ASC';

  @ApiPropertyOptional({ default: false, description: 'Include archived habits.' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  includeArchived = false;
}
