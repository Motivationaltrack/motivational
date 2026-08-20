import { Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

/**
 * Requires a `'jwt'` Passport strategy to be registered by the consuming app
 * (auth-service defines it in Phase 2; other services validate the same JWT via
 * their own `PassportModule` registration using the shared `JWT_SECRET`).
 */
@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {}
