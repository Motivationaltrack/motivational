import { GoalStatus } from '@org/shared';

/**
 * Which status a goal may move to from each state.
 *
 * Centralized as data rather than scattered `if` statements so the rules are
 * readable in one place and testable directly.
 *
 * `COMPLETED` is terminal by design: completing a goal is the outcome the whole
 * product is built around, and re-opening one would silently corrupt completion
 * rate and streak analytics. `ABANDONED` is *not* terminal — a user returning
 * to a goal they gave up on is a case worth supporting, and it distorts nothing.
 */
export const GOAL_STATUS_TRANSITIONS: Record<GoalStatus, readonly GoalStatus[]> = {
  [GoalStatus.ACTIVE]: [GoalStatus.PAUSED, GoalStatus.COMPLETED, GoalStatus.ABANDONED],
  [GoalStatus.PAUSED]: [GoalStatus.ACTIVE, GoalStatus.COMPLETED, GoalStatus.ABANDONED],
  [GoalStatus.COMPLETED]: [],
  [GoalStatus.ABANDONED]: [GoalStatus.ACTIVE],
};

export function canTransition(from: GoalStatus, to: GoalStatus): boolean {
  return GOAL_STATUS_TRANSITIONS[from].includes(to);
}
