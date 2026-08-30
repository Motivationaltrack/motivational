import axios, { AxiosResponse } from 'axios';

/**
 * Phase 5 (the brief's E2E steps 7-8: miss a habit, verify the missed event),
 * driven through the gateway against live Postgres, Redis and RabbitMQ.
 *
 * The sweep is triggered explicitly rather than waiting on the cron — the cron
 * ticks once a minute, and correctness does not depend on the interval.
 */

const raw = { validateStatus: () => true };

interface Envelope<T> {
  success: boolean;
  data: T;
  error?: { code: string; message: string };
}

interface SweepResult {
  examined: number;
  missed: number;
  reminded: number;
  republished: number;
  skippedAlreadyHandled: number;
}

interface Activity {
  status: string;
  scheduledDate: string;
}

function uniquePhone(): string {
  const suffix = String(Math.floor(Math.random() * 9_000_000) + 1_000_000);
  return `+9191${suffix}00`.slice(0, 14);
}

function auth(token: string) {
  return { headers: { Authorization: `Bearer ${token}` } };
}

async function registerUser(): Promise<string> {
  const phone = uniquePhone();
  const otpRes = await axios.post<Envelope<{ mockOtp?: string }>>(
    '/api/v1/auth/otp/request',
    { phone },
  );
  const res = await axios.post<Envelope<{ accessToken: string }>>(
    '/api/v1/auth/otp/verify',
    { phone, otp: otpRes.data.data.mockOtp, name: 'Phase5 Tester' },
  );
  return res.data.data.accessToken;
}

async function adminToken(): Promise<string> {
  const res = await axios.post<Envelope<{ accessToken: string }>>(
    '/api/v1/auth/admin/login',
    {
      email: 'admin@motivation.local',
      password: process.env.SEED_ADMIN_PASSWORD ?? 'dev-admin-password',
    },
  );
  return res.data.data.accessToken;
}

/**
 * A habit due at 00:01 — already past for any timezone's current day, so a
 * sweep must judge it missed.
 */
async function createOverdueHabit(token: string): Promise<string> {
  const goal = await axios.post<Envelope<{ id: string }>>(
    '/api/v1/goals',
    { title: 'Scheduler goal', category: 'exam' },
    auth(token),
  );

  const habit = await axios.post<Envelope<{ id: string }>>(
    '/api/v1/habits',
    {
      goalId: goal.data.data.id,
      title: 'Early study',
      frequency: 'daily',
      scheduledTime: '00:01',
    },
    auth(token),
  );

  return habit.data.data.id;
}

async function sweep(admin: string): Promise<SweepResult> {
  const res = await axios.post<Envelope<SweepResult>>(
    '/api/v1/scheduler/sweep',
    {},
    auth(admin),
  );
  return res.data.data;
}

async function activityFor(token: string, habitId: string): Promise<Activity[]> {
  const res = await axios.get<Envelope<Activity[]>>(
    `/api/v1/habits/${habitId}/activity`,
    auth(token),
  );
  return res.data.data;
}

describe('missed-habit detection through the gateway', () => {
  let admin: string;
  let token: string;

  beforeAll(async () => {
    admin = await adminToken();
    token = await registerUser();
  });

  describe('authorization', () => {
    it('refuses an unauthenticated sweep', async () => {
      const res = await axios.post('/api/v1/scheduler/sweep', {}, raw);

      expect(res.status).toBe(401);
    });

    it('refuses an end-user sweep', async () => {
      const res = await axios.post(
        '/api/v1/scheduler/sweep',
        {},
        { ...auth(token), ...raw },
      );

      expect(res.status).toBe(403);
    });
  });

  describe('detection', () => {
    let habitId: string;

    beforeAll(async () => {
      habitId = await createOverdueHabit(token);
    });

    it('marks an overdue habit missed', async () => {
      const result = await sweep(admin);

      expect(result.missed).toBeGreaterThanOrEqual(1);

      const activity = await activityFor(token, habitId);
      expect(activity.some((a) => a.status === 'missed')).toBe(true);
    });

    it('does not re-mark it on a second sweep', async () => {
      const before = await activityFor(token, habitId);
      const result = await sweep(admin);
      const after = await activityFor(token, habitId);

      expect(after.length).toBe(before.length);
      expect(result.skippedAlreadyHandled).toBeGreaterThanOrEqual(1);
    });

    it('stays stable across repeated sweeps', async () => {
      const before = await activityFor(token, habitId);

      await sweep(admin);
      await sweep(admin);
      await sweep(admin);

      const after = await activityFor(token, habitId);
      expect(after.length).toBe(before.length);
    });
  });

  describe('a completed habit is never marked missed', () => {
    it('leaves a completion untouched', async () => {
      const otherToken = await registerUser();
      const habitId = await createOverdueHabit(otherToken);

      await axios.post(
        `/api/v1/habits/${habitId}/complete`,
        {},
        auth(otherToken),
      );
      await sweep(admin);

      const activity = await activityFor(otherToken, habitId);
      const today = activity.find(
        (a) => a.scheduledDate === new Date().toISOString().slice(0, 10),
      );

      // The user settled the day themselves; the sweep must not overwrite it.
      expect(today?.status).toBe('done');
    });
  });

  describe('habits that should never be swept', () => {
    it('ignores a habit whose goal is paused', async () => {
      const otherToken = await registerUser();
      const goal = await axios.post<Envelope<{ id: string }>>(
        '/api/v1/goals',
        { title: 'Paused goal', category: 'habit' },
        auth(otherToken),
      );
      await axios.post(
        `/api/v1/goals/${goal.data.data.id}/pause`,
        {},
        auth(otherToken),
      );

      const habit = await axios.post<Envelope<{ id: string }>>(
        '/api/v1/habits',
        {
          goalId: goal.data.data.id,
          title: 'Under a paused goal',
          frequency: 'daily',
          scheduledTime: '00:01',
        },
        auth(otherToken),
      );

      await sweep(admin);

      const activity = await activityFor(otherToken, habit.data.data.id);
      expect(activity).toHaveLength(0);
    });

    it('ignores a paused habit', async () => {
      const otherToken = await registerUser();
      const habitId = await createOverdueHabit(otherToken);
      await axios.patch(
        `/api/v1/habits/${habitId}`,
        { isActive: false },
        auth(otherToken),
      );

      await sweep(admin);

      const activity = await activityFor(otherToken, habitId);
      expect(activity).toHaveLength(0);
    });
  });

  describe('missed activity affects the streak', () => {
    it('reports a broken streak once the habit is missed', async () => {
      const otherToken = await registerUser();
      const habitId = await createOverdueHabit(otherToken);

      await sweep(admin);

      const res = await axios.get<Envelope<{ currentStreak: number }>>(
        `/api/v1/habits/${habitId}/streak`,
        auth(otherToken),
      );

      expect(res.data.data.currentStreak).toBe(0);
    });
  });

  describe('input validation', () => {
    it('rejects a malformed "now" override', async () => {
      const res: AxiosResponse<Envelope<never>> = await axios.post(
        '/api/v1/scheduler/sweep',
        { now: 'not-a-timestamp' },
        { ...auth(admin), ...raw },
      );

      expect(res.status).toBe(400);
    });
  });
});
