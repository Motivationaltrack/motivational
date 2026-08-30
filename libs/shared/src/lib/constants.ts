import { GoalCategory } from './enums';

/**
 * Accountability intervention priority by goal category — 1 is highest priority,
 * 5 is lowest. Centralized here per docs/ARCHITECTURE_AUDIT.md §4 so priority rules
 * are never re-implemented or duplicated in goal-service, call-engine, or analytics.
 * Source: MAP_Developer_Architecture_Guide.docx §9.4 / §6.3 (the two sections agree).
 */
export const GOAL_CATEGORY_PRIORITY: Record<GoalCategory, number> = {
  [GoalCategory.ADDICTION]: 1,
  [GoalCategory.EXAM]: 2,
  [GoalCategory.SPORTS]: 3,
  [GoalCategory.FITNESS]: 4,
  [GoalCategory.HABIT]: 5,
};

/** Matches `goals.call_priority` CHECK (call_priority BETWEEN 1 AND 5) in schema.sql. */
export const MIN_CALL_PRIORITY = 1;
export const MAX_CALL_PRIORITY = 5;

/** Matches `users.call_window_start` / `call_window_end` defaults in schema.sql. */
export const DEFAULT_CALL_WINDOW_START = '07:00';
export const DEFAULT_CALL_WINDOW_END = '21:00';

/** Matches `users.max_calls_per_day` default in schema.sql. */
export const DEFAULT_MAX_CALLS_PER_DAY = 3;

/** Matches `users.timezone` default in schema.sql. */
export const DEFAULT_TIMEZONE = 'Asia/Kolkata';

export const DEFAULT_CALL_PROVIDER = 'exotel';

export const API_VERSION_PREFIX = '/api/v1';

/** Max OTP requests per phone within RedisTtlSeconds.RATE_LIMIT_OTP. */
export const MAX_OTP_REQUESTS_PER_WINDOW = 3;
/** Max wrong-code attempts per phone before the OTP is invalidated and a new one is required. */
export const MAX_OTP_VERIFY_ATTEMPTS = 5;
export const OTP_LENGTH = 6;

/**
 * Failed admin password attempts allowed per email within
 * RedisTtlSeconds.RATE_LIMIT_ADMIN_LOGIN before the account is locked out.
 */
export const MAX_ADMIN_LOGIN_ATTEMPTS = 5;
