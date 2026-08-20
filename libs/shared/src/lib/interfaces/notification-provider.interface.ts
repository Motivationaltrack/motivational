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
