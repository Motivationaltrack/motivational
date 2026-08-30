import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { DatabaseModule } from '@org/database';
import { RedisModule } from '@org/redis';
import { LoggerModule } from '@org/logger';
import { baseEnvValidationSchema } from '@org/shared';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { DispatchModule } from './dispatch/dispatch.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validationSchema: baseEnvValidationSchema,
    }),
    DatabaseModule,
    RedisModule,
    LoggerModule,
    DispatchModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
