import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { RedisKeys, RedisService } from '@org/redis';
import { AppLoggerService } from '@org/logger';
import {
  AuditAction,
  AuditService,
  DeviceTokenEntity,
  NotificationPreferenceEntity,
  UserEntity,
} from '@org/database';
import { AuditActorType } from '@org/shared';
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

/** Postgres unique-violation SQLSTATE. */
const PG_UNIQUE_VIOLATION = '23505';

/** Normalizes `HH:MM` to the `HH:MM:SS` Postgres `time` actually stores. */
function toSqlTime(value: string): string {
  return value.length === 5 ? `${value}:00` : value;
}

/** Minutes since local midnight, for ordering comparisons on `HH:MM[:SS]`. */
function minutesOfDay(value: string): number {
  const [hours, minutes] = value.split(':');
  return Number(hours) * 60 + Number(minutes);
}

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(UserEntity)
    private readonly users: Repository<UserEntity>,
    @InjectRepository(DeviceTokenEntity)
    private readonly deviceTokens: Repository<DeviceTokenEntity>,
    @InjectRepository(NotificationPreferenceEntity)
    private readonly notificationPreferences: Repository<NotificationPreferenceEntity>,
    private readonly dataSource: DataSource,
    private readonly redis: RedisService,
    private readonly audit: AuditService,
    private readonly logger: AppLoggerService,
  ) {
    this.logger.setContext(UsersService.name);
  }

  // ---------------------------------------------------------------- profile

  async getProfile(userId: string): Promise<UserProfileView> {
    return this.toProfileView(await this.requireUser(userId));
  }

  async updateProfile(
    userId: string,
    dto: UpdateProfileDto,
  ): Promise<UserProfileView> {
    const user = await this.requireUser(userId);

    if (dto.name !== undefined) user.name = dto.name;
    if (dto.email !== undefined) user.email = dto.email;
    if (dto.timezone !== undefined) user.timezone = dto.timezone;
    if (dto.whatsappNumber !== undefined) user.whatsappNumber = dto.whatsappNumber;

    const saved = await this.saveTranslatingUniqueViolation(user, () => {
      // `uq_users_email_active` only covers live rows, so this is the only
      // conflict a profile update can raise.
      return new ConflictException('That email is already registered');
    });

    await this.audit.record({
      actorType: AuditActorType.USER,
      actorId: userId,
      action: AuditAction.USER_UPDATED,
      entityType: 'user',
      entityId: userId,
      // Field names only — never the values, which are user PII.
      metadata: { fields: Object.keys(dto) },
    });

    return this.toProfileView(saved);
  }

  /**
   * Soft-deletes the account and revokes the live session in one go.
   *
   * Soft delete rather than a row delete because `activity_logs`, `call_logs`
   * and `audit_logs` must survive the account for operational and compliance
   * reasons. The partial unique indexes are scoped to live rows, so the phone
   * and email are immediately free for re-registration.
   */
  async deleteAccount(userId: string): Promise<void> {
    const user = await this.requireUser(userId);

    await this.dataSource.transaction(async (manager) => {
      await manager.getRepository(UserEntity).softRemove(user);
      // Push tokens are a live delivery target, not history: deactivate them so
      // nothing addresses a deleted account.
      await manager
        .getRepository(DeviceTokenEntity)
        .update({ userId, isActive: true }, { isActive: false });
    });

    // Outside the transaction: Redis is not transactional, and a stale session
    // key is a security problem, so it is cleared even if the audit write fails.
    await this.redis.del(RedisKeys.session(userId));

    await this.audit.record({
      actorType: AuditActorType.USER,
      actorId: userId,
      action: AuditAction.USER_DELETED,
      entityType: 'user',
      entityId: userId,
    });

    this.logger.log(`Account soft-deleted and session revoked for user ${userId}`);
  }

  // ---------------------------------------------------------- call settings

  async getCallSettings(userId: string): Promise<CallSettingsView> {
    return this.toCallSettingsView(await this.requireUser(userId));
  }

  async updateCallSettings(
    userId: string,
    dto: UpdateCallSettingsDto,
  ): Promise<CallSettingsView> {
    const user = await this.requireUser(userId);

    const start = dto.callWindowStart
      ? toSqlTime(dto.callWindowStart)
      : user.callWindowStart;
    const end = dto.callWindowEnd ? toSqlTime(dto.callWindowEnd) : user.callWindowEnd;

    // A call window is deliberately not allowed to wrap midnight. Quiet hours
    // wrap (22:00–07:00 is the normal case); a *call* window that wrapped would
    // authorize 03:00 accountability calls, which contradicts the product's
    // "correct behaviour, never harass" position.
    if (minutesOfDay(start) >= minutesOfDay(end)) {
      throw new BadRequestException(
        'callWindowStart must be earlier in the day than callWindowEnd',
      );
    }

    user.callWindowStart = start;
    user.callWindowEnd = end;

    if (dto.maxCallsPerDay !== undefined) {
      user.maxCallsPerDay = dto.maxCallsPerDay;
    }

    let consentChanged: 'granted' | 'revoked' | null = null;
    if (dto.callOptIn !== undefined && dto.callOptIn !== user.callOptIn) {
      user.callOptIn = dto.callOptIn;
      // The timestamp is the record of *when* consent was given — the call
      // engine's eligibility gate reads it, so it is stamped here and nowhere else.
      user.callOptInAt = dto.callOptIn ? new Date() : null;
      consentChanged = dto.callOptIn ? 'granted' : 'revoked';
    }

    const saved = await this.users.save(user);

    if (consentChanged) {
      await this.audit.record({
        actorType: AuditActorType.USER,
        actorId: userId,
        action:
          consentChanged === 'granted'
            ? AuditAction.CALL_CONSENT_GRANTED
            : AuditAction.CALL_CONSENT_REVOKED,
        entityType: 'user',
        entityId: userId,
      });
    }

    return this.toCallSettingsView(saved);
  }

  // ------------------------------------------------ notification preferences

  async getNotificationPreferences(
    userId: string,
  ): Promise<NotificationPreferencesView> {
    return this.toPreferencesView(await this.requirePreferences(userId));
  }

  async updateNotificationPreferences(
    userId: string,
    dto: UpdateNotificationPreferencesDto,
  ): Promise<NotificationPreferencesView> {
    const prefs = await this.requirePreferences(userId);

    if (dto.pushEnabled !== undefined) prefs.pushEnabled = dto.pushEnabled;
    if (dto.whatsappEnabled !== undefined) prefs.whatsappEnabled = dto.whatsappEnabled;
    if (dto.smsEnabled !== undefined) prefs.smsEnabled = dto.smsEnabled;

    if (dto.quietHoursStart !== undefined) {
      prefs.quietHoursStart = dto.quietHoursStart
        ? toSqlTime(dto.quietHoursStart)
        : null;
    }
    if (dto.quietHoursEnd !== undefined) {
      prefs.quietHoursEnd = dto.quietHoursEnd ? toSqlTime(dto.quietHoursEnd) : null;
    }

    // Quiet hours are only meaningful as a pair; one half alone gives the
    // notification policy no window to test against.
    const hasStart = prefs.quietHoursStart !== null;
    const hasEnd = prefs.quietHoursEnd !== null;
    if (hasStart !== hasEnd) {
      throw new BadRequestException(
        'quietHoursStart and quietHoursEnd must be set together, or both cleared',
      );
    }
    if (hasStart && prefs.quietHoursStart === prefs.quietHoursEnd) {
      throw new BadRequestException(
        'quietHoursStart and quietHoursEnd must differ — an empty or all-day window is ambiguous',
      );
    }

    return this.toPreferencesView(await this.notificationPreferences.save(prefs));
  }

  // ----------------------------------------------------------- device tokens

  async listDeviceTokens(userId: string): Promise<DeviceTokenView[]> {
    const rows = await this.deviceTokens.find({
      where: { userId },
      order: { createdAt: 'DESC' },
    });
    return rows.map((row) => this.toDeviceTokenView(row));
  }

  /**
   * Registers or refreshes a push token.
   *
   * `device_tokens.token` is globally unique, so the same physical device
   * re-registering — or a device handed to a different user — updates the
   * existing row rather than colliding. Re-registering always reactivates:
   * a token the provider previously rejected becomes valid again once the app
   * presents it afresh.
   */
  async registerDeviceToken(
    userId: string,
    dto: RegisterDeviceTokenDto,
  ): Promise<DeviceTokenView> {
    await this.requireUser(userId);

    const existing = await this.deviceTokens.findOne({ where: { token: dto.token } });

    const row =
      existing ??
      this.deviceTokens.create({
        token: dto.token,
        userId,
      });

    row.userId = userId;
    row.platform = dto.platform;
    row.deviceId = dto.deviceId ?? null;
    row.isActive = true;
    row.lastUsedAt = new Date();

    const saved = await this.deviceTokens.save(row);

    await this.audit.record({
      actorType: AuditActorType.USER,
      actorId: userId,
      action: AuditAction.DEVICE_TOKEN_REGISTERED,
      entityType: 'device_token',
      entityId: saved.id,
      // The token itself is a delivery credential and is never recorded.
      metadata: { platform: saved.platform, deviceId: saved.deviceId },
    });

    return this.toDeviceTokenView(saved);
  }

  /**
   * Deactivates one of the caller's device tokens (used on logout of a single
   * device). Scoped by `userId` so one user cannot unregister another's device.
   *
   * Idempotent: deleting an already-deactivated token succeeds silently, because
   * a mobile client retrying a logout should not see an error. The retry is a
   * no-op though — it neither re-writes the row nor emits a second audit entry,
   * so the trail records when the device was actually unregistered.
   */
  async removeDeviceToken(userId: string, deviceTokenId: string): Promise<void> {
    // Scoped read first: it separates "not yours / never existed" (404) from
    // "already deactivated" (silent success), which a bare UPDATE cannot do —
    // its affected-count is 1 in both the first and the repeat call.
    const row = await this.deviceTokens.findOne({
      where: { id: deviceTokenId, userId },
    });

    if (!row) {
      throw new NotFoundException('Device token not found');
    }

    if (!row.isActive) {
      return;
    }

    await this.deviceTokens.update({ id: deviceTokenId, userId }, { isActive: false });

    await this.audit.record({
      actorType: AuditActorType.USER,
      actorId: userId,
      action: AuditAction.DEVICE_TOKEN_REMOVED,
      entityType: 'device_token',
      entityId: deviceTokenId,
    });
  }

  // ----------------------------------------------------------------- helpers

  private async requireUser(userId: string): Promise<UserEntity> {
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user) {
      // Also the soft-deleted case: TypeORM excludes deleted rows by default, so
      // a token issued before deletion resolves to "not found" rather than 500.
      throw new NotFoundException('User not found');
    }
    return user;
  }

  /** Preference rows are created lazily — registration does not make one. */
  private async requirePreferences(
    userId: string,
  ): Promise<NotificationPreferenceEntity> {
    await this.requireUser(userId);

    const existing = await this.notificationPreferences.findOne({
      where: { userId },
    });
    if (existing) {
      return existing;
    }

    const created = this.notificationPreferences.create({ userId });
    try {
      return await this.notificationPreferences.save(created);
    } catch (err) {
      // Two concurrent first-time requests race on `UNIQUE(user_id)`; the loser
      // re-reads the winner's row instead of failing the request.
      if ((err as { code?: string }).code === PG_UNIQUE_VIOLATION) {
        const row = await this.notificationPreferences.findOne({ where: { userId } });
        if (row) return row;
      }
      throw err;
    }
  }

  private async saveTranslatingUniqueViolation(
    user: UserEntity,
    toError: () => Error,
  ): Promise<UserEntity> {
    try {
      return await this.users.save(user);
    } catch (err) {
      if ((err as { code?: string }).code === PG_UNIQUE_VIOLATION) {
        throw toError();
      }
      throw err;
    }
  }

  private toProfileView(user: UserEntity): UserProfileView {
    return {
      id: user.id,
      phone: user.phone,
      email: user.email,
      name: user.name,
      plan: user.plan,
      role: user.role,
      whatsappNumber: user.whatsappNumber,
      timezone: user.timezone,
      isActive: user.isActive,
      createdAt: user.createdAt,
    };
  }

  private toCallSettingsView(user: UserEntity): CallSettingsView {
    return {
      callOptIn: user.callOptIn,
      callOptInAt: user.callOptInAt,
      callWindowStart: user.callWindowStart,
      callWindowEnd: user.callWindowEnd,
      maxCallsPerDay: user.maxCallsPerDay,
      timezone: user.timezone,
    };
  }

  private toPreferencesView(
    prefs: NotificationPreferenceEntity,
  ): NotificationPreferencesView {
    return {
      pushEnabled: prefs.pushEnabled,
      whatsappEnabled: prefs.whatsappEnabled,
      smsEnabled: prefs.smsEnabled,
      quietHoursStart: prefs.quietHoursStart,
      quietHoursEnd: prefs.quietHoursEnd,
    };
  }

  private toDeviceTokenView(row: DeviceTokenEntity): DeviceTokenView {
    return {
      id: row.id,
      platform: row.platform,
      deviceId: row.deviceId,
      isActive: row.isActive,
      lastUsedAt: row.lastUsedAt,
      createdAt: row.createdAt,
      tokenSuffix: row.token.slice(-4),
    };
  }
}
