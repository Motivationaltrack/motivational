import axios, { AxiosResponse } from 'axios';

/**
 * Phase 3 exit criteria (the brief's E2E steps 3-4: create a goal, create a
 * habit), walked through the gateway against live Postgres.
 *
 * Cross-user isolation is exercised with two genuinely separate accounts rather
 * than asserted from the service's unit tests, since that is the property most
 * worth proving end to end.
 */

const raw = { validateStatus: () => true };

interface Envelope<T> {
  success: boolean;
  data: T;
  meta?: { page: number; limit: number; total: number; totalPages: number };
  error?: { code: string; message: string };
}

interface Goal {
  id: string;
  title: string;
  category: string;
  status: string;
  callPriority: number;
  targetDate: string | null;
  isArchived: boolean;
}

interface Habit {
  id: string;
  goalId: string;
  frequency: string;
  customDays: number[] | null;
  scheduledTime: string;
  currentStreak: number;
  isActive: boolean;
}

function uniquePhone(): string {
  const suffix = String(Math.floor(Math.random() * 9_000_000) + 1_000_000);
  return `+9197${suffix}00`.slice(0, 14);
}

async function registerUser(): Promise<string> {
  const phone = uniquePhone();
  const otpRes = await axios.post<Envelope<{ mockOtp?: string }>>(
    '/api/v1/auth/otp/request',
    { phone },
  );
  const otp = otpRes.data.data.mockOtp;
  const res = await axios.post<Envelope<{ accessToken: string }>>(
    '/api/v1/auth/otp/verify',
    { phone, otp, name: 'Phase3 Tester' },
  );
  return res.data.data.accessToken;
}

function auth(token: string) {
  return { headers: { Authorization: `Bearer ${token}` } };
}

/** A date comfortably in the future, as an ISO date string. */
function futureDate(): string {
  const d = new Date();
  d.setFullYear(d.getFullYear() + 1);
  return d.toISOString().slice(0, 10);
}

