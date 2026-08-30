import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { GoalCategory } from '@org/shared';

export class CreateGoalDto {
  @ApiProperty({ example: 'Crack UPSC 2027' })
  @IsString()
  @MinLength(2)
  @MaxLength(255)
  title!: string;

  @ApiPropertyOptional({ example: 'Clear prelims and mains in one attempt.' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiProperty({
    enum: GoalCategory,
    example: GoalCategory.EXAM,
    description:
      'Determines accountability priority — see GOAL_CATEGORY_PRIORITY. Not directly settable.',
  })
  @IsEnum(GoalCategory)
  category!: GoalCategory;

  @ApiPropertyOptional({
    example: '2027-06-01',
    description: 'ISO date (YYYY-MM-DD). Must not be in the past.',
  })
  @IsOptional()
  @IsDateString({ strict: true })
  targetDate?: string;
}
