import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import { RedisService } from '@org/redis';
import { AppService } from './app.service';

describe('AppService', () => {
  let service: AppService;
  let dataSourceQuery: jest.Mock;
  let redisPing: jest.Mock;

  beforeEach(async () => {
    dataSourceQuery = jest.fn().mockResolvedValue([{ '?column?': 1 }]);
    redisPing = jest.fn().mockResolvedValue(true);

    const moduleRef = await Test.createTestingModule({
      providers: [
        AppService,
        { provide: getDataSourceToken(), useValue: { query: dataSourceQuery } },
        { provide: RedisService, useValue: { ping: redisPing } },
      ],
    }).compile();

    service = moduleRef.get(AppService);
  });

  it('reports "ok" when Postgres and Redis both respond', async () => {
    const report = await service.getHealth();
    expect(report.status).toBe('ok');
    expect(report.database.connected).toBe(true);
    expect(report.redis.connected).toBe(true);
  });

  it('reports "degraded" when Postgres query fails', async () => {
    dataSourceQuery.mockRejectedValueOnce(new Error('connection refused'));
    const report = await service.getHealth();
    expect(report.status).toBe('degraded');
    expect(report.database.connected).toBe(false);
  });
});
