import { bootstrapService } from '@org/shared';
import { AppModule } from './app/app.module';

bootstrapService(AppModule, {
  serviceName: 'auth-service',
  defaultPort: 3001,
  swaggerDescription: 'OTP, JWT, refresh-token rotation, admin login.',
});
