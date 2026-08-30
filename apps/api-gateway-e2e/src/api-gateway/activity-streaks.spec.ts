import axios, { AxiosResponse } from 'axios';

/**
 * Phase 4 (the brief's E2E steps 5-6: complete a habit, verify the streak),
 * walked through the gateway against live Postgres.
 */

const raw = { validateStatus: () => true };

interface Envelope<T> {
  success: boolean;
  data: T;
  meta?: { total: number };
  error?: { code: string; message: string };
}

interface Streak {
  currentStreak: number;
  longestStreak: number;
  totalCompletions: number;
  currentStreakStart: string | null;
}

interface ActivityResult {
  activity: {
    id: string;
    status: string;
    scheduledDate: string;
    completedAt: string | null;
    notes: string | null;
    mood: number | null;
  };
  streak: Streak;
}

interface CalendarDay {
  date: string;
  scheduled: boolean;
  status: string | null;
}

function uniquePhone(): string {
  const suffix = String(Math.floor(Math.random() * 9_000_000) + 1_000_000);
  return `+9194${suffix}00`.slice(0, 14);
}

async function registerUser(): Promise<string> {
  const phone = uniquePhone();
  const otpRes = await axios.post<Envelope<{ mockOtp?: string }>>(
    '/api/v1/auth/otp/request',
    { phone },
  );
  const res = await axios.post<Envelope<{ accessToken: string }>>(
    '/api/v1/auth/otp/verify',
    { phone, otp: otpRes.data.data.mockOtp, name: 'Phase4 Tester' },
  );
  return res.data.data.accessToken;
}

function auth(token: string) {
  return { headers: { Authorization: `Bearer ${token}` } };
}

/** Shift an ISO date by whole days, matching the server's calendar arithmetic. */
function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

const todayIso = () => new Date().toISOString().slice(0, 10);

/** A habit whose deadline is late enough that "today" stays open during the run. */
async function createHabit(
  token: string,
  overrides: Record<string, unknown> = {},
): Promise<string> {
  const goal = await axios.post<Envelope<{ id: string }>>(
    '/api/v1/goals',
    { title: 'Activity goal', category: 'fitness' },
    auth(token),
  );

  const habit = await axios.post<Envelope<{ id: string }>>(
    '/api/v1/habits',
    {
      goalId: goal.data.data.id,
      title: 'Run 5km',
      frequency: 'daily',
      scheduledTime: '23:59',
      ...overrides,
    },
    auth(token),
  );

  return habit.data.data.id;
}

