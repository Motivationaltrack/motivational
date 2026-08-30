import { bootstrapService } from '@org/shared';
import { AppModule } from './app/app.module';

bootstrapService(AppModule, {
  serviceName: 'call-engine',
  defaultPort: 3006,
  swaggerDescription:
    'Accountability engine: decides and dispatches the intervention for a missed habit.',
});
