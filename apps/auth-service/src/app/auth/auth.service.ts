import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { UserEntity } from '@org/database';
import { AppLoggerService } from '@org/logger';
import { OtpService } from './otp.service';
import { TokenService } from './token.service';
import { AuthResultDto } from './dto/token-pair.dto';

@Injectable()
export class AuthService {
  constructor(
    @InjectRepository(UserEntity)
    private readonly users: Repository<UserEntity>,
    private readonly otp: OtpService,
    private readonly tokens: TokenService,
    private readonly config: ConfigService,
    private readonly logger: AppLoggerService,
  ) {
    this.logger.setContext(AuthService.name);
  }

  /** Returns the OTP itself only when OTP_MOCK_MODE=true (local dev/e2e) — never in production. */
  async requestOtp(phone: string): Promise<{ mockOtp?: string }> {
    const otp = await this.otp.requestOtp(phone);
    const mockMode =
      this.config.get<string>('OTP_MOCK_MODE') === 'true' &&
      this.config.get('NODE_ENV') !== 'production';
    return mockMode ? { mockOtp: otp } : {};
  }

  async verifyOtpAndAuthenticate(
    phone: string,
    submittedOtp: string,
    name?: string,
  ): Promise<AuthResultDto> {
    // Validated before the user lookup so an unauthenticated caller can't probe
    // which phone numbers are registered; consumed only once every other check
    // below has passed, so a missing name doesn't burn the code.
    await this.otp.assertOtpValid(phone, submittedOtp);

    const existing = await this.users.findOne({ where: { phone } });

    if (existing && !existing.isActive) {
      throw new BadRequestException('This account has been deactivated');
    }
    if (!existing && !name) {
      throw new BadRequestException(
        'name is required to register a new account',
      );
    }

    await this.otp.consumeOtp(phone);

    let user = existing;
    let isNewUser = false;
    if (!user) {
      user = await this.users.save(this.users.create({ phone, name }));
      isNewUser = true;
      this.logger.log('User registered', { userId: user.id });
    }

    const pair = await this.tokens.issueTokenPair(user.id, user.role, 'user');
    this.logger.log('User authenticated', { userId: user.id, isNewUser });

    return { ...pair, userId: user.id, isNewUser };
  }

  async refresh(refreshToken: string): Promise<AuthResultDto> {
    const { subjectId } = await this.tokens.verifyRefreshToken(
      refreshToken,
      'user',
    );
    const user = await this.users.findOneOrFail({ where: { id: subjectId } });

    if (!user.isActive) {
      await this.tokens.revokeSession(user.id, 'user');
      throw new BadRequestException('This account has been deactivated');
    }

    const pair = await this.tokens.issueTokenPair(user.id, user.role, 'user');
    return { ...pair, userId: user.id, isNewUser: false };
  }

  async logout(userId: string): Promise<void> {
    await this.tokens.revokeSession(userId, 'user');
    this.logger.log('User logged out', { userId });
  }
}
