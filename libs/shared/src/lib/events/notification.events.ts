import { NotificationType } from '../enums';

export const NOTIFICATION_PUSH_ROUTING_KEY = 'notification.push';
export const NOTIFICATION_WHATSAPP_ROUTING_KEY = 'notification.whatsapp';
export const NOTIFICATION_SMS_ROUTING_KEY = 'notification.sms';
export const NOTIFICATION_SENT_ROUTING_KEY = 'notification.sent';
export const NOTIFICATION_FAILED_ROUTING_KEY = 'notification.failed';

/**
 * Carries no device token on purpose: a user may have several devices, and a
 * token can rotate between publish and consume. notification-service resolves
 * the user's active `device_tokens` rows at dispatch time and fans out.
 */
export interface NotificationPushEvent {
  userId: string;
  title: string;
  body: string;
  type: NotificationType;
  data?: { habitId?: string };
}

export interface NotificationWhatsappEvent {
  userId: string;
  phone: string;
  /** Matches `notification_templates.type` + `channel = 'whatsapp'`. */
  template: NotificationType;
  params: Record<string, string>;
}

export interface NotificationSmsEvent {
  userId: string;
  phone: string;
  message: string;
}
