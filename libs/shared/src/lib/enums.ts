/**
 * Enum values mirror the Postgres enum types defined in `schema.sql` exactly.
 * `schema.sql` is the source of truth for these values (see docs/ARCHITECTURE_AUDIT.md §3) —
 * any change here requires a matching migration.
 */

export enum UserPlan {
  FREE = 'free',
  PREMIUM = 'premium',
  ENTERPRISE = 'enterprise',
}

export enum UserRole {
  USER = 'user',
  ADMIN = 'admin',
  SUPER_ADMIN = 'super_admin',
}

export enum GoalCategory {
  EXAM = 'exam',
  FITNESS = 'fitness',
  ADDICTION = 'addiction',
  HABIT = 'habit',
  SPORTS = 'sports',
}

export enum GoalStatus {
  ACTIVE = 'active',
  PAUSED = 'paused',
  COMPLETED = 'completed',
  ABANDONED = 'abandoned',
}

export enum HabitFrequency {
  DAILY = 'daily',
  WEEKDAYS = 'weekdays',
  WEEKENDS = 'weekends',
  CUSTOM = 'custom',
}

export enum ActivityStatus {
  DONE = 'done',
  MISSED = 'missed',
  SKIPPED = 'skipped',
}

export enum CallStatus {
  INITIATED = 'initiated',
  ANSWERED = 'answered',
  MISSED = 'missed',
  FAILED = 'failed',
  BUSY = 'busy',
}

export enum NotificationChannel {
  PUSH = 'push',
  WHATSAPP = 'whatsapp',
  SMS = 'sms',
  EMAIL = 'email',
}

export enum NotificationType {
  REMINDER = 'reminder',
  MISSED = 'missed',
  MOTIVATION = 'motivation',
  SYSTEM = 'system',
  PROMO = 'promo',
  CALL_FOLLOWUP = 'call_followup',
}

export enum NotificationStatus {
  SENT = 'sent',
  DELIVERED = 'delivered',
  FAILED = 'failed',
  READ = 'read',
}

export enum SubscriptionPlan {
  PREMIUM = 'premium',
  ENTERPRISE = 'enterprise',
}

export enum SubscriptionStatus {
  ACTIVE = 'active',
  CANCELLED = 'cancelled',
  EXPIRED = 'expired',
  TRIAL = 'trial',
}

export enum BillingCycle {
  MONTHLY = 'monthly',
  QUARTERLY = 'quarterly',
  YEARLY = 'yearly',
}

export enum PaymentProvider {
  RAZORPAY = 'razorpay',
  STRIPE = 'stripe',
}

export enum DevicePlatform {
  IOS = 'ios',
  ANDROID = 'android',
  WEB = 'web',
}

export enum AuditActorType {
  USER = 'user',
  ADMIN = 'admin',
  /** Scheduler, workers, migrations — anything with no human behind it. */
  SYSTEM = 'system',
}
