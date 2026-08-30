import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { DevicePlatform } from '@org/shared';

export class RegisterDeviceTokenDto {
  @ApiProperty({
    example: 'fcm-token-abc123',
    description: 'Provider-issued push token. Re-registering the same token updates it in place.',
  })
  @IsString()
  @MinLength(8)
  @MaxLength(4096)
  token!: string;

  @ApiProperty({ enum: DevicePlatform, example: DevicePlatform.ANDROID })
  @IsEnum(DevicePlatform)
  platform!: DevicePlatform;

  @ApiPropertyOptional({
    example: 'pixel-8-a1b2c3',
    description: 'Stable client-side device identifier, when the app can supply one.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  deviceId?: string;
}
