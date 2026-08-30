import { bootstrapService } from '@org/shared';
import { AppModule } from './app/app.module';

bootstrapService(AppModule, {
  serviceName: 'scheduler-service',
  defaultPort: 3005,
  swaggerDescription:
    'Deadline evaluation: missed-habit detection and pre-deadline reminders.',
});
