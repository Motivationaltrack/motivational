import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DevicePlatform, UserPlan, UserRole } from '@org/shared';

/**
 * The API's view of a user. Built field-by-field rather than by serializing
 * `UserEntity`, so a column added to the table later (a password hash, an
 * internal flag) cannot leak into a response just by existing.
 */
export class UserProfileView {
  @ApiProperty() id!: string;
  @ApiProperty() phone!: string;
  @ApiProperty({ nullable: true }) email!: string | null;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: UserPlan }) plan!: UserPlan;
  @ApiProperty({ enum: UserRole }) role!: UserRole;
  @ApiProperty({ nullable: true }) whatsappNumber!: string | null;
  @ApiProperty() timezone!: string;
  @ApiProperty() isActive!: boolean;
  @ApiProperty() createdAt!: Date;
}

export class CallSettingsView {
  @ApiProperty() callOptIn!: boolean;
  @ApiProperty({ nullable: true, description: 'When consent was granted; null when opted out.' })
  callOptInAt!: Date | null;
  @ApiProperty({ example: '07:00:00' }) callWindowStart!: string;
  @ApiProperty({ example: '21:00:00' }) callWindowEnd!: string;
  @ApiProperty({ example: 3 }) maxCallsPerDay!: number;
  @ApiProperty({ example: 'Asia/Kolkata', description: 'The window above is local to this zone.' })
  timezone!: string;
}

export class NotificationPreferencesView {
  @ApiProperty() pushEnabled!: boolean;
  @ApiProperty() whatsappEnabled!: boolean;
  @ApiProperty() smsEnabled!: boolean;
  @ApiProperty({ nullable: true, example: '22:00:00' }) quietHoursStart!: string | null;
  @ApiProperty({ nullable: true, example: '07:00:00' }) quietHoursEnd!: string | null;
}

export class DeviceTokenView {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: DevicePlatform }) platform!: DevicePlatform;
  @ApiPropertyOptional({ nullable: true }) deviceId!: string | null;
  @ApiProperty() isActive!: boolean;
  @ApiProperty({ nullable: true }) lastUsedAt!: Date | null;
  @ApiProperty() createdAt!: Date;
  @ApiProperty({
    example: '…c123',
    description:
      'Last 4 characters only. The full push token is a credential and is never returned.',
  })
  tokenSuffix!: string;
}