describe('activity logging and streaks through the gateway', () => {
  let token: string;

  beforeAll(async () => {
    token = await registerUser();
  });

  describe('completion', () => {
    let habitId: string;

    beforeAll(async () => {
      habitId = await createHabit(token);
    });

    it('records a completion with mood and notes', async () => {
      const res = await axios.post<Envelope<ActivityResult>>(
        `/api/v1/habits/${habitId}/complete`,
        { mood: 4, notes: 'Felt strong' },
        auth(token),
      );

      expect(res.status).toBe(200);
      expect(res.data.data.activity.status).toBe('done');
      expect(res.data.data.activity.mood).toBe(4);
      expect(res.data.data.activity.completedAt).not.toBeNull();
      expect(res.data.data.streak.currentStreak).toBe(1);
    });

    it('is idempotent — a repeat does not double-count', async () => {
      const res = await axios.post<Envelope<ActivityResult>>(
        `/api/v1/habits/${habitId}/complete`,
        {},
        auth(token),
      );

      expect(res.data.data.streak.currentStreak).toBe(1);
      expect(res.data.data.streak.totalCompletions).toBe(1);
    });

    it('does not erase notes a repeat omitted', async () => {
      const res = await axios.get<Envelope<{ notes: string }[]>>(
        `/api/v1/habits/${habitId}/activity`,
        auth(token),
      );

      expect(res.data.data[0].notes).toBe('Felt strong');
    });

    it('rejects a future date', async () => {
      const res: AxiosResponse<Envelope<never>> = await axios.post(
        `/api/v1/habits/${habitId}/complete`,
        { date: addDays(todayIso(), 2) },
        { ...auth(token), ...raw },
      );

      expect(res.status).toBe(400);
    });

    it('rejects backdating beyond the window', async () => {
      const res: AxiosResponse<Envelope<never>> = await axios.post(
        `/api/v1/habits/${habitId}/complete`,
        { date: addDays(todayIso(), -30) },
        { ...auth(token), ...raw },
      );

      expect(res.status).toBe(400);
    });

    it('rejects an out-of-range mood', async () => {
      const res: AxiosResponse<Envelope<never>> = await axios.post(
        `/api/v1/habits/${habitId}/complete`,
        { mood: 9 },
        { ...auth(token), ...raw },
      );

      expect(res.status).toBe(400);
    });
  });

  describe('streak accumulation', () => {
    let habitId: string;

    beforeAll(async () => {
      habitId = await createHabit(token);
    });

    it('builds a streak across consecutive days', async () => {
      const today = todayIso();

      await axios.post(
        `/api/v1/habits/${habitId}/complete`,
        { date: addDays(today, -2) },
        auth(token),
      );
      await axios.post(
        `/api/v1/habits/${habitId}/complete`,
        { date: addDays(today, -1) },
        auth(token),
      );
      const res = await axios.post<Envelope<ActivityResult>>(
        `/api/v1/habits/${habitId}/complete`,
        { date: today },
        auth(token),
      );

      expect(res.data.data.streak.currentStreak).toBe(3);
      expect(res.data.data.streak.totalCompletions).toBe(3);
      expect(res.data.data.streak.currentStreakStart).toBe(addDays(today, -2));
    });

    it('exposes the same streak from the read-only endpoint', async () => {
      const res = await axios.get<Envelope<Streak>>(
        `/api/v1/habits/${habitId}/streak`,
        auth(token),
      );

      expect(res.data.data.currentStreak).toBe(3);
    });

    it('breaks the streak when a middle day is undone', async () => {
      const res = await axios.delete<Envelope<Streak>>(
        `/api/v1/habits/${habitId}/activity/${addDays(todayIso(), -1)}`,
        auth(token),
      );

      expect(res.data.data.currentStreak).toBe(1);
      // The historical best survives the break.
      expect(res.data.data.longestStreak).toBe(3);
    });

    it('restores the streak when the day is re-completed', async () => {
      const res = await axios.post<Envelope<ActivityResult>>(
        `/api/v1/habits/${habitId}/complete`,
        { date: addDays(todayIso(), -1) },
        auth(token),
      );

      expect(res.data.data.streak.currentStreak).toBe(3);
    });

    it('404s when undoing a date with no record', async () => {
      const res = await axios.delete(
        `/api/v1/habits/${habitId}/activity/${addDays(todayIso(), -6)}`,
        { ...auth(token), ...raw },
      );

      expect(res.status).toBe(404);
    });
  });

  describe('skipping', () => {
    it('records a skip without counting it as a completion', async () => {
      const habitId = await createHabit(token);

      await axios.post(`/api/v1/habits/${habitId}/complete`, {}, auth(token));
      const res = await axios.post<Envelope<ActivityResult>>(
        `/api/v1/habits/${habitId}/skip`,
        { date: addDays(todayIso(), -1) },
        auth(token),
      );

      expect(res.data.data.activity.status).toBe('skipped');
      expect(res.data.data.activity.completedAt).toBeNull();
      expect(res.data.data.streak.totalCompletions).toBe(1);
    });
  });

  describe('schedule awareness', () => {
    it('refuses a completion on a day the habit is not scheduled', async () => {
      // A custom schedule covering only the day after today.
      const tomorrowDow = (new Date().getUTCDay() + 1) % 7;
      const habitId = await createHabit(token, {
        frequency: 'custom',
        customDays: [tomorrowDow],
      });

      const res: AxiosResponse<Envelope<never>> = await axios.post(
        `/api/v1/habits/${habitId}/complete`,
        {},
        { ...auth(token), ...raw },
      );

      expect(res.status).toBe(400);
      expect(res.data.error?.message).toMatch(/not scheduled/i);
    });
  });

  describe('calendar', () => {
    it('reports scheduled and unscheduled days distinctly', async () => {
      const habitId = await createHabit(token, { frequency: 'weekdays' });

      const res = await axios.get<Envelope<CalendarDay[]>>(
        `/api/v1/habits/${habitId}/calendar?from=2026-03-06&to=2026-03-08`,
        auth(token),
      );

      // Fri, Sat, Sun for a weekdays habit.
      expect(res.data.data.map((d) => d.scheduled)).toEqual([true, false, false]);
    });

    it('rejects an oversized range rather than returning a decade', async () => {
      const habitId = await createHabit(token);

      const res = await axios.get(
        `/api/v1/habits/${habitId}/calendar?from=2020-01-01&to=${todayIso()}`,
        { ...auth(token), ...raw },
      );

      expect(res.status).toBe(400);
    });
  });

  describe('paused habits', () => {
    it('refuses activity while tracking is paused', async () => {
      const habitId = await createHabit(token);
      await axios.patch(
        `/api/v1/habits/${habitId}`,
        { isActive: false },
        auth(token),
      );

      const res = await axios.post(
        `/api/v1/habits/${habitId}/complete`,
        {},
        { ...auth(token), ...raw },
      );

      expect(res.status).toBe(400);
    });
  });

  describe('cross-user isolation', () => {
    let otherHabitId: string;

    beforeAll(async () => {
      const otherToken = await registerUser();
      otherHabitId = await createHabit(otherToken);
    });

    it("cannot complete another user's habit", async () => {
      const res = await axios.post(
        `/api/v1/habits/${otherHabitId}/complete`,
        {},
        { ...auth(token), ...raw },
      );

      expect(res.status).toBe(404);
    });

    it("cannot read another user's activity history", async () => {
      const res = await axios.get(`/api/v1/habits/${otherHabitId}/activity`, {
        ...auth(token),
        ...raw,
      });

      expect(res.status).toBe(404);
    });

    it("cannot read another user's streak", async () => {
      const res = await axios.get(`/api/v1/habits/${otherHabitId}/streak`, {
        ...auth(token),
        ...raw,
      });

      expect(res.status).toBe(404);
    });
  });
});
