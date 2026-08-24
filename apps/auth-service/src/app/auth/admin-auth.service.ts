import { Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcrypt';
import { Repository } from 'typeorm';
import { AdminUserEntity } from '@org/database';
import { AppLoggerService } from '@org/logger';
import { TokenService } from './token.service';
import { AuthResultDto } from './dto/token-pair.dto';

@Injectable()
export class AdminAuthService {
  constructor(
    @InjectRepository(AdminUserEntity)
    private readonly adminUsers: Repository<AdminUserEntity>,
    private readonly tokens: TokenService,
    private readonly logger: AppLoggerService,
  ) {
    this.logger.setContext(AdminAuthService.name);
  }

  async login(email: string, password: string): Promise<AuthResultDto> {
    const admin = await this.adminUsers.findOne({ where: { email } });

    // Compare against a dummy hash when the account doesn't exist, so the
    // response time doesn't reveal whether the email is registered.
    const passwordHash =
      admin?.passwordHash ??
      '$2b$12$invalidsaltinvalidsaltinvalidsaltinvalidsaltuu';
    const passwordMatches = await bcrypt.compare(password, passwordHash);

    if (!admin || !passwordMatches || !admin.isActive) {
      this.logger.warn('Admin login failed', { email });
      throw new UnauthorizedException('Invalid credentials');
    }

    admin.lastLoginAt = new Date();
    await this.adminUsers.save(admin);

    const pair = await this.tokens.issueTokenPair(
      admin.id,
      admin.role,
      'admin',
    );
    this.logger.log('Admin logged in', { adminId: admin.id });

    return { ...pair, userId: admin.id, isNewUser: false };
  }

  async logout(adminId: string): Promise<void> {
    await this.tokens.revokeSession(adminId, 'admin');
    this.logger.log('Admin logged out', { adminId });
  }
}
