import { INestApplication, Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory, Reflector } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { CorrelationIdMiddleware } from '@org/logger';
import { AllExceptionsFilter } from '../http/all-exceptions.filter';
import { ResponseInterceptor } from '../http/response.interceptor';

export interface BootstrapOptions {
  /** e.g. 'auth-service' — also sets process.env.SERVICE_NAME for the structured logger. */
  serviceName: string;
  /** Falls back to process.env.PORT, then this default. */
  defaultPort: number;
  swaggerDescription?: string;
  /**
   * Runs after the shared middleware is installed but before `listen`. The
   * gateway uses it to mount proxy middleware, which has to sit ahead of the
   * global validation pipe and response interceptor — a proxied response is
   * already enveloped by the service that produced it and must not be wrapped
   * a second time.
   */
  configure?: (app: NestExpressApplication) => void | Promise<void>;
}

/**
 * Common bootstrap for every NestJS service: correlation IDs, global
 * validation, the shared error/response envelope, Swagger, CORS, and
 * graceful shutdown. Centralized so these aren't reimplemented (and drift)
 * per service — see docs/ARCHITECTURE_AUDIT.md Phase 1.
 */
export async function bootstrapService(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  AppModule: any,
  options: BootstrapOptions,
): Promise<INestApplication> {
  process.env.SERVICE_NAME = process.env.SERVICE_NAME ?? options.serviceName;

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
  });

  const correlationMiddleware = new CorrelationIdMiddleware();
  app.use((req: unknown, res: unknown, next: () => void) =>
    correlationMiddleware.use(req as never, res as never, next),
  );

  app.enableCors();

  // Before the global prefix and the pipes/interceptors below: middleware
  // mounted here terminates the response itself, so Nest's router never sees
  // the proxied request.
  await options.configure?.(app);

  app.setGlobalPrefix('api/v1');

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalInterceptors(new ResponseInterceptor(app.get(Reflector)));

  const swaggerConfig = new DocumentBuilder()
    .setTitle(options.serviceName)
    .setDescription(options.swaggerDescription ?? `${options.serviceName} API`)
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  const swaggerDocument = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, swaggerDocument);

  app.enableShutdownHooks();

  const port = Number(process.env.PORT) || options.defaultPort;
  await app.listen(port);
  Logger.log(
    `${options.serviceName} running on http://localhost:${port}/api/v1 (docs: /api/docs)`,
  );

  return app;
}
