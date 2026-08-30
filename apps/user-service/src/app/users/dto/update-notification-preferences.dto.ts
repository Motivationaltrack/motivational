import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, Matches, ValidateIf } from 'class-validator';
import { TIME_OF_DAY_PATTERN } from './update-call-settings.dto';

export class UpdateNotificationPreferencesDto {
  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  pushEnabled?: boolean;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  whatsappEnabled?: boolean;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  smsEnabled?: boolean;

  @ApiPropertyOptional({
    example: '22:00',
    nullable: true,
    description:
      'Start of the do-not-disturb window, local to the user timezone. Send null to clear. A window may wrap midnight.',
  })
  @IsOptional()
  @ValidateIf((_o, value) => value !== null)
  @IsString()
  @Matches(TIME_OF_DAY_PATTERN, { message: 'quietHoursStart must be HH:MM or HH:MM:SS' })
  quietHoursStart?: string | null;

  @ApiPropertyOptional({
    example: '07:00',
    nullable: true,
    description: 'End of the do-not-disturb window. Send null to clear.',
  })
  @IsOptional()
  @ValidateIf((_o, value) => value !== null)
  @IsString()
  @Matches(TIME_OF_DAY_PATTERN, { message: 'quietHoursEnd must be HH:MM or HH:MM:SS' })
  quietHoursEnd?: string | null;
}
