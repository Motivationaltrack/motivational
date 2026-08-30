/**
 * Redis key conventions and TTLs, per MAP_Developer_Architecture_Guide.docx §2.1.
 * Centralized so no service reinvents a key format that collides with another's.
 */

export const RedisKeys = {
  session: (userId: string) => `session:${userId}`,
  otp: (phone: string) => `otp:${phone}`,
  rateLimitCall: (userId: string, date: string) =>
    `rate_limit:call:${userId}:${date}`,
  rateLimitOtp: (phone: string) => `rate_limit:otp:${phone}`,
  /**
   * Not in the original docx key list — added to enforce OTP verify-attempt
   * limiting (docs security requirement §21) and cap 6-digit brute-forcing
   * within the OTP's own validity window. Same TTL as the OTP itself so it
   * expires alongside it.
   */
  otpAttempts: (phone: string) => `otp_attempts:${phone}`,
  /**
   * Failed admin password attempts, keyed by email. The OTP paths are throttled
   * by `rateLimitOtp`; the admin credential path needs its own counter or it is
   * the one unthrottled way into the system (docs security requirement §21).
   */
  rateLimitAdminLogin: (email: string) =>
    `rate_limit:admin_login:${email.toLowerCase()}`,
  habitSchedule: (date: string) => `habit_schedule:${date}`,
  streakCache: (habitId: string) => `streak_cache:${habitId}`,
  userProfile: (userId: string) => `user_profile:${userId}`,
  adminSession: (adminId: string) => `admin_session:${adminId}`,
  /** Idempotency guard: prevents a scheduler restart from re-publishing `habit.missed` for the same day. */
  missedFired: (habitId: string, date: string) =>
    `missed_fired:${habitId}:${date}`,
} as const;

export const RedisTtlSeconds = {
  SESSION: 30 * 24 * 60 * 60,
  OTP: 5 * 60,
  RATE_LIMIT_CALL: 24 * 60 * 60,
  RATE_LIMIT_OTP: 10 * 60,
  OTP_ATTEMPTS: 5 * 60,
  RATE_LIMIT_ADMIN_LOGIN: 15 * 60,
  HABIT_SCHEDULE: 48 * 60 * 60,
  STREAK_CACHE: 60 * 60,
  USER_PROFILE: 15 * 60,
  ADMIN_SESSION: 8 * 60 * 60,
  MISSED_FIRED: 24 * 60 * 60,
} as const;
