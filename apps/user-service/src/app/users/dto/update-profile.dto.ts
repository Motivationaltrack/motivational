import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { IsIanaTimezone } from './is-iana-timezone.validator';

/** Same shape auth-service accepts, kept in sync deliberately. */
export const PHONE_PATTERN = /^\+[1-9]\d{7,14}$/;

export class UpdateProfileDto {
  @ApiPropertyOptional({ example: 'Aisha Sharma' })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(255)
  name?: string;

  @ApiPropertyOptional({ example: 'aisha@example.com' })
  @IsOptional()
  @IsEmail()
  @MaxLength(255)
  email?: string;

  @ApiPropertyOptional({
    example: 'Asia/Kolkata',
    description:
      'IANA timezone. Drives every deadline, streak boundary and call window for this user.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  @IsIanaTimezone()
  timezone?: string;

  @ApiPropertyOptional({
    example: '+919810000001',
    description: 'WhatsApp-capable number, if it differs from the login phone.',
  })
  @IsOptional()
  @IsString()
  @Matches(PHONE_PATTERN, { message: 'whatsappNumber must be in E.164 format' })
  whatsappNumber?: string;
}
