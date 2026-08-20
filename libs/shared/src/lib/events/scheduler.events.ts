export const REMINDER_TRIGGER_ROUTING_KEY = 'reminder.trigger';

/** Published ahead of a habit's deadline (per `reminder_offset_mins`) — distinct from the missed-detection path. */
export interface ReminderTriggerEvent {
  userId: string;
  habitId: string;
  scheduledTime: string;
}
