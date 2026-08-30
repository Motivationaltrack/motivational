import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { LoggerModule } from '@org/logger';
import { AppController } from './app.controller';
import { AppService } from './app.service';

/**
 * Intentionally thin: no database, Redis or queue connection. The gateway
 * forwards requests (see `proxy.ts`) and reports upstream reachability — every
 * other concern belongs to the service that owns the domain.
 */
@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true }), LoggerModule],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
