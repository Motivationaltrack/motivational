import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { GoalCategory } from '@org/shared';

/**
 * `status` is deliberately absent. Status moves through the dedicated
 * transition endpoints (`/pause`, `/resume`, `/complete`), which enforce the
 * legal transitions — allowing it here would let a client jump straight from
 * `completed` back to `active` and bypass that.
 */
export class UpdateGoalDto {
  @ApiPropertyOptional({ example: 'Crack UPSC 2028' })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(255)
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional({
    enum: GoalCategory,
    description: 'Changing the category re-derives the accountability priority.',
  })
  @IsOptional()
  @IsEnum(GoalCategory)
  category?: GoalCategory;

  @ApiPropertyOptional({ example: '2028-06-01' })
  @IsOptional()
  @IsDateString({ strict: true })
  targetDate?: string;
}
