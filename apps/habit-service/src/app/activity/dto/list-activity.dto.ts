import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, Matches } from 'class-validator';
import { ActivityStatus, PaginationQueryDto } from '@org/shared';
import { ISO_DATE_PATTERN } from './log-activity.dto';

export class ListActivityDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: ActivityStatus })
  @IsOptional()
  @IsEnum(ActivityStatus)
  status?: ActivityStatus;

  @ApiPropertyOptional({ example: '2026-03-01' })
  @IsOptional()
  @IsString()
  @Matches(ISO_DATE_PATTERN, { message: 'from must be YYYY-MM-DD' })
  from?: string;

  @ApiPropertyOptional({ example: '2026-03-31' })
  @IsOptional()
  @IsString()
  @Matches(ISO_DATE_PATTERN, { message: 'to must be YYYY-MM-DD' })
  to?: string;
}

/**
 * Calendar range. Bounded by the service to a year, so a client cannot ask for
 * a decade of days in one response.
 */
export class CalendarQueryDto {
  @ApiPropertyOptional({ example: '2026-03-01', description: 'Defaults to 30 days ago.' })
  @IsOptional()
  @IsString()
  @Matches(ISO_DATE_PATTERN, { message: 'from must be YYYY-MM-DD' })
  from?: string;

  @ApiPropertyOptional({ example: '2026-03-31', description: "Defaults to the user's today." })
  @IsOptional()
  @IsString()
  @Matches(ISO_DATE_PATTERN, { message: 'to must be YYYY-MM-DD' })
  to?: string;
}
