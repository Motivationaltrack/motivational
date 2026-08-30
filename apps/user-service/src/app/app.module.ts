import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DatabaseModule, entities } from '@org/database';
import { RedisModule } from '@org/redis';
import { LoggerModule } from '@org/logger';
import { baseEnvValidationSchema } from '@org/shared';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { UsersModule } from './users/users.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validationSchema: baseEnvValidationSchema,
    }),
    DatabaseModule,
    TypeOrmModule.forFeature(entities),
    RedisModule,
    LoggerModule,
    UsersModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
