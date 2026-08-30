import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { RedisService } from '@org/redis';

export interface HealthReport {
  status: 'ok' | 'degraded';
  service: string;
  database: { connected: boolean };
  redis: { connected: boolean };
}

@Injectable()
export class AppService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly redis: RedisService,
  ) {}

  async getHealth(): Promise<HealthReport> {
    const [databaseConnected, redisConnected] = await Promise.all([
      this.dataSource
        .query('SELECT 1')
        .then(() => true)
        .catch(() => false),
      this.redis.ping(),
    ]);

    return {
      status: databaseConnected && redisConnected ? 'ok' : 'degraded',
      service: process.env.SERVICE_NAME ?? 'notification-service',
      database: { connected: databaseConnected },
      redis: { connected: redisConnected },
    };
  }
}
