import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PassportModule } from '@nestjs/passport';
import { JwtStrategy } from './jwt.strategy';

/**
 * Import in any service that needs to *validate* access tokens (i.e. use
 * `JwtAuthGuard`) — this is every service behind the gateway, not just
 * auth-service. auth-service additionally uses its own `JwtModule.registerAsync`
 * to *issue* tokens; that stays local to auth-service, not here.
 */
@Module({
  imports: [ConfigModule, PassportModule],
  providers: [JwtStrategy],
  exports: [PassportModule],
})
export class JwtVerificationModule {}
