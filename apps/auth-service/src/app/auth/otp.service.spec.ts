import { HttpException, HttpStatus } from '@nestjs/common';
import { AppLoggerService } from '@org/logger';
import { RedisKeys, RedisService } from '@org/redis';
import {
  MAX_OTP_REQUESTS_PER_WINDOW,
  MAX_OTP_VERIFY_ATTEMPTS,
  OTP_LENGTH,
} from '@org/shared';
import { OtpService } from './otp.service';

describe('OtpService', () => {
  const phone = '+919876500001';
  let redis: jest.Mocked<Pick<RedisService, 'get' | 'set' | 'del' | 'incr'>>;
  let logger: Pick<AppLoggerService, 'setContext' | 'log' | 'warn'>;
  let service: OtpService;

  beforeEach(() => {
    redis = {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue(undefined),
      del: jest.fn().mockResolvedValue(undefined),
      incr: jest.fn().mockResolvedValue(1),
    };
    logger = { setContext: jest.fn(), log: jest.fn(), warn: jest.fn() };
    service = new OtpService(
      redis as unknown as RedisService,
      logger as AppLoggerService,
    );
  });

  describe('requestOtp', () => {
    it('stores a zero-padded OTP of the configured length under the phone key', async () => {
      const otp = await service.requestOtp(phone);

      expect(otp).toMatch(new RegExp(`^\\d{${OTP_LENGTH}}$`));
      expect(redis.set).toHaveBeenCalledWith(
        RedisKeys.otp(phone),
        otp,
        expect.any(Number),
      );
    });

    it('clears any prior attempt counter so a fresh code gets a full attempt budget', async () => {
      await service.requestOtp(phone);

      expect(redis.del).toHaveBeenCalledWith(RedisKeys.otpAttempts(phone));
    });

    it('rejects once the per-window request cap is exceeded, without issuing a code', async () => {
      redis.incr.mockResolvedValue(MAX_OTP_REQUESTS_PER_WINDOW + 1);

      await expect(service.requestOtp(phone)).rejects.toMatchObject({
        status: HttpStatus.TOO_MANY_REQUESTS,
      });
      expect(redis.set).not.toHaveBeenCalled();
    });

    it('allows the request that lands exactly on the cap', async () => {
      redis.incr.mockResolvedValue(MAX_OTP_REQUESTS_PER_WINDOW);

      await expect(service.requestOtp(phone)).resolves.toMatch(/^\d+$/);
    });

    it('never writes the OTP value into the logs', async () => {
      const otp = await service.requestOtp(phone);

      const logged = JSON.stringify([
        (logger.log as jest.Mock).mock.calls,
        (logger.warn as jest.Mock).mock.calls,
      ]);
      expect(logged).not.toContain(otp);
    });
  });

  describe('assertOtpValid', () => {
    it('accepts a matching code but leaves it in Redis for the caller to consume', async () => {
      redis.get.mockResolvedValue('123456');

      await expect(
        service.assertOtpValid(phone, '123456'),
      ).resolves.toBeUndefined();
      expect(redis.del).not.toHaveBeenCalledWith(RedisKeys.otp(phone));
    });

    it('rejects when no code is stored (expired or never requested)', async () => {
      redis.get.mockResolvedValue(null);

      await expect(
        service.assertOtpValid(phone, '123456'),
      ).rejects.toBeInstanceOf(HttpException);
    });

    it('rejects a mismatched code', async () => {
      redis.get.mockResolvedValue('123456');

      await expect(
        service.assertOtpValid(phone, '000000'),
      ).rejects.toMatchObject({
        status: HttpStatus.BAD_REQUEST,
      });
    });

    it('invalidates the code once the attempt cap is exceeded, so it cannot be brute-forced', async () => {
      redis.get.mockResolvedValue('123456');
      redis.incr.mockResolvedValue(MAX_OTP_VERIFY_ATTEMPTS + 1);

      await expect(
        service.assertOtpValid(phone, '123456'),
      ).rejects.toMatchObject({
        status: HttpStatus.TOO_MANY_REQUESTS,
      });
      expect(redis.del).toHaveBeenCalledWith(RedisKeys.otp(phone));
    });
  });

  describe('consumeOtp', () => {
    it('clears both the code and its attempt counter', async () => {
      await service.consumeOtp(phone);

      expect(redis.del).toHaveBeenCalledWith(RedisKeys.otp(phone));
      expect(redis.del).toHaveBeenCalledWith(RedisKeys.otpAttempts(phone));
    });
  });
});
