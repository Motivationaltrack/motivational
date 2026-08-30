import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
} from 'class-validator';

/** `HH:MM` or `HH:MM:SS` — Postgres `time` renders the seconds, clients usually omit them. */
export const TIME_OF_DAY_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)(:[0-5]\d)?$/;

/**
 * Hard ceiling on `maxCallsPerDay`. Calls are the most intrusive intervention MAP
 * has; the product position is behaviour correction, not harassment, so the API
 * refuses to configure a user into being called more than this regardless of plan.
 */
export const MAX_CALLS_PER_DAY_CEILING = 10;

export class UpdateCallSettingsDto {
  @ApiPropertyOptional({
    example: true,
    description:
      'Explicit opt-in to accountability calls. Setting it true stamps the consent timestamp; setting it false clears it.',
  })
  @IsOptional()
  @IsBoolean()
  callOptIn?: boolean;

  @ApiPropertyOptional({ example: '07:00', description: 'Local to the user timezone.' })
  @IsOptional()
  @IsString()
  @Matches(TIME_OF_DAY_PATTERN, { message: 'callWindowStart must be HH:MM or HH:MM:SS' })
  callWindowStart?: string;

  @ApiPropertyOptional({ example: '21:00', description: 'Local to the user timezone.' })
  @IsOptional()
  @IsString()
  @Matches(TIME_OF_DAY_PATTERN, { message: 'callWindowEnd must be HH:MM or HH:MM:SS' })
  callWindowEnd?: string;

  @ApiPropertyOptional({ example: 3, minimum: 1, maximum: MAX_CALLS_PER_DAY_CEILING })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_CALLS_PER_DAY_CEILING)
  maxCallsPerDay?: number;
}
