import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { HabitFrequency } from '@org/shared';

/** `HH:MM` or `HH:MM:SS`, matching the Postgres `time` column. */
export const TIME_OF_DAY_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)(:[0-5]\d)?$/;

/**
 * How far ahead of the deadline the reminder fires. Capped at 24h — a longer
 * offset would land on the previous day and detach the reminder from the
 * deadline it is meant to precede.
 */
export const MAX_REMINDER_OFFSET_MINS = 24 * 60;

export class CreateHabitDto {
  @ApiProperty({ description: 'The goal this habit belongs to; must be the caller\'s.' })
  @IsUUID()
  goalId!: string;

  @ApiProperty({ example: 'Study 4 hours' })
  @IsString()
  @MinLength(2)
  @MaxLength(255)
  title!: string;

  @ApiPropertyOptional({ example: 'Two focused blocks, morning and evening.' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional({ enum: HabitFrequency, default: HabitFrequency.DAILY })
  @IsOptional()
  @IsEnum(HabitFrequency)
  frequency: HabitFrequency = HabitFrequency.DAILY;

  @ApiPropertyOptional({
    example: [1, 3, 5],
    description:
      'Days of week, 0=Sunday..6=Saturday. Required and non-empty when frequency is "custom"; rejected otherwise.',
  })
  // Only validated as an array when it is actually supplied — the service
  // enforces the "required iff custom" half of the rule, which needs both fields.
  @ValidateIf((o, value) => value !== undefined && value !== null)
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  @ArrayMaxSize(7)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  customDays?: number[];

  @ApiProperty({
    example: '06:00',
    description: 'Daily deadline, local to the user timezone.',
  })
  @IsString()
  @Matches(TIME_OF_DAY_PATTERN, { message: 'scheduledTime must be HH:MM or HH:MM:SS' })
  scheduledTime!: string;

  // The `: number` annotation below is load-bearing despite being inferrable:
  // without it this property emits unresolvable `design:type` metadata and
  // Swagger aborts habit-service at bootstrap with "A circular dependency has
  // been detected (property key: reminderOffsetMins)". Typecheck and unit tests
  // pass either way — only booting the service catches it.
  /* eslint-disable-next-line @typescript-eslint/no-inferrable-types */
  @ApiPropertyOptional({ default: 30, minimum: 0, maximum: MAX_REMINDER_OFFSET_MINS })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_REMINDER_OFFSET_MINS)
  reminderOffsetMins: number = 30;
}
