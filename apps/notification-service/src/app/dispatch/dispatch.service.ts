import { Inject, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AppLoggerService } from '@org/logger';
import { RedisService, RedisTtlSeconds } from '@org/redis';
import { EXCHANGES, EventPublisher } from '@org/rabbitmq';
import {
  DeviceTokenEntity,
  NotificationLogEntity,
  NotificationPreferenceEntity,
  UserEntity,
} from '@org/database';
import type { NotificationProvider } from '@org/shared';
import {
  NOTIFICATION_FAILED_ROUTING_KEY,
  NOTIFICATION_PROVIDERS,
  NOTIFICATION_SENT_ROUTING_KEY,
  NotificationChannel,
  NotificationStatus,
  NotificationType,
} from '@org/shared';
import { TemplateService } from './template.service';

export interface DispatchRequest {
  userId: string;
  channel: NotificationChannel;
  type: NotificationType;
  /** Message the caller wants sent, used when no template row applies. */
  body: string;
  title?: string;
  /** Template placeholders. */
  params?: Record<string, string>;
  habitId?: string;
  /** Explicit recipient; resolved from the user when omitted. */
  recipient?: string;
  /**
   * Stable key for this logical notification. A redelivered message carrying
   * the same key is not sent twice.
   */
  idempotencyKey: string;
}

export interface DispatchResult {
  delivered: number;
  failed: number;
  skipped: boolean;
  reason?: string;
}

@Injectable()
export class DispatchService {
  private readonly byChannel: Map<NotificationChannel, NotificationProvider>;

  constructor(
    @Inject(NOTIFICATION_PROVIDERS)
    providers: NotificationProvider[],
    @InjectRepository(UserEntity)
    private readonly users: Repository<UserEntity>,
    @InjectRepository(DeviceTokenEntity)
    private readonly deviceTokens: Repository<DeviceTokenEntity>,
    @InjectRepository(NotificationLogEntity)
    private readonly logs: Repository<NotificationLogEntity>,
    @InjectRepository(NotificationPreferenceEntity)
    private readonly preferences: Repository<NotificationPreferenceEntity>,
    private readonly templates: TemplateService,
    private readonly redis: RedisService,
    private readonly publisher: EventPublisher,
    private readonly logger: AppLoggerService,
  ) {
    this.logger.setContext(DispatchService.name);
    this.byChannel = new Map(providers.map((p) => [p.channel, p]));
  }

  /**
   * Delivers one notification.
   *
   * The preference re-check here is deliberate duplication of the accountability
   * engine's policy gate. The two are separated by a queue, and a user can
   * disable a channel in the seconds between the decision and the delivery —
   * the last word on whether to contact someone belongs to the code about to
   * do it.
   */
  async dispatch(request: DispatchRequest): Promise<DispatchResult> {
    const claimed = await this.claim(request.idempotencyKey);
    if (!claimed) {
      this.logger.log('Duplicate notification ignored', {
        idempotencyKey: request.idempotencyKey,
      });
      return { delivered: 0, failed: 0, skipped: true, reason: 'duplicate' };
    }

    const user = await this.users.findOne({ where: { id: request.userId } });
    if (!user || !user.isActive) {
      return this.skip(request, 'user_unavailable');
    }

    if (!(await this.channelEnabled(request.userId, request.channel))) {
      return this.skip(request, 'channel_disabled');
    }

    const provider = this.byChannel.get(request.channel);
    if (!provider) {
      // Configuration error, not a per-message one: surfaced loudly rather than
      // retried, since the next attempt would find the same missing provider.
      this.logger.error('No provider registered for channel', undefined, {
        channel: request.channel,
      });
      return this.skip(request, 'no_provider');
    }

    const recipients = await this.resolveRecipients(request, user);
    if (recipients.length === 0) {
      return this.skip(request, 'no_recipient');
    }

    const rendered = await this.templates.render(
      request.type,
      request.channel,
      request.params ?? {},
      request.body,
      request.title,
    );

    let delivered = 0;
    let failed = 0;

    // Push fans out across every registered device; other channels have one
    // recipient. A failure on one device must not abort the others.
    for (const recipient of recipients) {
      const result = await provider.send({
        userId: user.id,
        recipient,
        title: rendered.title ?? undefined,
        body: rendered.body,
        metadata: request.habitId ? { habitId: request.habitId } : undefined,
      });

      await this.record(request, rendered.body, rendered.title, result.status, result.providerMessageId);

      if (result.status === NotificationStatus.FAILED) {
        failed += 1;
      } else {
        delivered += 1;
        await this.touchDevice(request.channel, recipient);
      }
    }

    await this.publisher.publish(
      EXCHANGES.NOTIFICATION,
      delivered > 0 ? NOTIFICATION_SENT_ROUTING_KEY : NOTIFICATION_FAILED_ROUTING_KEY,
      {
        userId: user.id,
        channel: request.channel,
        type: request.type,
        habitId: request.habitId,
        delivered,
        failed,
      },
      { eventId: `${request.idempotencyKey}:result` },
    );

    // Every recipient failing means nothing was delivered — release the claim
    // so a retry can genuinely try again rather than being deduped away.
    if (delivered === 0) {
      await this.redis.del(this.claimKey(request.idempotencyKey));
    }

    this.logger.log('Notification dispatched', {
      channel: request.channel,
      type: request.type,
      delivered,
      failed,
    });

    return { delivered, failed, skipped: false };
  }

