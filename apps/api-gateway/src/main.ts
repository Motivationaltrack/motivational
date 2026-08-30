import { bootstrapService } from '@org/shared';
import { AppModule } from './app/app.module';
import { mountServiceProxies } from './app/proxy';

bootstrapService(AppModule, {
  serviceName: 'api-gateway',
  defaultPort: 3000,
  swaggerDescription:
    'Single public entry point. Proxies each domain to its owning service; holds no business logic.',
  // Mounted ahead of the global validation pipe and response interceptor — a
  // proxied response is already enveloped by the service that produced it.
  configure: mountServiceProxies,
});
