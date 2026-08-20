import { GoalCategory } from '../enums';

export type MotivationTone = 'supportive' | 'firm' | 'encouraging' | 'urgent';
export type RecommendedChannel = 'push' | 'whatsapp' | 'call';

export interface MotivationDecisionContext {
  userId: string;
  habitId: string;
  goalCategory: GoalCategory;
  currentStreak: number;
  longestStreak: number;
  missedCount: number;
  /** ISO time-of-day (HH:mm) in the user's timezone. */
  timeOfDay: string;
  /** Number of interventions (calls/notifications) already sent for this miss in the last 24h. */
  recentInterventionCount: number;
}

/**
 * Structured, non-executing output. The policy engine downstream (consent, call
 * limits, quiet hours, subscription eligibility) must validate this decision
 * before anything is dispatched — this interface's implementations only decide
 * *what to say and how*, never *whether it's allowed*. See docs/ARCHITECTURE_AUDIT.md §5.
 */
export interface MotivationDecision {
  message: string;
  tone: MotivationTone;
  recommendedChannel: RecommendedChannel;
  /** 0..1 */
  confidence: number;
  reasonCodes: string[];
}

/**
 * Swappable motivation/decision engine. Start with `RuleBasedMotivationEngine`
 * (Phase 13); an `AIMotivationEngine` can be introduced later as a second
 * implementation with zero changes to call-engine or notification-service, since
 * both must depend only on this interface.
 */
export interface MotivationEngine {
  decide(context: MotivationDecisionContext): Promise<MotivationDecision> | MotivationDecision;
}
