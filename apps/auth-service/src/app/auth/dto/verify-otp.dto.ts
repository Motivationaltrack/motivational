import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { PHONE_PATTERN } from './request-otp.dto';

export class VerifyOtpDto {
  @ApiProperty({ example: '+919810000001' })
  @IsString()
  @Matches(PHONE_PATTERN)
  phone!: string;

  @ApiProperty({ example: '123456' })
  @IsString()
  @Length(6, 6)
  otp!: string;

  @ApiPropertyOptional({
    example: 'Aisha Sharma',
    description: 'Required only on first-time registration.',
  })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(255)
  name?: string;
}
