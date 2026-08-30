import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  AuditModule,
  DeviceTokenEntity,
  NotificationPreferenceEntity,
  UserEntity,
} from '@org/database';
import { RedisModule } from '@org/redis';
import { JwtVerificationModule } from '@org/shared';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      UserEntity,
      DeviceTokenEntity,
      NotificationPreferenceEntity,
    ]),
    // Not @Global() — the service revokes sessions on account deletion.
    RedisModule,
    AuditModule,
    // Supplies the JwtStrategy that JwtAuthGuard resolves.
    JwtVerificationModule,
  ],
  controllers: [UsersController],
  providers: [UsersService],
})
export class UsersModule {}
