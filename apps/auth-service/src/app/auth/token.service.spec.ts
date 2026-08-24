import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { AppLoggerService } from '@org/logger';
import { RedisKeys, RedisService } from '@org/redis';
import { UserRole } from '@org/shared';
import { TokenService } from './token.service';

describe('TokenService', () => {
  const env: Record<string, string> = {
    JWT_SECRET: 'access-secret-for-tests',
    JWT_REFRESH_SECRET: 'refresh-secret-for-tests',
    JWT_EXPIRES_IN: '15m',
    JWT_REFRESH_EXPIRES_IN: '30d',
  };
  const userId = 'user-1';

  let jwt: jest.Mocked<Pick<JwtService, 'sign' | 'verify'>>;
  let redis: jest.Mocked<Pick<RedisService, 'get' | 'set' | 'del'>>;
  let service: TokenService;

  beforeEach(() => {
    jwt = {
      sign: jest.fn().mockReturnValue('signed-token'),
      verify: jest.fn(),
    } as never;
    redis = {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue(undefined),
      del: jest.fn().mockResolvedValue(undefined),
    };

    service = new TokenService(
      jwt as unknown as JwtService,
      { getOrThrow: (key: string) => env[key] } as unknown as ConfigService,
      redis as unknown as RedisService,
      {
        setContext: jest.fn(),
        log: jest.fn(),
        warn: jest.fn(),
      } as unknown as AppLoggerService,
    );
  });

  describe('issueTokenPair', () => {
    it('signs the access and refresh tokens with different secrets', async () => {
      await service.issueTokenPair(userId, UserRole.USER, 'user');

      const [[, accessOptions], [, refreshOptions]] = (jwt.sign as jest.Mock)
        .mock.calls;
      expect(accessOptions.secret).toBe(env.JWT_SECRET);
      expect(refreshOptions.secret).toBe(env.JWT_REFRESH_SECRET);
      expect(accessOptions.secret).not.toBe(refreshOptions.secret);
    });

    it('records the refresh token jti as the session, which is what makes rotation detectable', async () => {
      await service.issueTokenPair(userId, UserRole.USER, 'user');

      const [[refreshPayload]] = (jwt.sign as jest.Mock).mock.calls.slice(1);
      expect(redis.set).toHaveBeenCalledWith(
        RedisKeys.session(userId),
        refreshPayload.jti,
        expect.any(Number),
      );
    });

    it('keeps admin sessions under a separate key and a shorter lifetime than user sessions', async () => {
      await service.issueTokenPair(userId, UserRole.ADMIN, 'admin');
      const [, , adminTtl] = redis.set.mock.calls[0];

      redis.set.mockClear();
      await service.issueTokenPair(userId, UserRole.USER, 'user');
      const [userKey, , userTtl] = redis.set.mock.calls[0];

      expect(userKey).toBe(RedisKeys.session(userId));
      expect(adminTtl).toBeLessThan(userTtl as number);
    });

    it('reports the access token lifetime in seconds', async () => {
      const pair = await service.issueTokenPair(userId, UserRole.USER, 'user');

      expect(pair.expiresIn).toBe(15 * 60);
    });
  });

  describe('verifyRefreshToken', () => {
    it('accepts a token whose jti still matches the stored session', async () => {
      jwt.verify.mockReturnValue({
        sub: userId,
        jti: 'jti-1',
        type: 'refresh',
      });
      redis.get.mockResolvedValue('jti-1');

      await expect(
        service.verifyRefreshToken('token', 'user'),
      ).resolves.toEqual({ subjectId: userId });
    });

    it('rejects a token that fails signature or expiry verification', async () => {
      jwt.verify.mockImplementation(() => {
        throw new Error('jwt expired');
      });

      await expect(
        service.verifyRefreshToken('token', 'user'),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('rejects an access token presented as a refresh token', async () => {
      jwt.verify.mockReturnValue({ sub: userId, jti: 'jti-1', type: 'access' });

      await expect(
        service.verifyRefreshToken('token', 'user'),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    // A rotated-out token reappearing means it was captured — the safe response
    // is to revoke the whole session rather than just refuse this one request.
    it('revokes the session when an already-rotated token is replayed', async () => {
      jwt.verify.mockReturnValue({
        sub: userId,
        jti: 'old-jti',
        type: 'refresh',
      });
      redis.get.mockResolvedValue('current-jti');

      await expect(
        service.verifyRefreshToken('token', 'user'),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(redis.del).toHaveBeenCalledWith(RedisKeys.session(userId));
    });

    it('rejects a token whose session has already been logged out', async () => {
      jwt.verify.mockReturnValue({
        sub: userId,
        jti: 'jti-1',
        type: 'refresh',
      });
      redis.get.mockResolvedValue(null);

      await expect(
        service.verifyRefreshToken('token', 'user'),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });
  });

  describe('revokeSession', () => {
    it('clears the admin session key for admin sessions', async () => {
      await service.revokeSession(userId, 'admin');

      expect(redis.del).toHaveBeenCalledWith(RedisKeys.adminSession(userId));
    });
  });
});
