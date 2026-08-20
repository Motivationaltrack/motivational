import { Test, TestingModule } from '@nestjs/testing';
import { AppController } from './app.controller';
import { AppService, HealthReport } from './app.service';

describe('AppController', () => {
  let app: TestingModule;
  let getHealth: jest.Mock;

  beforeAll(async () => {
    getHealth = jest.fn();
    app = await Test.createTestingModule({
      controllers: [AppController],
      providers: [{ provide: AppService, useValue: { getHealth } }],
    }).compile();
  });

  describe('getHealth', () => {
    it('delegates to AppService.getHealth', async () => {
      const report: HealthReport = {
        status: 'ok',
        service: 'user-service',
        database: { connected: true, tableCounts: {} },
        redis: { connected: true },
      };
      getHealth.mockResolvedValue(report);

      const controller = app.get<AppController>(AppController);
      await expect(controller.getHealth()).resolves.toEqual(report);
    });
  });
});
