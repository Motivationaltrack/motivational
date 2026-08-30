import axios, { AxiosResponse } from 'axios';

/**
 * Phase 2 exit criteria, walked through the gateway rather than against the
 * services directly — this is the path a real client takes, so it also proves
 * the proxy forwards bodies, auth headers and status codes intact.
 *
 * Requires api-gateway, auth-service and user-service to be running (the `e2e`
 * target's `dependsOn` starts all three) against live Postgres and Redis.
 */

/** Axios rejects on non-2xx by default; these tests assert on error codes too. */
const raw = { validateStatus: () => true };

interface Envelope<T> {
  success: boolean;
  data: T;
  error?: { code: string; message: string };
  requestId: string;
}

interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  userId: string;
  isNewUser: boolean;
}

/** A phone nobody has registered, so each run exercises a genuine registration. */
function uniquePhone(): string {
  const suffix = String(Math.floor(Math.random() * 9_000_000) + 1_000_000);
  return `+9198${suffix}00`.slice(0, 14);
}

async function requestOtp(phone: string): Promise<string> {
  const res = await axios.post<Envelope<{ mockOtp?: string }>>(
    '/api/v1/auth/otp/request',
    { phone },
  );
  const otp = res.data.data.mockOtp;
  if (!otp) {
    throw new Error(
      'auth-service did not return mockOtp — set OTP_MOCK_MODE=true for e2e runs',
    );
  }
  return otp;
}

describe('auth flow through the gateway', () => {
  describe('registration', () => {
    it('registers a new user on first OTP verification', async () => {
      const phone = uniquePhone();
      const otp = await requestOtp(phone);

      const res = await axios.post<Envelope<TokenPair>>(
        '/api/v1/auth/otp/verify',
        { phone, otp, name: 'E2E Tester' },
      );

      expect(res.status).toBe(200);
      expect(res.data.success).toBe(true);
      expect(res.data.data.isNewUser).toBe(true);
      expect(res.data.data.accessToken).toEqual(expect.any(String));
    });

    it('refuses to register without a name', async () => {
      const phone = uniquePhone();
      const otp = await requestOtp(phone);

      const res: AxiosResponse<Envelope<never>> = await axios.post(
        '/api/v1/auth/otp/verify',
        { phone, otp },
        raw,
      );

      expect(res.status).toBe(400);
      expect(res.data.error?.message).toMatch(/name is required/i);
    });

    it('rejects an incorrect OTP', async () => {
      const phone = uniquePhone();
      await requestOtp(phone);

      const res: AxiosResponse<Envelope<never>> = await axios.post(
        '/api/v1/auth/otp/verify',
        { phone, otp: '000000', name: 'E2E Tester' },
        raw,
      );

      expect(res.status).toBe(400);
    });
  });

  describe('login and session', () => {
    let phone: string;
    let tokens: TokenPair;

    beforeAll(async () => {
      phone = uniquePhone();
      const otp = await requestOtp(phone);
      const res = await axios.post<Envelope<TokenPair>>(
        '/api/v1/auth/otp/verify',
        { phone, otp, name: 'E2E Tester' },
      );
      tokens = res.data.data;
    });

    it('logs an existing user in without needing a name', async () => {
      const otp = await requestOtp(phone);

      const res = await axios.post<Envelope<TokenPair>>(
        '/api/v1/auth/otp/verify',
        { phone, otp },
      );

      expect(res.status).toBe(200);
      expect(res.data.data.isNewUser).toBe(false);
      expect(res.data.data.userId).toBe(tokens.userId);
    });

    it('reaches user-service through the gateway with the access token', async () => {
      const res = await axios.get<Envelope<{ id: string; phone: string }>>(
        '/api/v1/users/me',
        { headers: { Authorization: `Bearer ${tokens.accessToken}` } },
      );

      expect(res.status).toBe(200);
      expect(res.data.data.id).toBe(tokens.userId);
      expect(res.data.data.phone).toBe(phone);
    });

    it('never exposes the password hash', async () => {
      const res = await axios.get('/api/v1/users/me', {
        headers: { Authorization: `Bearer ${tokens.accessToken}` },
      });

      expect(JSON.stringify(res.data)).not.toContain('passwordHash');
    });

    it('refuses an unauthenticated request', async () => {
      const res = await axios.get('/api/v1/users/me', raw);

      expect(res.status).toBe(401);
    });
  });

  describe('refresh rotation', () => {
    let tokens: TokenPair;

    beforeEach(async () => {
      const phone = uniquePhone();
      const otp = await requestOtp(phone);
      const res = await axios.post<Envelope<TokenPair>>(
        '/api/v1/auth/otp/verify',
        { phone, otp, name: 'E2E Tester' },
      );
      tokens = res.data.data;
    });

    it('exchanges a refresh token for a new pair', async () => {
      const res = await axios.post<Envelope<TokenPair>>('/api/v1/auth/refresh', {
        refreshToken: tokens.refreshToken,
      });

      expect(res.status).toBe(200);
      expect(res.data.data.refreshToken).not.toBe(tokens.refreshToken);
    });

    it('revokes the old refresh token once rotated', async () => {
      await axios.post('/api/v1/auth/refresh', {
        refreshToken: tokens.refreshToken,
      });

      const replay: AxiosResponse<Envelope<never>> = await axios.post(
        '/api/v1/auth/refresh',
        { refreshToken: tokens.refreshToken },
        raw,
      );

      expect(replay.status).toBe(401);
    });

    it('invalidates the session on logout', async () => {
      await axios.post(
        '/api/v1/auth/logout',
        {},
        { headers: { Authorization: `Bearer ${tokens.accessToken}` } },
      );

      const afterLogout: AxiosResponse<Envelope<never>> = await axios.post(
        '/api/v1/auth/refresh',
        { refreshToken: tokens.refreshToken },
        raw,
      );

      expect(afterLogout.status).toBe(401);
    });
  });

  describe('role separation', () => {
    it('refuses an end-user token on an admin route', async () => {
      const phone = uniquePhone();
      const otp = await requestOtp(phone);
      const { data } = await axios.post<Envelope<TokenPair>>(
        '/api/v1/auth/otp/verify',
        { phone, otp, name: 'E2E Tester' },
      );

      const res = await axios.post(
        '/api/v1/auth/admin/logout',
        {},
        { headers: { Authorization: `Bearer ${data.data.accessToken}` }, ...raw },
      );

      expect(res.status).toBe(403);
    });
  });

  describe('gateway behaviour', () => {
    it('reports every routed upstream on its health endpoint', async () => {
      const res = await axios.get<
        Envelope<{ status: string; upstreams: { name: string; reachable: boolean }[] }>
      >('/api/v1/health');

      expect(res.status).toBe(200);
      expect(res.data.data.upstreams.map((u) => u.name).sort()).toEqual([
        'auth-service',
        'goal-service',
        'habit-service',
        'scheduler-service',
        'user-service',
      ]);
      expect(res.data.data.upstreams.every((u) => u.reachable)).toBe(true);
    });

    it('rejects an unknown property rather than silently dropping it', async () => {
      const res: AxiosResponse<Envelope<never>> = await axios.post(
        '/api/v1/auth/otp/request',
        { phone: uniquePhone(), evil: 'payload' },
        raw,
      );

      expect(res.status).toBe(400);
    });

    it('echoes the caller-supplied correlation id back', async () => {
      const res = await axios.get('/api/v1/health', {
        headers: { 'x-request-id': 'e2e-correlation-check' },
      });

      expect(res.headers['x-request-id']).toBe('e2e-correlation-check');
    });
  });
});
