import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  DeviceTokenEntity,
  NotificationLogEntity,
  NotificationPreferenceEntity,
  NotificationTemplateEntity,
  UserEntity,
} from '@org/database';
import { RedisModule } from '@org/redis';
import { RabbitmqModule } from '@org/rabbitmq';
import { ProvidersModule } from '../providers/providers.module';
import { DispatchService } from './dispatch.service';
import { NotificationConsumer } from './notification.consumer';
import { TemplateService } from './template.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      UserEntity,
      DeviceTokenEntity,
      NotificationLogEntity,
      NotificationPreferenceEntity,
      NotificationTemplateEntity,
    ]),
    RedisModule,
    RabbitmqModule,
    ProvidersModule,
  ],
  providers: [DispatchService, TemplateService, NotificationConsumer],
  exports: [DispatchService],
})
export class DispatchModule {}
