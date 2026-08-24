import * as Joi from 'joi';

/**
 * Base env schema every service validates against on boot (`ConfigModule.forRoot({ validate })`).
 * A service with additional required vars (e.g. call-engine needing Exotel vars)
 * should `.concat()` its own schema onto this one rather than starting over.
 */
export const baseEnvValidationSchema = Joi.object({
  NODE_ENV: Joi.string()
    .valid('development', 'test', 'production')
    .default('development'),
  PORT: Joi.number().port().optional(),
  SERVICE_NAME: Joi.string().optional(),

  POSTGRES_HOST: Joi.string().required(),
  POSTGRES_PORT: Joi.number().port().required(),
  POSTGRES_DB: Joi.string().required(),
  POSTGRES_USER: Joi.string().required(),
  POSTGRES_PASSWORD: Joi.string().required(),

  REDIS_HOST: Joi.string().required(),
  REDIS_PORT: Joi.number().port().required(),

  RABBITMQ_URI: Joi.string().uri().required(),

  JWT_SECRET: Joi.string().min(16).required(),
  JWT_EXPIRES_IN: Joi.string().required(),
  JWT_REFRESH_SECRET: Joi.string().min(16).required(),
  JWT_REFRESH_EXPIRES_IN: Joi.string().required(),
}).unknown(true);
