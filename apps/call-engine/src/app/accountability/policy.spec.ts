import { RecommendedChannel } from '@org/shared';
import {
  MAX_INTERVENTIONS_PER_HABIT_PER_DAY,
  MIN_MINUTES_BETWEEN_CALLS,
  PolicyContext,
  ReasonCode,
  evaluatePolicy,
  isInQuietHours,
  isWithinWindow,
} from './policy';

/** A user for whom every channel is permitted, so each test disables one thing. */
function permissiveContext(overrides: Partial<PolicyContext> = {}): PolicyContext {
  return {
    userActive: true,
    callOptIn: true,
    callOptInAt: new Date('2026-01-01T00:00:00Z'),
    callEntitled: true,
    phone: '+919810000001',
    whatsappNumber: '+919810000001',
    hasActivePushDevice: true,
    callWindowStart: '07:00:00',
    callWindowEnd: '21:00:00',
    maxCallsPerDay: 3,
    callsMadeToday: 0,
    minutesSinceLastCall: null,
    pushEnabled: true,
    whatsappEnabled: true,
    quietHoursStart: null,
    quietHoursEnd: null,
    localTime: '10:00:00',
    interventionsToday: 0,
    ...overrides,
  };
}

describe('isWithinWindow', () => {
  it('includes the start and excludes the end', () => {
    expect(isWithinWindow('07:00:00', '07:00:00', '21:00:00')).toBe(true);
    expect(isWithinWindow('20:59:59', '07:00:00', '21:00:00')).toBe(true);
    expect(isWithinWindow('21:00:00', '07:00:00', '21:00:00')).toBe(false);
  });

  it('excludes times before the window', () => {
    expect(isWithinWindow('06:59:59', '07:00:00', '21:00:00')).toBe(false);
  });
});

describe('isInQuietHours', () => {
  it('is false when quiet hours are unset', () => {
    expect(isInQuietHours(permissiveContext())).toBe(false);
  });

  it('handles a window that does not wrap midnight', () => {
    const base = { quietHoursStart: '13:00:00', quietHoursEnd: '14:00:00' };

    expect(isInQuietHours(permissiveContext({ ...base, localTime: '13:30:00' }))).toBe(true);
    expect(isInQuietHours(permissiveContext({ ...base, localTime: '12:30:00' }))).toBe(false);
  });

  it('handles a window that wraps midnight, the normal case', () => {
    // 22:00-07:00 is exactly what a naive start<=t<end comparison gets wrong.
    const base = { quietHoursStart: '22:00:00', quietHoursEnd: '07:00:00' };

    expect(isInQuietHours(permissiveContext({ ...base, localTime: '23:30:00' }))).toBe(true);
    expect(isInQuietHours(permissiveContext({ ...base, localTime: '02:00:00' }))).toBe(true);
    expect(isInQuietHours(permissiveContext({ ...base, localTime: '12:00:00' }))).toBe(false);
  });

  it('treats only one half being set as no quiet hours', () => {
    expect(
      isInQuietHours(
        permissiveContext({ quietHoursStart: '22:00:00', quietHoursEnd: null }),
      ),
    ).toBe(false);
  });
});