  private async claim(idempotencyKey: string): Promise<boolean> {
    try {
      return await this.redis.setIfNotExists(
        this.claimKey(idempotencyKey),
        RedisTtlSeconds.MISSED_FIRED,
      );
    } catch (err) {
      // Redis unavailable. Proceed rather than drop: a duplicate notification is
      // a smaller harm than silently sending nothing, and the per-habit cap
      // upstream still bounds the volume.
      this.logger.error(
        'Idempotency claim failed; proceeding without it',
        (err as Error).stack,
      );
      return true;
    }
  }

  private claimKey(idempotencyKey: string): string {
    return `notification_sent:${idempotencyKey}`;
  }

  private async channelEnabled(
    userId: string,
    channel: NotificationChannel,
  ): Promise<boolean> {
    const prefs = await this.preferences.findOne({ where: { userId } });

    // No preference row means defaults: push on, the rest off.
    if (!prefs) {
      return channel === NotificationChannel.PUSH;
    }

    switch (channel) {
      case NotificationChannel.PUSH:
        return prefs.pushEnabled;
      case NotificationChannel.WHATSAPP:
        return prefs.whatsappEnabled;
      case NotificationChannel.SMS:
        return prefs.smsEnabled;
      case NotificationChannel.EMAIL:
        return true;
      default:
        return false;
    }
  }

  /**
   * Push resolves to every active device token; other channels resolve to a
   * single number or address. Tokens are read at dispatch time, never carried
   * on the event — a token can rotate between publish and consume.
   */
  private async resolveRecipients(
    request: DispatchRequest,
    user: UserEntity,
  ): Promise<string[]> {
    if (request.recipient) {
      return [request.recipient];
    }

    if (request.channel === NotificationChannel.PUSH) {
      const devices = await this.deviceTokens.find({
        where: { userId: user.id, isActive: true },
      });
      return devices.map((device) => device.token);
    }

    if (request.channel === NotificationChannel.EMAIL) {
      return user.email ? [user.email] : [];
    }

    const phone =
      request.channel === NotificationChannel.WHATSAPP
        ? (user.whatsappNumber ?? user.phone)
        : user.phone;

    return phone ? [phone] : [];
  }

  /** Records the attempt, successful or not, so delivery is auditable. */
  private async record(
    request: DispatchRequest,
    body: string,
    title: string | null,
    status: NotificationStatus,
    providerMessageId?: string,
  ): Promise<void> {
    try {
      await this.logs.save(
        this.logs.create({
          userId: request.userId,
          habitId: request.habitId ?? null,
          channel: request.channel,
          type: request.type,
          title,
          body,
          status,
          providerMessageId: providerMessageId ?? null,
        }),
      );
    } catch (err) {
      // A logging failure must not lose a notification that was delivered.
      this.logger.error(
        'Failed to write notification_logs row',
        (err as Error).stack,
      );
    }
  }

  private async touchDevice(
    channel: NotificationChannel,
    recipient: string,
  ): Promise<void> {
    if (channel !== NotificationChannel.PUSH) return;

    await this.deviceTokens
      .update({ token: recipient }, { lastUsedAt: new Date() })
      .catch(() => undefined);
  }

  private async skip(
    request: DispatchRequest,
    reason: string,
  ): Promise<DispatchResult> {
    // Release the claim so a genuine later attempt is not deduped away.
    await this.redis.del(this.claimKey(request.idempotencyKey)).catch(() => undefined);

    this.logger.log('Notification skipped', {
      channel: request.channel,
      type: request.type,
      reason,
    });

    return { delivered: 0, failed: 0, skipped: true, reason };
  }
}
