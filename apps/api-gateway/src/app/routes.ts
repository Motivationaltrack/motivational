/**
 * The gateway's entire routing table.
 *
 * The gateway owns no business logic — it maps a public path prefix onto the
 * service that implements it and forwards the request untouched. Adding a
 * domain to the public API means adding a line here, not a controller.
 */
export interface ServiceRoute {
  /** Public path prefix, below the `/api/v1` global prefix. */
  prefix: string;
  /** Upstream base URL, overridable per environment. */
  target: string;
  /** Service name, used in logs and the gateway's own health report. */
  name: string;
}

function upstream(envVar: string, defaultPort: number): string {
  return process.env[envVar] ?? `http://localhost:${defaultPort}`;
}

/**
 * Ports match each service's `defaultPort` in its `main.ts`. In a container
 * deployment these become service DNS names via the `*_SERVICE_URL` vars.
 */
export const SERVICE_ROUTES: ServiceRoute[] = [
  {
    prefix: '/api/v1/auth',
    name: 'auth-service',
    target: upstream('AUTH_SERVICE_URL', 3001),
  },
  {
    prefix: '/api/v1/users',
    name: 'user-service',
    target: upstream('USER_SERVICE_URL', 3002),
  },
  {
    prefix: '/api/v1/goals',
    name: 'goal-service',
    target: upstream('GOAL_SERVICE_URL', 3003),
  },
  {
    prefix: '/api/v1/habits',
    name: 'habit-service',
    target: upstream('HABIT_SERVICE_URL', 3004),
  },
  {
    prefix: '/api/v1/scheduler',
    name: 'scheduler-service',
    target: upstream('SCHEDULER_SERVICE_URL', 3005),
  },
];
