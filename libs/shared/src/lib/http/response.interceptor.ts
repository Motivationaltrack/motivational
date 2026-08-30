import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import { getCurrentRequestId } from '@org/logger';
import { ApiSuccessResponse } from '../dto/response.dto';
import { RAW_RESPONSE_KEY } from './raw-response.decorator';

/**
 * Wraps every handler's return value in `ApiSuccessResponse<T>`, unless the
 * handler is marked `@RawResponse()` (health checks, webhooks) or already
 * returns a shaped envelope (e.g. a `PaginatedResponse`, which carries its own
 * `success: true`).
 */
@Injectable()
export class ResponseInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const isRaw = this.reflector.getAllAndOverride<boolean>(RAW_RESPONSE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    return next.handle().pipe(
      map((data) => {
        if (isRaw) {
          return data;
        }
        // An already-shaped envelope (a PaginatedResponse, which carries its own
        // `success` and `meta`) is passed through rather than double-wrapped —
        // but still gets the correlation ID, so every non-raw response is
        // traceable, not just the ones this interceptor builds.
        if (data && typeof data === 'object' && 'success' in data) {
          return { ...data, requestId: getCurrentRequestId() };
        }
        const response: ApiSuccessResponse<unknown> = {
          success: true,
          data,
          requestId: getCurrentRequestId(),
        };
        return response;
      }),
    );
  }
}
