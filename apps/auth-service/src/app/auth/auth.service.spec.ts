import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import { UserEntity } from '@org/database';
import { AppLoggerService } from '@org/logger';
import { UserRole } from '@org/shared';
import { AuthService } from './auth.service';
import { OtpService } from './otp.service';
import { TokenService } from './token.service';

describe('AuthService', () => {
  const phone = '+919876500002';
  const activeUser = {
    id: 'user-1',
    phone,
    role: UserRole.USER,
    isActive: true,
  } as UserEntity;

  let users: jest.Mocked<
    Pick<
      Repository<UserEntity>,
      'findOne' | 'create' | 'save' | 'findOneOrFail'
    >
  >;
  let otp: jest.Mocked<
    Pick<OtpService, 'requestOtp' | 'assertOtpValid' | 'consumeOtp'>
  >;
  let tokens: jest.Mocked<
    Pick<
      TokenService,
      'issueTokenPair' | 'verifyRefreshToken' | 'revokeSession'
    >
  >;
  let config: { get: jest.Mock };
  let service: AuthService;

  beforeEach(() => {
    users = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((dto) => dto as UserEntity),
      save: jest.fn(async (dto) => ({ ...activeUser, ...dto })),
      findOneOrFail: jest.fn().mockResolvedValue(activeUser),
    } as never;
    otp = {
      requestOtp: jest.fn().mockResolvedValue('123456'),
      assertOtpValid: jest.fn().mockResolvedValue(undefined),
      consumeOtp: jest.fn().mockResolvedValue(undefined),
    };
    tokens = {
      issueTokenPair: jest
        .fn()
        .mockResolvedValue({
          accessToken: 'a',
          refreshToken: 'r',
          expiresIn: 900,
        }),
      verifyRefreshToken: jest
        .fn()
        .mockResolvedValue({ subjectId: activeUser.id }),
      revokeSession: jest.fn().mockResolvedValue(undefined),
    };
    config = { get: jest.fn().mockReturnValue(undefined) };

    service = new AuthService(
      users as unknown as Repository<UserEntity>,
      otp as unknown as OtpService,
      tokens as unknown as TokenService,
      config as unknown as ConfigService,
      {
        setContext: jest.fn(),
        log: jest.fn(),
        warn: jest.fn(),
      } as unknown as AppLoggerService,
    );
  });

  describe('requestOtp', () => {
    it('withholds the code by default so it is only ever delivered out of band', async () => {
      await expect(service.requestOtp(phone)).resolves.toEqual({});
    });

    it('echoes the code only when mock mode is on outside production', async () => {
      config.get.mockImplementation((key: string) =>
        key === 'OTP_MOCK_MODE' ? 'true' : 'development',
      );

      await expect(service.requestOtp(phone)).resolves.toEqual({
        mockOtp: '123456',
      });
    });

    it('withholds the code in production even if mock mode was left enabled', async () => {
      config.get.mockImplementation((key: string) =>
        key === 'OTP_MOCK_MODE' ? 'true' : 'production',
      );

      await expect(service.requestOtp(phone)).resolves.toEqual({});
    });
  });

  describe('verifyOtpAndAuthenticate', () => {
    it('registers an unknown phone and reports it as a new user', async () => {
      const result = await service.verifyOtpAndAuthenticate(
        phone,
        '123456',
        'New User',
      );

      expect(users.save).toHaveBeenCalled();
      expect(result.isNewUser).toBe(true);
    });

    it('authenticates a known phone without creating a second account', async () => {
      users.findOne.mockResolvedValue(activeUser);

      const result = await service.verifyOtpAndAuthenticate(phone, '123456');

      expect(users.save).not.toHaveBeenCalled();
      expect(result).toMatchObject({ userId: activeUser.id, isNewUser: false });
    });

    // Regression: the OTP used to be consumed before the name was validated, so a
    // registration attempt missing a name burned the code and forced a re-request.
    it('leaves the OTP usable when registration is rejected for a missing name', async () => {
      await expect(
        service.verifyOtpAndAuthenticate(phone, '123456'),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(otp.consumeOtp).not.toHaveBeenCalled();
    });

    it('consumes the OTP once authentication succeeds, making it single-use', async () => {
      await service.verifyOtpAndAuthenticate(phone, '123456', 'New User');

      expect(otp.consumeOtp).toHaveBeenCalledWith(phone);
    });

    // The OTP is checked first so an unauthenticated caller cannot use the
    // response to discover which phone numbers have accounts.
    it('validates the OTP before looking the account up', async () => {
      otp.assertOtpValid.mockRejectedValue(
        new BadRequestException('Incorrect OTP.'),
      );

      await expect(
        service.verifyOtpAndAuthenticate(phone, '000000'),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(users.findOne).not.toHaveBeenCalled();
    });

    it('refuses a deactivated account and does not consume the OTP', async () => {
      users.findOne.mockResolvedValue({ ...activeUser, isActive: false });

      await expect(
        service.verifyOtpAndAuthenticate(phone, '123456'),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(otp.consumeOtp).not.toHaveBeenCalled();
      expect(tokens.issueTokenPair).not.toHaveBeenCalled();
    });
  });

  describe('refresh', () => {
    it('issues a new pair for a valid refresh token', async () => {
      await expect(service.refresh('token')).resolves.toMatchObject({
        userId: activeUser.id,
        isNewUser: false,
      });
    });

    it('revokes the session when the account was deactivated since the token was issued', async () => {
      users.findOneOrFail.mockResolvedValue({ ...activeUser, isActive: false });

      await expect(service.refresh('token')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(tokens.revokeSession).toHaveBeenCalledWith(activeUser.id, 'user');
    });
  });
});
