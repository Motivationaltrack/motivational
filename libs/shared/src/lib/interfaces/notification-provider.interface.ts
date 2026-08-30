import { NotificationChannel, NotificationStatus } from '../enums';

export interface SendNotificationParams {
  userId: string;
  /** Phone number, FCM token, or email address depending on the channel. */
  recipient: string;
  title?: string;
  body: string;
  metadata?: Record<string, unknown>;
}

export interface SendNotificationResult {
  providerMessageId?: string;
  status: NotificationStatus;
}

/**
 * One implementation per channel (push/whatsapp/sms/email). notification-service
 * selects an implementation by `NotificationChannel`; it must never branch on a
 * concrete vendor SDK directly.
 */
export interface NotificationProvider {
  readonly channel: NotificationChannel;
  send(params: SendNotificationParams): Promise<SendNotificationResult>;
}

/**
 * DI token for the registered provider set, injected as `NotificationProvider[]`.
 *
 * A token rather than concrete classes so which implementation backs a channel
 * — real vendor adapter or local mock — is decided in one factory from the
 * available credentials, and nothing downstream can tell the difference.
 */
export const NOTIFICATION_PROVIDERS = Symbol('NOTIFICATION_PROVIDERS');