describe('evaluatePolicy', () => {
  describe('hard stops', () => {
    it('refuses everything for an inactive user', () => {
      const decision = evaluatePolicy('push', permissiveContext({ userActive: false }));

      expect(decision.channel).toBeNull();
      expect(decision.reasonCodes).toEqual([ReasonCode.USER_INACTIVE]);
    });

    it('refuses everything once the daily intervention cap is reached', () => {
      const decision = evaluatePolicy(
        'push',
        permissiveContext({
          interventionsToday: MAX_INTERVENTIONS_PER_HABIT_PER_DAY,
        }),
      );

      expect(decision.channel).toBeNull();
      expect(decision.reasonCodes).toEqual([ReasonCode.INTERVENTION_CAP_REACHED]);
    });

    it('still allows an intervention just below the cap', () => {
      const decision = evaluatePolicy(
        'push',
        permissiveContext({
          interventionsToday: MAX_INTERVENTIONS_PER_HABIT_PER_DAY - 1,
        }),
      );

      expect(decision.channel).toBe('push');
    });
  });

  describe('call gating', () => {
    it('permits a call when every gate passes', () => {
      const decision = evaluatePolicy('call', permissiveContext());

      expect(decision.channel).toBe('call');
      expect(decision.reasonCodes).toContain(ReasonCode.CHANNEL_ALLOWED);
    });

    it('refuses a call without consent', () => {
      const decision = evaluatePolicy('call', permissiveContext({ callOptIn: false }));

      expect(decision.reasonCodes).toContain(ReasonCode.NO_CALL_CONSENT);
      expect(decision.channel).not.toBe('call');
    });

    it('treats a consent flag with no timestamp as no consent', () => {
      // A flag with no recorded moment of consent is not evidence of consent.
      const decision = evaluatePolicy(
        'call',
        permissiveContext({ callOptIn: true, callOptInAt: null }),
      );

      expect(decision.reasonCodes).toContain(ReasonCode.NO_CALL_CONSENT);
    });

    it('refuses a call the plan does not entitle', () => {
      const decision = evaluatePolicy(
        'call',
        permissiveContext({ callEntitled: false }),
      );

      expect(decision.reasonCodes).toContain(ReasonCode.CALL_NOT_ENTITLED);
    });

    it('checks consent before entitlement', () => {
      const decision = evaluatePolicy(
        'call',
        permissiveContext({ callOptIn: false, callEntitled: false }),
      );

      // A user who never opted in is told that, not about their plan.
      expect(decision.reasonCodes[0]).toBe(ReasonCode.NO_CALL_CONSENT);
    });

    it('refuses a call outside the call window', () => {
      const decision = evaluatePolicy(
        'call',
        permissiveContext({ localTime: '22:30:00' }),
      );

      expect(decision.reasonCodes).toContain(ReasonCode.OUTSIDE_CALL_WINDOW);
    });

    it('refuses a call once the daily call limit is reached', () => {
      const decision = evaluatePolicy(
        'call',
        permissiveContext({ maxCallsPerDay: 2, callsMadeToday: 2 }),
      );

      expect(decision.reasonCodes).toContain(ReasonCode.DAILY_CALL_LIMIT_REACHED);
    });

    it('refuses a call too soon after the last one', () => {
      const decision = evaluatePolicy(
        'call',
        permissiveContext({ minutesSinceLastCall: MIN_MINUTES_BETWEEN_CALLS - 1 }),
      );

      expect(decision.reasonCodes).toContain(ReasonCode.CALL_GAP_TOO_SHORT);
    });

    it('permits a call once the gap has elapsed', () => {
      const decision = evaluatePolicy(
        'call',
        permissiveContext({ minutesSinceLastCall: MIN_MINUTES_BETWEEN_CALLS }),
      );

      expect(decision.channel).toBe('call');
    });

    it('refuses a call with no phone number', () => {
      const decision = evaluatePolicy('call', permissiveContext({ phone: null }));

      expect(decision.reasonCodes).toContain(ReasonCode.NO_PHONE_NUMBER);
    });

    it('ignores quiet hours for calls, which have their own window', () => {
      // The call window is the call's own constraint; quiet hours govern
      // notifications. Applying both would silently shrink the call window.
      const decision = evaluatePolicy(
        'call',
        permissiveContext({
          quietHoursStart: '09:00:00',
          quietHoursEnd: '17:00:00',
          localTime: '10:00:00',
        }),
      );

      expect(decision.channel).toBe('call');
    });
  });

  describe('downgrade ladder', () => {
    it('falls back to whatsapp when a call is refused', () => {
      const decision = evaluatePolicy('call', permissiveContext({ callOptIn: false }));

      expect(decision.channel).toBe('whatsapp');
      expect(decision.reasonCodes).toContain(ReasonCode.DOWNGRADED_FROM_CALL);
    });

    it('falls back to push when both call and whatsapp are refused', () => {
      const decision = evaluatePolicy(
        'call',
        permissiveContext({ callOptIn: false, whatsappEnabled: false }),
      );

      expect(decision.channel).toBe('push');
    });

    it('refuses everything when no channel is permitted', () => {
      const decision = evaluatePolicy(
        'call',
        permissiveContext({
          callOptIn: false,
          whatsappEnabled: false,
          pushEnabled: false,
        }),
      );

      expect(decision.channel).toBeNull();
      expect(decision.reasonCodes).toContain(ReasonCode.NO_CHANNEL_AVAILABLE);
    });

    it('records why each channel in the ladder was refused', () => {
      const decision = evaluatePolicy(
        'call',
        permissiveContext({
          callOptIn: false,
          whatsappEnabled: false,
          pushEnabled: false,
        }),
      );

      expect(decision.reasonCodes).toContain(ReasonCode.NO_CALL_CONSENT);
      expect(decision.reasonCodes).toContain(ReasonCode.WHATSAPP_DISABLED);
      expect(decision.reasonCodes).toContain(ReasonCode.PUSH_DISABLED);
    });

    it('never escalates above what was recommended', () => {
      // Push is recommended; a permissive context must not yield a call.
      const decision = evaluatePolicy('push', permissiveContext());

      expect(decision.channel).toBe('push');
    });

    it('never escalates whatsapp to a call', () => {
      const decision = evaluatePolicy('whatsapp', permissiveContext());

      expect(decision.channel).toBe('whatsapp');
    });

    it('does not mark an un-downgraded channel as downgraded', () => {
      const decision = evaluatePolicy('call', permissiveContext());

      expect(decision.reasonCodes).not.toContain(ReasonCode.DOWNGRADED_FROM_CALL);
    });
  });

  describe('notification gating', () => {
    it('refuses whatsapp when the channel is disabled', () => {
      const decision = evaluatePolicy(
        'whatsapp',
        permissiveContext({ whatsappEnabled: false }),
      );

      expect(decision.reasonCodes).toContain(ReasonCode.WHATSAPP_DISABLED);
    });

    it('refuses whatsapp during quiet hours', () => {
      const decision = evaluatePolicy(
        'whatsapp',
        permissiveContext({
          quietHoursStart: '22:00:00',
          quietHoursEnd: '07:00:00',
          localTime: '23:00:00',
          pushEnabled: false,
        }),
      );

      expect(decision.reasonCodes).toContain(ReasonCode.QUIET_HOURS);
      expect(decision.channel).toBeNull();
    });

    it('refuses push during quiet hours', () => {
      const decision = evaluatePolicy(
        'push',
        permissiveContext({
          quietHoursStart: '22:00:00',
          quietHoursEnd: '07:00:00',
          localTime: '02:00:00',
        }),
      );

      expect(decision.channel).toBeNull();
      expect(decision.reasonCodes).toContain(ReasonCode.QUIET_HOURS);
    });

    it('refuses push when the user has no active device', () => {
      const decision = evaluatePolicy(
        'push',
        permissiveContext({ hasActivePushDevice: false }),
      );

      expect(decision.reasonCodes).toContain(ReasonCode.NO_PUSH_DEVICE);
      expect(decision.channel).toBeNull();
    });

    it('falls back to the login phone when no whatsapp number is set', () => {
      const decision = evaluatePolicy(
        'whatsapp',
        permissiveContext({ whatsappNumber: null }),
      );

      expect(decision.channel).toBe('whatsapp');
    });

    it('refuses whatsapp when there is no number at all', () => {
      const decision = evaluatePolicy(
        'whatsapp',
        permissiveContext({ whatsappNumber: null, phone: null }),
      );

      expect(decision.reasonCodes).toContain(ReasonCode.NO_PHONE_NUMBER);
    });
  });

  describe('exhaustive safety', () => {
    const channels: RecommendedChannel[] = ['call', 'whatsapp', 'push'];

    it.each(channels)(
      'never permits any channel for a user who opted out of everything (%s)',
      (recommended) => {
        const decision = evaluatePolicy(
          recommended,
          permissiveContext({
            callOptIn: false,
            whatsappEnabled: false,
            pushEnabled: false,
          }),
        );

        expect(decision.channel).toBeNull();
      },
    );

    it.each(channels)(
      'never permits any channel for an inactive user (%s)',
      (recommended) => {
        const decision = evaluatePolicy(
          recommended,
          permissiveContext({ userActive: false }),
        );

        expect(decision.channel).toBeNull();
      },
    );

    it('never returns a call for a user without consent, whatever is recommended', () => {
      for (const recommended of channels) {
        const decision = evaluatePolicy(
          recommended,
          permissiveContext({ callOptIn: false }),
        );

        expect(decision.channel).not.toBe('call');
      }
    });
  });
});
