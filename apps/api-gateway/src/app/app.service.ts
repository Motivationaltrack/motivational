import { Injectable } from '@nestjs/common';
import { SERVICE_ROUTES } from './routes';

export interface UpstreamHealth {
  name: string;
  prefix: string;
  reachable: boolean;
  status: number | null;
}

export interface GatewayHealth {
  status: 'ok' | 'degraded';
  service: string;
  upstreams: UpstreamHealth[];
}

@Injectable()
export class AppService {
  /**
   * Fans out to each routed service's own health endpoint.
   *
   * The gateway holds no database or queue connection of its own, so "is the
   * gateway healthy" is only a useful question in terms of what it can reach —
   * this is what a load balancer or uptime check should read.
   */
  async getHealth(): Promise<GatewayHealth> {
    const upstreams = await Promise.all(
      SERVICE_ROUTES.map(async (route): Promise<UpstreamHealth> => {
        try {
          const response = await fetch(`${route.target}/api/v1/health`, {
            signal: AbortSignal.timeout(3000),
          });
          return {
            name: route.name,
            prefix: route.prefix,
            reachable: response.ok,
            status: response.status,
          };
        } catch {
          // An unreachable upstream is a reportable state, not a gateway error.
          return {
            name: route.name,
            prefix: route.prefix,
            reachable: false,
            status: null,
          };
        }
      }),
    );

    return {
      status: upstreams.every((u) => u.reachable) ? 'ok' : 'degraded',
      service: process.env.SERVICE_NAME ?? 'api-gateway',
      upstreams,
    };
  }
}
