import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AdminUserEntity, AuditModule, UserEntity } from '@org/database';
import { RedisModule } from '@org/redis';
import { JwtVerificationModule } from '@org/shared';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AdminAuthService } from './admin-auth.service';
import { OtpService } from './otp.service';
import { TokenService } from './token.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([UserEntity, AdminUserEntity]),
    RedisModule,
    AuditModule,
    JwtVerificationModule,
    // Secret/expiry are passed per-sign by TokenService (access and refresh
    // tokens use different secrets), so no signOptions default is set here.
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.getOrThrow<string>('JWT_SECRET'),
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, AdminAuthService, OtpService, TokenService],
})
export class AuthModule {}
