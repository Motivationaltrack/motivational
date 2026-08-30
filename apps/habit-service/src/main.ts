import { bootstrapService } from '@org/shared';
import { AppModule } from './app/app.module';

bootstrapService(AppModule, {
  serviceName: 'habit-service',
  defaultPort: 3004,
  swaggerDescription: 'Habits: scheduling, frequency rules and streak counters.',
});
