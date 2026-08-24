import { bootstrapService } from '@org/shared';
import { AppModule } from './app/app.module';

bootstrapService(AppModule, {
  serviceName: 'user-service',
  defaultPort: 3002,
  swaggerDescription: 'Profiles, preferences, device tokens, subscriptions.',
});
