import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CallLogEntity, HabitEntity, UserEntity } from '@org/database';
import { AppLoggerService, LoggerModule } from '@org/logger';
import { RedisModule } from '@org/redis';
import { RabbitmqModule } from '@org/rabbitmq';
import type { CallProvider } from '@org/shared';
import { CALL_PROVIDER, JwtVerificationModule } from '@org/shared';
import { CallsController } from './calls.controller';
import { CallsService } from './calls.service';
import { CallTriggerConsumer } from './call-trigger.consumer';
import { ExotelCallProvider } from './providers/exotel-call.provider';
import { MockCallProvider } from './providers/mock-call.provider';

@Module({
  imports: [
    ConfigModule,
    LoggerModule,
    TypeOrmModule.forFeature([CallLogEntity, UserEntity, HabitEntity]),
    RedisModule,
    RabbitmqModule,
    JwtVerificationModule,
  ],
  controllers: [CallsController],
  providers: [
    CallsService,
    CallTriggerConsumer,
    ExotelCallProvider,
    MockCallProvider,
    {
      // The only place a concrete call vendor is named. Which one is live is
      // decided from the credentials present, and stated loudly at startup —
      // "are these calls real?" must be answerable from the logs.
      provide: CALL_PROVIDER,
      inject: [ConfigService, AppLoggerService, ExotelCallProvider, MockCallProvider],
      useFactory: (
        config: ConfigService,
        logger: AppLoggerService,
        exotel: ExotelCallProvider,
        mock: MockCallProvider,
      ): CallProvider => {
        logger.setContext('CallProvider');

        if (ExotelCallProvider.isConfigured(config)) {
          logger.log('Call provider: ExotelCallProvider (real calls will be placed)');
          return exotel;
        }

        logger.warn(
          'Call provider is MOCKED — no calls are placed. Set EXOTEL_SID, ' +
            'EXOTEL_API_KEY, EXOTEL_API_TOKEN, EXOTEL_CALLER_ID and EXOTEL_FLOW_URL to enable real calls.',
        );
        return mock;
      },
    },
  ],
  exports: [CallsService],
})
export class CallsModule {}
