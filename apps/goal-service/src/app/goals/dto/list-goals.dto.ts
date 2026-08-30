import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEnum, IsIn, IsOptional } from 'class-validator';
import { GoalCategory, GoalStatus, PaginationQueryDto } from '@org/shared';

/** Columns a client may sort by — an allow-list, never a raw column name. */
export const GOAL_SORT_FIELDS = [
  'createdAt',
  'targetDate',
  'callPriority',
  'title',
] as const;

export type GoalSortField = (typeof GOAL_SORT_FIELDS)[number];

export class ListGoalsDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: GoalStatus })
  @IsOptional()
  @IsEnum(GoalStatus)
  status?: GoalStatus;

  @ApiPropertyOptional({ enum: GoalCategory })
  @IsOptional()
  @IsEnum(GoalCategory)
  category?: GoalCategory;

  @ApiPropertyOptional({
    enum: GOAL_SORT_FIELDS,
    default: 'createdAt',
    description:
      'Allow-listed property name, mapped to a column server-side — a client never supplies SQL.',
  })
  @IsOptional()
  @IsIn(GOAL_SORT_FIELDS)
  sortBy: GoalSortField = 'createdAt';

  @ApiPropertyOptional({ enum: ['ASC', 'DESC'], default: 'DESC' })
  @IsOptional()
  @IsIn(['ASC', 'DESC'])
  sortOrder: 'ASC' | 'DESC' = 'DESC';

  @ApiPropertyOptional({
    default: false,
    description: 'Include archived (soft-deleted) goals.',
  })
  @IsOptional()
  // Query strings arrive as text, and implicit conversion would read the string
  // "false" as truthy — only an explicit "true" enables this.
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  includeArchived = false;
}
