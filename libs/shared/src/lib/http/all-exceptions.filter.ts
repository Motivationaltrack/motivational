import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { getCurrentRequestId } from '@org/logger';
import { ApiErrorResponse } from '../dto/response.dto';

const STATUS_CODES: Partial<Record<number, string>> = {
  [HttpStatus.BAD_REQUEST]: 'BAD_REQUEST',
  [HttpStatus.UNAUTHORIZED]: 'UNAUTHORIZED',
  [HttpStatus.FORBIDDEN]: 'FORBIDDEN',
  [HttpStatus.NOT_FOUND]: 'NOT_FOUND',
  [HttpStatus.CONFLICT]: 'CONFLICT',
  [HttpStatus.TOO_MANY_REQUESTS]: 'TOO_MANY_REQUESTS',
  [HttpStatus.UNPROCESSABLE_ENTITY]: 'UNPROCESSABLE_ENTITY',
};

/**
 * Converts every thrown error into `ApiErrorResponse`. Unhandled (non-Http)
 * exceptions are logged with full detail server-side but returned to the
 * client as a generic 500 — never leak internals (stack traces, DB errors,
 * provider payloads) into the response body.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();
    const requestId = getCurrentRequestId();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      const message =
        typeof body === 'string'
          ? body
          : (body as { message?: string | string[] }).message;
      const details =
        typeof body === 'object'
          ? ((body as { error?: unknown }).error ?? body)
          : undefined;

      const errorResponse: ApiErrorResponse = {
        success: false,
        error: {
          code: STATUS_CODES[status] ?? 'ERROR',
          message: Array.isArray(message)
            ? message.join('; ')
            : (message ?? exception.message),
          details: typeof details === 'object' ? details : undefined,
        },
        requestId,
      };

      if (status >= 500) {
        this.logger.error(
          `${request.method} ${request.url} -> ${status}`,
          exception instanceof Error ? exception.stack : undefined,
        );
      }

      response.status(status).json(errorResponse);
      return;
    }

    this.logger.error(
      `Unhandled exception on ${request.method} ${request.url}`,
      exception instanceof Error ? exception.stack : String(exception),
    );

    const errorResponse: ApiErrorResponse = {
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected error occurred.',
      },
      requestId,
    };
    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json(errorResponse);
  }
}
