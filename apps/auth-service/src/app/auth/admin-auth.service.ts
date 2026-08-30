import {
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcrypt';
import { Repository } from 'typeorm';
import { AdminUserEntity, AuditAction, AuditService } from '@org/database';
import { AppLoggerService } from '@org/logger';
import { RedisKeys, RedisService, RedisTtlSeconds } from '@org/redis';
import { AuditActorType, MAX_ADMIN_LOGIN_ATTEMPTS } from '@org/shared';
import { TokenService } from './token.service';
import { AuthResultDto } from './dto/token-pair.dto';

@Injectable()
export class AdminAuthService {
  constructor(
    @InjectRepository(AdminUserEntity)
    private readonly adminUsers: Repository<AdminUserEntity>,
    private readonly tokens: TokenService,
    private readonly redis: RedisService,
    private readonly audit: AuditService,
    private readonly logger: AppLoggerService,
  ) {
    this.logger.setContext(AdminAuthService.name);
  }

  async login(email: string, password: string): Promise<AuthResultDto> {
    const throttleKey = RedisKeys.rateLimitAdminLogin(email);

    // Checked before the password comparison, so a locked-out account cannot be
    // probed further — and cheaply, since bcrypt is the expensive part.
    const priorFailures = Number((await this.redis.get(throttleKey)) ?? 0);
    if (priorFailures >= MAX_ADMIN_LOGIN_ATTEMPTS) {
      this.logger.warn('Admin login blocked by rate limit', { email });
      throw new HttpException(
        'Too many failed login attempts. Try again later.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const admin = await this.adminUsers.findOne({ where: { email } });

    // Compare against a dummy hash when the account doesn't exist, so the
    // response time doesn't reveal whether the email is registered.
    const passwordHash =
      admin?.passwordHash ??
      '$2b$12$invalidsaltinvalidsaltinvalidsaltinvalidsaltuu';
    const passwordMatches = await bcrypt.compare(password, passwordHash);

    if (!admin || !passwordMatches || !admin.isActive) {
      await this.redis.incr(throttleKey, RedisTtlSeconds.RATE_LIMIT_ADMIN_LOGIN);
      this.logger.warn('Admin login failed', { email });
      await this.audit.record({
        actorType: AuditActorType.ADMIN,
        actorId: admin?.id ?? null,
        action: AuditAction.ADMIN_LOGIN_FAILED,
        entityType: 'admin_user',
        entityId: admin?.id,
        // The submitted password is never recorded, in any form.
        metadata: { email },
      });
      throw new UnauthorizedException('Invalid credentials');
    }

    // Only a success clears the counter, so an attacker cannot reset another
    // account's lockout by interleaving their own valid logins.
    await this.redis.del(throttleKey);

    admin.lastLoginAt = new Date();
    await this.adminUsers.save(admin);

    const pair = await this.tokens.issueTokenPair(admin.id, admin.role, 'admin');
    this.logger.log('Admin logged in', { adminId: admin.id });

    await this.audit.record({
      actorType: AuditActorType.ADMIN,
      actorId: admin.id,
      action: AuditAction.ADMIN_LOGGED_IN,
      entityType: 'admin_user',
      entityId: admin.id,
    });

    return { ...pair, userId: admin.id, isNewUser: false };
  }

  async logout(adminId: string): Promise<void> {
    await this.tokens.revokeSession(adminId, 'admin');
    this.logger.log('Admin logged out', { adminId });

    await this.audit.record({
      actorType: AuditActorType.ADMIN,
      actorId: adminId,
      action: AuditAction.ADMIN_LOGGED_OUT,
      entityType: 'admin_user',
      entityId: adminId,
    });
  }
}
