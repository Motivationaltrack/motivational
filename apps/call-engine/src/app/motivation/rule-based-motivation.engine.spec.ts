import { GoalCategory, MotivationDecisionContext } from '@org/shared';
import { RuleBasedMotivationEngine } from './rule-based-motivation.engine';

function context(
  overrides: Partial<MotivationDecisionContext> = {},
): MotivationDecisionContext {
  return {
    userId: 'user-1',
    habitId: 'habit-1',
    goalCategory: GoalCategory.HABIT,
    currentStreak: 0,
    longestStreak: 0,
    missedCount: 1,
    timeOfDay: '10:00',
    recentInterventionCount: 0,
    ...overrides,
  };
}

describe('RuleBasedMotivationEngine', () => {
  const engine = new RuleBasedMotivationEngine();

  describe('determinism', () => {
    it('returns the same decision for the same input', () => {
      const input = context({ currentStreak: 5, missedCount: 2 });

      expect(engine.decide(input)).toEqual(engine.decide(input));
    });
  });

  describe('tone', () => {
    it('is supportive on a first miss with no streak', () => {
      expect(engine.decide(context()).tone).toBe('supportive');
    });

    it('is encouraging on a first miss with a streak going', () => {
      expect(engine.decide(context({ currentStreak: 2 })).tone).toBe('encouraging');
    });

    it('is firm on a second miss', () => {
      expect(engine.decide(context({ missedCount: 2 })).tone).toBe('firm');
    });

    it('is urgent for a high-stakes category with repeated misses', () => {
      const decision = engine.decide(
        context({ goalCategory: GoalCategory.ADDICTION, missedCount: 3 }),
      );

      expect(decision.tone).toBe('urgent');
    });

    it('is only firm for a low-stakes category with repeated misses', () => {
      const decision = engine.decide(
        context({ goalCategory: GoalCategory.HABIT, missedCount: 3 }),
      );

      expect(decision.tone).toBe('firm');
    });

    it('escalates when a notable streak is at risk', () => {
      const decision = engine.decide(context({ currentStreak: 10 }));

      expect(decision.reasonCodes).toContain('streak_at_risk');
      expect(decision.tone).toBe('firm');
    });
  });

  describe('channel recommendation', () => {
    it('defaults to push for a low-stakes first miss', () => {
      expect(engine.decide(context()).recommendedChannel).toBe('push');
    });

    it('prefers whatsapp for a high-stakes goal', () => {
      const decision = engine.decide(
        context({ goalCategory: GoalCategory.EXAM }),
      );

      expect(decision.recommendedChannel).toBe('whatsapp');
    });

    it('escalates to a call for a repeatedly-missed high-stakes goal', () => {
      const decision = engine.decide(
        context({ goalCategory: GoalCategory.ADDICTION, missedCount: 2 }),
      );

      expect(decision.recommendedChannel).toBe('call');
      expect(decision.reasonCodes).toContain('escalate_to_call');
    });

    it('escalates a long streak to a call only after a lighter attempt', () => {
      const withoutPriorAttempt = engine.decide(
        context({ currentStreak: 10, recentInterventionCount: 0 }),
      );
      const withPriorAttempt = engine.decide(
        context({ currentStreak: 10, recentInterventionCount: 1 }),
      );

      expect(withoutPriorAttempt.recommendedChannel).not.toBe('call');
      expect(withPriorAttempt.recommendedChannel).toBe('call');
    });

    it('never recommends a channel outside the known set', () => {
      const categories = Object.values(GoalCategory);

      for (const goalCategory of categories) {
        for (let missedCount = 0; missedCount < 6; missedCount += 1) {
          for (const currentStreak of [0, 1, 5, 20]) {
            const decision = engine.decide(
              context({ goalCategory, missedCount, currentStreak }),
            );

            expect(['push', 'whatsapp', 'call']).toContain(
              decision.recommendedChannel,
            );
          }
        }
      }
    });
  });

  describe('message', () => {
    it('never shames the user', () => {
      const shaming = /fail(ed|ure)|lazy|disappoint|useless|weak|bad at/i;
      const categories = Object.values(GoalCategory);

      for (const goalCategory of categories) {
        for (let missedCount = 0; missedCount < 6; missedCount += 1) {
          for (const currentStreak of [0, 1, 5, 20]) {
            const { message } = engine.decide(
              context({ goalCategory, missedCount, currentStreak }),
            );

            expect(message).not.toMatch(shaming);
            expect(message.length).toBeGreaterThan(0);
          }
        }
      }
    });

    it('names the streak when there is one worth naming', () => {
      const { message } = engine.decide(context({ currentStreak: 12 }));

      expect(message).toContain('12');
    });

    it('does not invent a streak when there is none', () => {
      const { message } = engine.decide(context({ currentStreak: 0 }));

      expect(message).not.toMatch(/\d+-day/);
    });
  });

  describe('confidence', () => {
    it('is low with no history to reason from', () => {
      const decision = engine.decide(context({ missedCount: 0, currentStreak: 0 }));

      expect(decision.confidence).toBeLessThanOrEqual(0.4);
    });

    it('rises with more history', () => {
      const sparse = engine.decide(context({ missedCount: 1, currentStreak: 0 }));
      const rich = engine.decide(context({ missedCount: 5, currentStreak: 10 }));

      expect(rich.confidence).toBeGreaterThan(sparse.confidence);
    });

    it('always reports a probability', () => {
      for (let missedCount = 0; missedCount < 10; missedCount += 1) {
        const { confidence } = engine.decide(context({ missedCount }));

        expect(confidence).toBeGreaterThanOrEqual(0);
        expect(confidence).toBeLessThanOrEqual(1);
      }
    });
  });

  describe('reason codes', () => {
    it('always records the priority it reasoned from', () => {
      const decision = engine.decide(
        context({ goalCategory: GoalCategory.ADDICTION }),
      );

      expect(decision.reasonCodes).toContain('priority_1');
    });

    it('is never empty', () => {
      expect(engine.decide(context()).reasonCodes.length).toBeGreaterThan(0);
    });
  });
});
