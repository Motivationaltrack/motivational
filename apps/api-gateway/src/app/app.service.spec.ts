import { Test } from '@nestjs/testing';
import { AppService } from './app.service';
import { SERVICE_ROUTES } from './routes';

describe('AppService', () => {
  let service: AppService;
  let fetchMock: jest.SpyInstance;

  beforeEach(async () => {
    const app = await Test.createTestingModule({
      providers: [AppService],
    }).compile();

    service = app.get(AppService);
    fetchMock = jest.spyOn(global, 'fetch');
  });

  afterEach(() => {
    fetchMock.mockRestore();
  });

  it('reports ok when every routed service answers', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200 } as Response);

    const health = await service.getHealth();

    expect(health.status).toBe('ok');
    expect(health.upstreams).toHaveLength(SERVICE_ROUTES.length);
    expect(health.upstreams.every((u) => u.reachable)).toBe(true);
  });

  it('reports degraded, not an error, when an upstream is unreachable', async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: true, status: 200 } as Response)
      .mockRejectedValueOnce(new Error('ECONNREFUSED'));

    const health = await service.getHealth();

    expect(health.status).toBe('degraded');
    expect(health.upstreams[1]).toMatchObject({ reachable: false, status: null });
  });

  it('treats a non-2xx upstream health response as unreachable', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 503 } as Response);

    const health = await service.getHealth();

    expect(health.status).toBe('degraded');
    expect(health.upstreams[0]).toMatchObject({ reachable: false, status: 503 });
  });
});
