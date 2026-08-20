import { Injectable, NestMiddleware } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { correlationIdStore } from './correlation-id.store';

export const REQUEST_ID_HEADER = 'x-request-id';

/** Wire once per app: `app.use(new CorrelationIdMiddleware().use.bind(...))` or via `NestModule.configure`. */
@Injectable()
export class CorrelationIdMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction): void {
    const requestId = (req.headers[REQUEST_ID_HEADER] as string) || randomUUID();
    res.setHeader(REQUEST_ID_HEADER, requestId);
    correlationIdStore.run({ requestId }, () => next());
  }
}
