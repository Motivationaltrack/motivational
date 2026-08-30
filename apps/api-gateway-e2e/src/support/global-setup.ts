import { waitForPortOpen } from '@nx/node/utils';

/* eslint-disable */
var __TEARDOWN_MESSAGE__: string;

/**
 * The auth flow spans three services, so waiting only on the gateway would let
 * the suite start while auth-service or user-service is still booting — the
 * first request would then fail as a 503 from the proxy rather than a real
 * assertion failure.
 */
const REQUIRED_PORTS = [
  { name: 'api-gateway', port: Number(process.env.PORT ?? 3000) },
  { name: 'auth-service', port: Number(process.env.AUTH_SERVICE_PORT ?? 3001) },
  { name: 'user-service', port: Number(process.env.USER_SERVICE_PORT ?? 3002) },
  { name: 'goal-service', port: Number(process.env.GOAL_SERVICE_PORT ?? 3003) },
  { name: 'habit-service', port: Number(process.env.HABIT_SERVICE_PORT ?? 3004) },
  {
    name: 'scheduler-service',
    port: Number(process.env.SCHEDULER_SERVICE_PORT ?? 3005),
  },
];

module.exports = async function () {
  const host = process.env.HOST ?? 'localhost';

  for (const { name, port } of REQUIRED_PORTS) {
    console.log(`\nWaiting for ${name} on ${host}:${port}...`);
    await waitForPortOpen(port, { host });
  }

  globalThis.__TEARDOWN_MESSAGE__ = '\nTearing down...\n';
};
