import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { HabitFrequency } from '@org/shared';
import { MAX_REMINDER_OFFSET_MINS, TIME_OF_DAY_PATTERN } from './create-habit.dto';

/**
 * `goalId` is absent: moving a habit between goals would orphan its activity
 * history from the goal it was recorded against, so it is not supported.
 */
export class UpdateHabitDto {
  @ApiPropertyOptional({ example: 'Study 5 hours' })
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

  @ApiPropertyOptional({ enum: HabitFrequency })
  @IsOptional()
  @IsEnum(HabitFrequency)
  frequency?: HabitFrequency;

  @ApiPropertyOptional({ example: [1, 3, 5] })
  @ValidateIf((o, value) => value !== undefined && value !== null)
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  @ArrayMaxSize(7)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  customDays?: number[];

  @ApiPropertyOptional({ example: '07:00' })
  @IsOptional()
  @IsString()
  @Matches(TIME_OF_DAY_PATTERN, { message: 'scheduledTime must be HH:MM or HH:MM:SS' })
  scheduledTime?: string;

  @ApiPropertyOptional({ minimum: 0, maximum: MAX_REMINDER_OFFSET_MINS })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_REMINDER_OFFSET_MINS)
  reminderOffsetMins?: number;

  @ApiPropertyOptional({
    description:
      'Pause or resume tracking. A paused habit is not scheduled and cannot be missed.',
  })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
