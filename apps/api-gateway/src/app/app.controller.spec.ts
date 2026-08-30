import { Test, TestingModule } from '@nestjs/testing';
import { AppController } from './app.controller';
import { AppService } from './app.service';

describe('AppController', () => {
  let app: TestingModule;
  const getHealth = jest.fn();

  beforeAll(async () => {
    app = await Test.createTestingModule({
      controllers: [AppController],
      providers: [{ provide: AppService, useValue: { getHealth } }],
    }).compile();
  });

  it('exposes the aggregated health report', async () => {
    const report = {
      status: 'ok',
      service: 'api-gateway',
      upstreams: [],
    };
    getHealth.mockResolvedValue(report);

    await expect(app.get(AppController).getHealth()).resolves.toBe(report);
  });
});
