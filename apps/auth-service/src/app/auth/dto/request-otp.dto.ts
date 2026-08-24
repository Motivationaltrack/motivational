import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches } from 'class-validator';

/** Loose E.164: optional leading +, 8-15 digits total — matches `users.phone VARCHAR(15)`. */
export const PHONE_PATTERN = /^\+?[1-9]\d{7,14}$/;

export class RequestOtpDto {
  @ApiProperty({ example: '+919810000001' })
  @IsString()
  @Matches(PHONE_PATTERN, {
    message: 'phone must be a valid phone number in E.164-ish format',
  })
  phone!: string;
}
