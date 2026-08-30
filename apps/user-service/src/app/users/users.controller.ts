import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser, JwtAuthGuard } from '@org/shared';
import type { AuthenticatedUser } from '@org/shared';
import { UsersService } from './users.service';
import {
  RegisterDeviceTokenDto,
  UpdateCallSettingsDto,
  UpdateNotificationPreferencesDto,
  UpdateProfileDto,
} from './dto';
import {
  CallSettingsView,
  DeviceTokenView,
  NotificationPreferencesView,
  UserProfileView,
} from './dto/user-views.dto';

/**
 * Every route is scoped to the caller's own token (`/me`) — there is no
 * user-id path parameter to tamper with, so horizontal privilege escalation is
 * structurally impossible here. Admin-facing, cross-user reads live in the
 * admin API instead.
 */
@ApiTags('users')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get('me')
  @ApiOperation({ summary: "The authenticated user's profile." })
  @ApiOkResponse({ type: UserProfileView })
  getProfile(@CurrentUser() user: AuthenticatedUser) {
    return this.users.getProfile(user.id);
  }

  @Patch('me')
  @ApiOperation({ summary: 'Update name, email, timezone or WhatsApp number.' })
  @ApiOkResponse({ type: UserProfileView })
  updateProfile(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateProfileDto,
  ) {
    return this.users.updateProfile(user.id, dto);
  }

  @Delete('me')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete the account (soft delete) and revoke the active session.',
  })
  @ApiNoContentResponse()
  async deleteAccount(@CurrentUser() user: AuthenticatedUser) {
    await this.users.deleteAccount(user.id);
  }

  @Get('me/call-settings')
  @ApiOperation({ summary: 'Accountability-call consent, window and daily cap.' })
  @ApiOkResponse({ type: CallSettingsView })
  getCallSettings(@CurrentUser() user: AuthenticatedUser) {
    return this.users.getCallSettings(user.id);
  }

  @Put('me/call-settings')
  @ApiOperation({
    summary:
      'Update call consent, window and daily cap. Toggling consent stamps or clears the consent timestamp.',
  })
  @ApiOkResponse({ type: CallSettingsView })
  updateCallSettings(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateCallSettingsDto,
  ) {
    return this.users.updateCallSettings(user.id, dto);
  }

  @Get('me/notification-preferences')
  @ApiOperation({ summary: 'Per-channel opt-ins and quiet hours.' })
  @ApiOkResponse({ type: NotificationPreferencesView })
  getNotificationPreferences(@CurrentUser() user: AuthenticatedUser) {
    return this.users.getNotificationPreferences(user.id);
  }

  @Put('me/notification-preferences')
  @ApiOperation({ summary: 'Update per-channel opt-ins and quiet hours.' })
  @ApiOkResponse({ type: NotificationPreferencesView })
  updateNotificationPreferences(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateNotificationPreferencesDto,
  ) {
    return this.users.updateNotificationPreferences(user.id, dto);
  }

  @Get('me/device-tokens')
  @ApiOperation({
    summary: "The caller's registered push devices. Tokens are returned truncated.",
  })
  @ApiOkResponse({ type: [DeviceTokenView] })
  listDeviceTokens(@CurrentUser() user: AuthenticatedUser) {
    return this.users.listDeviceTokens(user.id);
  }

  @Post('me/device-tokens')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Register or refresh a push token. Idempotent: the same token updates in place rather than duplicating.',
  })
  @ApiOkResponse({ type: DeviceTokenView })
  registerDeviceToken(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: RegisterDeviceTokenDto,
  ) {
    return this.users.registerDeviceToken(user.id, dto);
  }

  @Delete('me/device-tokens/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Deactivate one device (single-device logout).' })
  @ApiNoContentResponse()
  async removeDeviceToken(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.users.removeDeviceToken(user.id, id);
  }
}
