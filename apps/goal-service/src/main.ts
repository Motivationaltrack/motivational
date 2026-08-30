import { bootstrapService } from '@org/shared';
import { AppModule } from './app/app.module';

bootstrapService(AppModule, {
  serviceName: 'goal-service',
  defaultPort: 3003,
  swaggerDescription: 'Goals: lifecycle, categories and accountability priority.',
});
