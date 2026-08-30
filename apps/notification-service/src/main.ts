import { bootstrapService } from '@org/shared';
import { AppModule } from './app/app.module';

bootstrapService(AppModule, {
  serviceName: 'notification-service',
  defaultPort: 3007,
  swaggerDescription:
    'Notification delivery: provider abstraction, templating and per-channel dispatch.',
});
