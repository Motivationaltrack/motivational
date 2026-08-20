export const ANALYTICS_EVENT_ROUTING_KEY = 'analytics.event';

/** Mirrors the `analytics_events` table shape (`event`, `user_id`, `properties` JSONB). */
export interface AnalyticsEvent {
  event: string;
  userId?: string;
  properties: Record<string, unknown>;
  timestamp: string;
}
