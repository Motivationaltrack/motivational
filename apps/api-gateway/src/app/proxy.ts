import type { ServerResponse } from 'node:http';
import type { NextFunction, Request, Response } from 'express';
import { Logger } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { createProxyMiddleware, fixRequestBody } from 'http-proxy-middleware';
import { REQUEST_ID_HEADER } from '@org/logger';
import { SERVICE_ROUTES } from './routes';

const logger = new Logger('GatewayProxy');

/**
 * How long an upstream gets to respond before the gateway answers 504 itself.
 *
 * Deliberately shorter than {@link PROXY_ABORT_MS}: http-proxy's own
 * `proxyTimeout` destroys the linked sockets, so when both fired at the same
 * instant its teardown won the race and the client got a bare connection reset.
 * Firing first leaves a clear window to write a real response.
 */
export const UPSTREAM_TIMEOUT_MS = 25_000;

/** Backstop that abandons the upstream socket if it is somehow still open. */
export const PROXY_ABORT_MS = 30_000;

/**
 * Writes the shared error envelope, so a client sees one error format whether
 * the gateway or a service produced the failure.
 */
function sendGatewayError(
  res: ServerResponse,
  status: number,
  code: string,
  message: string,
): void {
  if (res.writableEnded) {
    return;
  }
  if (!res.headersSent) {
    res.writeHead(status, { 'Content-Type': 'application/json' });
  }
  res.end(JSON.stringify({ success: false, error: { code, message } }));
}

/**
 * Mounts one pass-through proxy per routed service.
 *
 * Deliberately transparent: the request reaches the upstream service with its
 * method, path, query, headers and body unchanged, and the upstream's response
 * is streamed straight back. That keeps the gateway thin — it never parses a
 * DTO, never re-envelopes a response, and needs no change when a service adds
 * an endpoint.
 *
 * Authentication is *not* enforced here. Every service validates its own access
 * tokens (verified: an unauthenticated `/users/me` is refused by user-service
 * itself), which is the zero-trust arrangement: a service is safe even if it is
 * ever reachable without passing through the gateway. Enforcing tokens in both
 * places would mean a second JWT code path that can silently drift from the
 * one that actually protects the data.
 */
export function mountServiceProxies(app: NestExpressApplication): void {
  for (const route of SERVICE_ROUTES) {
    // Express strips the mount prefix from `req.url`, so `/api/v1/auth/otp/request`
    // arrives here as `/otp/request`. The upstream serves the *full* path, so the
    // prefix is folded into the target and `prependPath` (on by default) restores it.
    const target = `${route.target}${route.prefix}`;

    // The timeout is enforced here, ahead of the proxy, rather than through
    // http-proxy's own `proxyTimeout`. That option destroys the linked sockets
    // without routing through the `error` handler, so a hung upstream (one that
    // accepts the connection but never answers) gave the client a bare
    // connection reset and logged nothing. Writing to `res` from inside
    // http-proxy's callbacks did not reach the client either — verified against
    // a SIGSTOP-ed service. Owning the timer on the response we control does.
    app.use(route.prefix, (_req: Request, res: Response, next: NextFunction) => {
      const timer = setTimeout(() => {
        logger.error(
          `Upstream ${route.name} (${route.target}) timed out after ${UPSTREAM_TIMEOUT_MS}ms`,
        );
        sendGatewayError(
          res as ServerResponse,
          504,
          'GATEWAY_TIMEOUT',
          `${route.name} did not respond in time`,
        );
      }, UPSTREAM_TIMEOUT_MS);

      // Clear on any terminal outcome, so a normal response never leaves a
      // stray timer holding the event loop open.
      res.on('finish', () => clearTimeout(timer));
      res.on('close', () => clearTimeout(timer));

      next();
    });

    app.use(
      route.prefix,
      createProxyMiddleware({
        target,
        changeOrigin: true,
        proxyTimeout: PROXY_ABORT_MS,
        timeout: PROXY_ABORT_MS,
        on: {
          proxyReq: (proxyReq, req, res) => {
            // Carry the correlation ID across the hop so one request's logs
            // can be followed from the gateway through the service.
            const correlationId = req.headers?.[REQUEST_ID_HEADER];
            if (typeof correlationId === 'string') {
              proxyReq.setHeader(REQUEST_ID_HEADER, correlationId);
            }

            // Nest's body parser has already consumed the stream; without this
            // the upstream would hang waiting for a body that never arrives.
            fixRequestBody(proxyReq, req);
          },
          error: (err, _req, res) => {
            logger.error(
              `Upstream ${route.name} (${route.target}) unreachable: ${err.message}`,
            );
            sendGatewayError(
              res as ServerResponse,
              503,
              'SERVICE_UNAVAILABLE',
              `${route.name} is unavailable`,
            );
          },
        },
      }),
    );

    logger.log(`Routing ${route.prefix}/* -> ${route.name} (${target})`);
  }
}
