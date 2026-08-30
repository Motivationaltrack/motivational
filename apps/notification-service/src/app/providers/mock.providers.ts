import { Injectable } from '@nestjs/common';
import { AppLoggerService } from '@org/logger';
import {
  NotificationChannel,
  NotificationProvider,
  NotificationStatus,
  SendNotificationParams,
  SendNotificationResult,
} from '@org/shared';

/**
 * Local-development providers.
 *
 * These deliver nothing. They record what *would* have been sent and return a
 * clearly-marked identifier, so the whole pipeline — policy, templating,
 * dispatch, logging, retries — is exercisable without credentials, and so a
 * `mock-…` id in `notification_logs.provider_message_id` is unmistakable in any
 * database or dashboard. Nothing here ever reports a real delivery.
 *
 * Each concrete provider declares its own constructor rather than inheriting
 * one. Nest emits `design:paramtypes` only for a class that *has* a
 * constructor, so a subclass relying on its parent's signature receives
 * `undefined` for every dependency — which typechecks perfectly and then throws
 * at boot.
 */
abstract class MockNotificationProvider implements NotificationProvider {
  abstract readonly channel: NotificationChannel;

  protected constructor(protected readonly logger: AppLoggerService) {}

  async send(params: SendNotificationParams): Promise<SendNotificationResult> {
    const providerMessageId = `mock-${this.channel}-${crypto.randomUUID()}`;

    this.logger.log(`[MOCK ${this.channel}] not actually delivered`, {
      channel: this.channel,
      userId: params.userId,
      // The recipient is a phone number, email or push token — all identifying,
      // and a push token is a delivery credential. Only its shape is logged.
      recipientLength: params.recipient.length,
      title: params.title,
      bodyPreview: params.body.slice(0, 80),
      providerMessageId,
    });

    return { providerMessageId, status: NotificationStatus.SENT };
  }
}

@Injectable()
export class MockPushProvider extends MockNotificationProvider {
  readonly channel = NotificationChannel.PUSH;

  constructor(logger: AppLoggerService) {
    super(logger);
    logger.setContext(MockPushProvider.name);
  }
}

@Injectable()
export class MockWhatsappProvider extends MockNotificationProvider {
  readonly channel = NotificationChannel.WHATSAPP;

  constructor(logger: AppLoggerService) {
    super(logger);
    logger.setContext(MockWhatsappProvider.name);
  }
}

@Injectable()
export class MockSmsProvider extends MockNotificationProvider {
  readonly channel = NotificationChannel.SMS;

  constructor(logger: AppLoggerService) {
    super(logger);
    logger.setContext(MockSmsProvider.name);
  }
}

@Injectable()
export class MockEmailProvider extends MockNotificationProvider {
  readonly channel = NotificationChannel.EMAIL;

  constructor(logger: AppLoggerService) {
    super(logger);
    logger.setContext(MockEmailProvider.name);
  }
}
