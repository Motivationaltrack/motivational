import { Injectable } from '@nestjs/common';
import {
  GOAL_CATEGORY_PRIORITY,
  GoalCategory,
  MotivationDecision,
  MotivationDecisionContext,
  MotivationEngine,
  MotivationTone,
  RecommendedChannel,
} from '@org/shared';

/** Priority at or above which a category is treated as high-stakes. */
const HIGH_STAKES_PRIORITY = 2;

/** A streak worth naming in the message — below this it is not yet motivating. */
const NOTABLE_STREAK = 3;

/**
 * Deterministic motivation engine.
 *
 * Chooses *what to say and how* — never *whether it is allowed*. Its
 * `recommendedChannel` is a request that `evaluatePolicy` may downgrade or
 * refuse outright; nothing here can authorize an intervention. That separation
 * is what lets an AI-backed engine be swapped in later without widening what
 * the platform is permitted to do.
 *
 * The tone rules follow the product's position: firm about the commitment, and
 * never shaming about the person. Messages name the behaviour and the next
 * action, not the failure.
 */
@Injectable()
export class RuleBasedMotivationEngine implements MotivationEngine {
  decide(context: MotivationDecisionContext): MotivationDecision {
    const priority = GOAL_CATEGORY_PRIORITY[context.goalCategory];
    const highStakes = priority <= HIGH_STAKES_PRIORITY;
    const reasonCodes: string[] = [`priority_${priority}`];

    const tone = this.chooseTone(context, highStakes, reasonCodes);
    const recommendedChannel = this.chooseChannel(context, highStakes, reasonCodes);

    return {
      message: this.composeMessage(context, tone),
      tone,
      recommendedChannel,
      confidence: this.confidenceFor(context),
      reasonCodes,
    };
  }

  /**
   * Escalates with what is actually at stake: a long streak about to break, or
   * repeated misses on a high-stakes goal. A first miss is met with support,
   * not urgency — treating every lapse as a crisis makes the urgent ones
   * meaningless.
   */
  private chooseTone(
    context: MotivationDecisionContext,
    highStakes: boolean,
    reasonCodes: string[],
  ): MotivationTone {
    if (context.currentStreak >= NOTABLE_STREAK) {
      reasonCodes.push('streak_at_risk');
      return highStakes ? 'urgent' : 'firm';
    }

    if (context.missedCount >= 3) {
      reasonCodes.push('repeated_misses');
      return highStakes ? 'urgent' : 'firm';
    }

    if (context.missedCount >= 2) {
      reasonCodes.push('second_miss');
      return 'firm';
    }

    reasonCodes.push('first_miss');
    return context.currentStreak > 0 ? 'encouraging' : 'supportive';
  }

  /**
   * A call is only ever *recommended* for the situations that warrant the most
   * intrusive channel. Everything else asks for a push, and the policy gate has
   * the final say either way.
   */
  private chooseChannel(
    context: MotivationDecisionContext,
    highStakes: boolean,
    reasonCodes: string[],
  ): RecommendedChannel {
    // Repeatedly ignoring a high-stakes commitment is the case calls exist for.
    if (highStakes && context.missedCount >= 2) {
      reasonCodes.push('escalate_to_call');
      return 'call';
    }

    // A long streak about to break is worth more than a notification, but only
    // once the lighter channels have already been tried today.
    if (context.currentStreak >= 7 && context.recentInterventionCount >= 1) {
      reasonCodes.push('long_streak_escalation');
      return 'call';
    }

    if (highStakes || context.currentStreak >= NOTABLE_STREAK) {
      reasonCodes.push('prefer_whatsapp');
      return 'whatsapp';
    }

    reasonCodes.push('default_push');
    return 'push';
  }

  /**
   * How well the inputs support this decision. Low where there is little
   * history to reason from, so a downstream consumer can tell a well-founded
   * escalation from a guess.
   */
  private confidenceFor(context: MotivationDecisionContext): number {
    const history = context.missedCount + context.currentStreak;

    if (history === 0) return 0.4;
    if (history < 3) return 0.6;
    if (history < 7) return 0.8;
    return 0.9;
  }

  /**
   * Names the commitment and the next action. Never characterises the user —
   * "the run is still there" rather than "you failed again".
   */
  private composeMessage(
    context: MotivationDecisionContext,
    tone: MotivationTone,
  ): string {
    const streak = context.currentStreak;

    switch (tone) {
      case 'urgent':
        return streak >= NOTABLE_STREAK
          ? `Your ${streak}-day run is still standing. Finishing today keeps it that way.`
          : 'This one matters more than most. A few minutes now still counts.';

      case 'firm':
        return streak >= NOTABLE_STREAK
          ? `${streak} days built up. Today is the one that decides whether it holds.`
          : 'You committed to this one. There is still time to do it today.';

      case 'encouraging':
        return `You are ${streak} ${streak === 1 ? 'day' : 'days'} in. Keep it going today.`;

      case 'supportive':
      default:
        return 'Today got away from you. Pick it back up — the goal is still there.';
    }
  }

  /** Convenience for callers that only have the priority number to hand. */
  static isHighStakes(category: GoalCategory): boolean {
    return GOAL_CATEGORY_PRIORITY[category] <= HIGH_STAKES_PRIORITY;
  }
}