describe('goals and habits through the gateway', () => {
  let token: string;

  beforeAll(async () => {
    token = await registerUser();
  });

  describe('goal lifecycle', () => {
    let goalId: string;

    it('creates a goal and derives its accountability priority', async () => {
      const res = await axios.post<Envelope<Goal>>(
        '/api/v1/goals',
        {
          title: 'Crack UPSC 2027',
          description: 'Clear prelims and mains.',
          category: 'exam',
          targetDate: futureDate(),
        },
        auth(token),
      );

      expect(res.status).toBe(201);
      expect(res.data.data.status).toBe('active');
      // exam maps to priority 2 in the documented order.
      expect(res.data.data.callPriority).toBe(2);
      goalId = res.data.data.id;
    });

    it('derives a different priority for a higher-stakes category', async () => {
      const res = await axios.post<Envelope<Goal>>(
        '/api/v1/goals',
        { title: 'Quit smoking', category: 'addiction' },
        auth(token),
      );

      expect(res.data.data.callPriority).toBe(1);
    });

    it('rejects a target date in the past', async () => {
      const res: AxiosResponse<Envelope<never>> = await axios.post(
        '/api/v1/goals',
        { title: 'Time travel', category: 'habit', targetDate: '2020-01-01' },
        { ...auth(token), ...raw },
      );

      expect(res.status).toBe(400);
    });

    it('rejects an unknown category', async () => {
      const res: AxiosResponse<Envelope<never>> = await axios.post(
        '/api/v1/goals',
        { title: 'Nonsense', category: 'not-a-category' },
        { ...auth(token), ...raw },
      );

      expect(res.status).toBe(400);
    });

    it('lists goals with pagination metadata', async () => {
      const res = await axios.get<Envelope<Goal[]>>(
        '/api/v1/goals?page=1&limit=10',
        auth(token),
      );

      expect(res.status).toBe(200);
      expect(res.data.meta).toMatchObject({ page: 1, limit: 10 });
      expect(res.data.data.length).toBeGreaterThan(0);
    });

    it('caps the page size rather than allowing an unbounded query', async () => {
      const res: AxiosResponse<Envelope<never>> = await axios.get(
        '/api/v1/goals?limit=5000',
        { ...auth(token), ...raw },
      );

      expect(res.status).toBe(400);
    });

    it('rejects a sort field outside the allow-list', async () => {
      const res: AxiosResponse<Envelope<never>> = await axios.get(
        '/api/v1/goals?sortBy=password_hash',
        { ...auth(token), ...raw },
      );

      expect(res.status).toBe(400);
    });

    it('filters by category', async () => {
      const res = await axios.get<Envelope<Goal[]>>(
        '/api/v1/goals?category=addiction',
        auth(token),
      );

      expect(res.data.data.every((g) => g.category === 'addiction')).toBe(true);
    });

    it('walks the pause -> resume -> complete transitions', async () => {
      const paused = await axios.post<Envelope<Goal>>(
        `/api/v1/goals/${goalId}/pause`,
        {},
        auth(token),
      );
      expect(paused.data.data.status).toBe('paused');

      const resumed = await axios.post<Envelope<Goal>>(
        `/api/v1/goals/${goalId}/resume`,
        {},
        auth(token),
      );
      expect(resumed.data.data.status).toBe('active');

      const completed = await axios.post<Envelope<Goal>>(
        `/api/v1/goals/${goalId}/complete`,
        {},
        auth(token),
      );
      expect(completed.data.data.status).toBe('completed');
    });

    it('refuses to reopen a completed goal', async () => {
      const res: AxiosResponse<Envelope<never>> = await axios.post(
        `/api/v1/goals/${goalId}/resume`,
        {},
        { ...auth(token), ...raw },
      );

      expect(res.status).toBe(400);
    });

    it('archives a goal and hides it from the default listing', async () => {
      const { data } = await axios.post<Envelope<Goal>>(
        '/api/v1/goals',
        { title: 'Throwaway', category: 'habit' },
        auth(token),
      );

      const del = await axios.delete(`/api/v1/goals/${data.data.id}`, auth(token));
      expect(del.status).toBe(204);

      const gone: AxiosResponse<Envelope<never>> = await axios.get(
        `/api/v1/goals/${data.data.id}`,
        { ...auth(token), ...raw },
      );
      expect(gone.status).toBe(404);

      const archived = await axios.get<Envelope<Goal[]>>(
        '/api/v1/goals?includeArchived=true',
        auth(token),
      );
      expect(archived.data.data.some((g) => g.id === data.data.id)).toBe(true);
    });
  });

  describe('habits', () => {
    let goalId: string;

    beforeAll(async () => {
      const res = await axios.post<Envelope<Goal>>(
        '/api/v1/goals',
        { title: 'Get fit', category: 'fitness' },
        auth(token),
      );
      goalId = res.data.data.id;
    });

    it('creates a habit under a goal', async () => {
      const res = await axios.post<Envelope<Habit>>(
        '/api/v1/habits',
        {
          goalId,
          title: 'Run 5km',
          frequency: 'daily',
          scheduledTime: '06:00',
          reminderOffsetMins: 15,
        },
        auth(token),
      );

      expect(res.status).toBe(201);
      expect(res.data.data.goalId).toBe(goalId);
      expect(res.data.data.scheduledTime).toBe('06:00:00');
      expect(res.data.data.currentStreak).toBe(0);
    });

    it('stores custom days sorted', async () => {
      const res = await axios.post<Envelope<Habit>>(
        '/api/v1/habits',
        {
          goalId,
          title: 'Gym',
          frequency: 'custom',
          customDays: [5, 1, 3],
          scheduledTime: '18:00',
        },
        auth(token),
      );

      expect(res.data.data.customDays).toEqual([1, 3, 5]);
    });

    it('requires customDays for the custom frequency', async () => {
      const res: AxiosResponse<Envelope<never>> = await axios.post(
        '/api/v1/habits',
        { goalId, title: 'Bad', frequency: 'custom', scheduledTime: '09:00' },
        { ...auth(token), ...raw },
      );

      expect(res.status).toBe(400);
    });

    it('rejects customDays on a daily habit rather than ignoring them', async () => {
      const res: AxiosResponse<Envelope<never>> = await axios.post(
        '/api/v1/habits',
        {
          goalId,
          title: 'Bad',
          frequency: 'daily',
          customDays: [1, 2],
          scheduledTime: '09:00',
        },
        { ...auth(token), ...raw },
      );

      expect(res.status).toBe(400);
    });

    it('rejects an out-of-range day', async () => {
      const res: AxiosResponse<Envelope<never>> = await axios.post(
        '/api/v1/habits',
        {
          goalId,
          title: 'Bad',
          frequency: 'custom',
          customDays: [9],
          scheduledTime: '09:00',
        },
        { ...auth(token), ...raw },
      );

      expect(res.status).toBe(400);
    });

    it('rejects a malformed scheduled time', async () => {
      const res: AxiosResponse<Envelope<never>> = await axios.post(
        '/api/v1/habits',
        { goalId, title: 'Bad', frequency: 'daily', scheduledTime: '25:00' },
        { ...auth(token), ...raw },
      );

      expect(res.status).toBe(400);
    });

    it('clears custom days when switching to a daily frequency', async () => {
      const created = await axios.post<Envelope<Habit>>(
        '/api/v1/habits',
        {
          goalId,
          title: 'Switcher',
          frequency: 'custom',
          customDays: [2, 4],
          scheduledTime: '07:00',
        },
        auth(token),
      );

      const updated = await axios.patch<Envelope<Habit>>(
        `/api/v1/habits/${created.data.data.id}`,
        { frequency: 'daily' },
        auth(token),
      );

      expect(updated.data.data.frequency).toBe('daily');
      expect(updated.data.data.customDays).toBeNull();
    });

    it('pauses tracking without archiving', async () => {
      const created = await axios.post<Envelope<Habit>>(
        '/api/v1/habits',
        { goalId, title: 'Pausable', frequency: 'daily', scheduledTime: '08:00' },
        auth(token),
      );

      const paused = await axios.patch<Envelope<Habit>>(
        `/api/v1/habits/${created.data.data.id}`,
        { isActive: false },
        auth(token),
      );

      expect(paused.data.data.isActive).toBe(false);
    });

    it('lists habits scoped to a goal', async () => {
      const res = await axios.get<Envelope<Habit[]>>(
        `/api/v1/habits?goalId=${goalId}`,
        auth(token),
      );

      expect(res.data.data.every((h) => h.goalId === goalId)).toBe(true);
    });
  });

  describe('cross-user isolation', () => {
    let otherToken: string;
    let otherGoalId: string;
    let otherHabitId: string;

    beforeAll(async () => {
      otherToken = await registerUser();

      const goal = await axios.post<Envelope<Goal>>(
        '/api/v1/goals',
        { title: 'Private goal', category: 'habit' },
        auth(otherToken),
      );
      otherGoalId = goal.data.data.id;

      const habit = await axios.post<Envelope<Habit>>(
        '/api/v1/habits',
        {
          goalId: otherGoalId,
          title: 'Private habit',
          frequency: 'daily',
          scheduledTime: '10:00',
        },
        auth(otherToken),
      );
      otherHabitId = habit.data.data.id;
    });

    it("cannot read another user's goal", async () => {
      const res = await axios.get(`/api/v1/goals/${otherGoalId}`, {
        ...auth(token),
        ...raw,
      });

      expect(res.status).toBe(404);
    });

    it("cannot mutate another user's goal", async () => {
      const res = await axios.patch(
        `/api/v1/goals/${otherGoalId}`,
        { title: 'Hijacked' },
        { ...auth(token), ...raw },
      );

      expect(res.status).toBe(404);
    });

    it("cannot transition another user's goal", async () => {
      const res = await axios.post(
        `/api/v1/goals/${otherGoalId}/complete`,
        {},
        { ...auth(token), ...raw },
      );

      expect(res.status).toBe(404);
    });

    it("cannot archive another user's goal", async () => {
      const res = await axios.delete(`/api/v1/goals/${otherGoalId}`, {
        ...auth(token),
        ...raw,
      });

      expect(res.status).toBe(404);
    });

    it("cannot attach a habit to another user's goal", async () => {
      const res = await axios.post(
        '/api/v1/habits',
        {
          goalId: otherGoalId,
          title: 'Trespass',
          frequency: 'daily',
          scheduledTime: '11:00',
        },
        { ...auth(token), ...raw },
      );

      expect(res.status).toBe(404);
    });

    it("cannot read another user's habit", async () => {
      const res = await axios.get(`/api/v1/habits/${otherHabitId}`, {
        ...auth(token),
        ...raw,
      });

      expect(res.status).toBe(404);
    });

    it("does not leak another user's goals into the listing", async () => {
      const res = await axios.get<Envelope<Goal[]>>('/api/v1/goals', auth(token));

      expect(res.data.data.some((g) => g.id === otherGoalId)).toBe(false);
    });
  });

  describe('authentication', () => {
    it('refuses unauthenticated goal access', async () => {
      const res = await axios.get('/api/v1/goals', raw);

      expect(res.status).toBe(401);
    });

    it('refuses unauthenticated habit access', async () => {
      const res = await axios.get('/api/v1/habits', raw);

      expect(res.status).toBe(401);
    });
  });
});
