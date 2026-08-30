import { HttpException, UnauthorizedException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import * as bcrypt from 'bcrypt';
import { AdminUserEntity, AuditAction, AuditService } from '@org/database';
import { AppLoggerService } from '@org/logger';
import { RedisService } from '@org/redis';
import { MAX_ADMIN_LOGIN_ATTEMPTS, UserRole } from '@org/shared';
import { AdminAuthService } from './admin-auth.service';
import { TokenService } from './token.service';

const EMAIL = 'admin@motivation.com';
const PASSWORD = 'correct-horse-battery-staple';
const THROTTLE_KEY = `rate_limit:admin_login:${EMAIL}`;

describe('AdminAuthService', () => {
  let service: AdminAuthService;
  let admins: { findOne: jest.Mock; save: jest.Mock };
  let redisGet: jest.Mock;
  let redisIncr: jest.Mock;
  let redisDel: jest.Mock;
  let auditRecord: jest.Mock;
  let passwordHash: string;

  beforeAll(async () => {
    passwordHash = await bcrypt.hash(PASSWORD, 4);
  });

  beforeEach(async () => {
    admins = {
      findOne: jest.fn().mockResolvedValue({
        id: 'admin-1',
        email: EMAIL,
        passwordHash,
        role: UserRole.ADMIN,
        isActive: true,
        lastLoginAt: null,
      }),
      save: jest.fn().mockImplementation(async (a) => a),
    };
    redisGet = jest.fn().mockResolvedValue(null);
    redisIncr = jest.fn().mockResolvedValue(1);
    redisDel = jest.fn().mockResolvedValue(undefined);
    auditRecord = jest.fn().mockResolvedValue(undefined);

    const moduleRef = await Test.createTestingModule({
      providers: [
        AdminAuthService,
        { provide: getRepositoryToken(AdminUserEntity), useValue: admins },
        {
          provide: TokenService,
          useValue: {
            issueTokenPair: jest.fn().mockResolvedValue({
              accessToken: 'access',
              refreshToken: 'refresh',
              expiresIn: 900,
            }),
            revokeSession: jest.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: RedisService,
          useValue: { get: redisGet, incr: redisIncr, del: redisDel },
        },
        { provide: AuditService, useValue: { record: auditRecord } },
        {
          provide: AppLoggerService,
          useValue: {
            setContext: jest.fn(),
            log: jest.fn(),
            warn: jest.fn(),
            error: jest.fn(),
          },
        },
      ],
    }).compile();

    service = moduleRef.get(AdminAuthService);
  });

  it('issues a token pair for valid credentials', async () => {
    const result = await service.login(EMAIL, PASSWORD);

    expect(result.userId).toBe('admin-1');
    expect(auditRecord).toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.ADMIN_LOGGED_IN }),
    );
  });

  it('counts a failed attempt and audits it', async () => {
    await expect(service.login(EMAIL, 'wrong-password')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );

    expect(redisIncr).toHaveBeenCalledWith(THROTTLE_KEY, expect.any(Number));
    expect(auditRecord).toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.ADMIN_LOGIN_FAILED }),
    );
  });

  it('never records the submitted password in the audit trail', async () => {
    await expect(
      service.login(EMAIL, 'my-secret-guess'),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(JSON.stringify(auditRecord.mock.calls[0][0])).not.toContain(
      'my-secret-guess',
    );
  });

  it('locks the account out once the attempt ceiling is reached', async () => {
    redisGet.mockResolvedValue(String(MAX_ADMIN_LOGIN_ATTEMPTS));

    await expect(service.login(EMAIL, PASSWORD)).rejects.toBeInstanceOf(
      HttpException,
    );
  });

  it('does not touch the database while locked out', async () => {
    redisGet.mockResolvedValue(String(MAX_ADMIN_LOGIN_ATTEMPTS));

    await expect(service.login(EMAIL, PASSWORD)).rejects.toBeInstanceOf(
      HttpException,
    );

    // The lockout short-circuits ahead of the lookup and the bcrypt compare,
    // so a locked account cannot be used to burn CPU either.
    expect(admins.findOne).not.toHaveBeenCalled();
  });

  it('clears the counter only on a successful login', async () => {
    await service.login(EMAIL, PASSWORD);
    expect(redisDel).toHaveBeenCalledWith(THROTTLE_KEY);

    redisDel.mockClear();
    await expect(service.login(EMAIL, 'wrong')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(redisDel).not.toHaveBeenCalled();
  });

  it('rejects an inactive admin and counts it as a failure', async () => {
    admins.findOne.mockResolvedValue({
      id: 'admin-1',
      email: EMAIL,
      passwordHash,
      role: UserRole.ADMIN,
      isActive: false,
      lastLoginAt: null,
    });

    await expect(service.login(EMAIL, PASSWORD)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(redisIncr).toHaveBeenCalled();
  });

  it('gives the same error whether or not the email exists', async () => {
    const knownEmailError = await service
      .login(EMAIL, 'wrong')
      .catch((e: Error) => e.message);

    admins.findOne.mockResolvedValue(null);
    const unknownEmailError = await service
      .login('nobody@example.com', 'wrong')
      .catch((e: Error) => e.message);

    expect(unknownEmailError).toBe(knownEmailError);
  });
});
