import { randomInt } from 'node:crypto';
import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { RedisKeys, RedisService, RedisTtlSeconds } from '@org/redis';
import { AppLoggerService } from '@org/logger';
import {
  MAX_OTP_REQUESTS_PER_WINDOW,
  MAX_OTP_VERIFY_ATTEMPTS,
  OTP_LENGTH,
} from '@org/shared';

/**
 * OTP generation/verification against Redis. Never logs the OTP value itself —
 * only outcomes (requested/verified/rejected) with phone + reason, per the
 * security requirement in docs/ARCHITECTURE_AUDIT.md §21.
 */
@Injectable()
export class OtpService {
  constructor(
    private readonly redis: RedisService,
    private readonly logger: AppLoggerService,
  ) {
    this.logger.setContext(OtpService.name);
  }

  /** Returns the generated OTP only so the caller can decide whether to echo it (dev/mock mode). */
  async requestOtp(phone: string): Promise<string> {
    const rateLimitKey = RedisKeys.rateLimitOtp(phone);
    const requestCount = await this.redis.incr(
      rateLimitKey,
      RedisTtlSeconds.RATE_LIMIT_OTP,
    );
    if (requestCount > MAX_OTP_REQUESTS_PER_WINDOW) {
      this.logger.warn('OTP request rate-limited', { phone });
      throw new HttpException(
        'Too many OTP requests. Try again later.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const otp = randomInt(0, 10 ** OTP_LENGTH)
      .toString()
      .padStart(OTP_LENGTH, '0');
    await this.redis.set(RedisKeys.otp(phone), otp, RedisTtlSeconds.OTP);
    await this.redis.del(RedisKeys.otpAttempts(phone));

    this.logger.log('OTP requested', { phone });
    return otp;
  }

  /**
   * Validates the OTP without consuming it, so a caller that fails a later
   * check (e.g. registration missing a name) doesn't burn a code the user
   * would then have to re-request. Callers MUST call `consumeOtp` once every
   * other precondition has passed.
   */
  async assertOtpValid(phone: string, submittedOtp: string): Promise<void> {
    const attempts = await this.redis.incr(
      RedisKeys.otpAttempts(phone),
      RedisTtlSeconds.OTP_ATTEMPTS,
    );
    if (attempts > MAX_OTP_VERIFY_ATTEMPTS) {
      await this.redis.del(RedisKeys.otp(phone));
      this.logger.warn('OTP verify attempts exceeded — OTP invalidated', {
        phone,
      });
      throw new HttpException(
        'Too many incorrect attempts. Request a new OTP.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const storedOtp = await this.redis.get(RedisKeys.otp(phone));
    if (!storedOtp) {
      this.logger.warn('OTP verify failed: expired or never requested', {
        phone,
      });
      throw new HttpException(
        'OTP expired or not found. Request a new one.',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (storedOtp !== submittedOtp) {
      this.logger.warn('OTP verify failed: mismatch', {
        phone,
        attempt: attempts,
      });
      throw new HttpException('Incorrect OTP.', HttpStatus.BAD_REQUEST);
    }

    this.logger.log('OTP verified', { phone });
  }

  /** One-time use: call only after every other precondition has passed. */
  async consumeOtp(phone: string): Promise<void> {
    await this.redis.del(RedisKeys.otp(phone));
    await this.redis.del(RedisKeys.otpAttempts(phone));
  }
}
