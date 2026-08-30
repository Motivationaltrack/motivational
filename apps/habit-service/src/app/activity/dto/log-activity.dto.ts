import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/** `YYYY-MM-DD`. Shape only; the service checks it is a real, in-range date. */
export const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * How far back a completion may be backdated. Without a bound a client could
 * retroactively manufacture a year-long streak, which would make the whole
 * accountability signal meaningless.
 */
export const MAX_BACKDATE_DAYS = 7;

export class LogActivityDto {
  @ApiPropertyOptional({
    example: '2026-03-02',
    description:
      "Calendar date in the user's timezone. Defaults to today. May be backdated up to 7 days, never into the future.",
  })
  @IsOptional()
  @IsString()
  @Matches(ISO_DATE_PATTERN, { message: 'date must be YYYY-MM-DD' })
  date?: string;

  @ApiPropertyOptional({ example: 'Managed two focused blocks.' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @ApiPropertyOptional({
    example: 4,
    minimum: 1,
    maximum: 5,
    description: 'How the completion felt, 1 (worst) to 5 (best).',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  mood?: number;

  @ApiPropertyOptional({
    example: 'https://storage.example.com/proof/abc.jpg',
    description: 'Evidence of completion, where the habit expects proof.',
  })
  @IsOptional()
  @IsUrl({ require_protocol: true })
  @MaxLength(2048)
  proofUrl?: string;
}
