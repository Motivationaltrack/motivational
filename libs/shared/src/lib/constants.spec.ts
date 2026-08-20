import { GoalCategory } from './enums';
import { GOAL_CATEGORY_PRIORITY, MAX_CALL_PRIORITY, MIN_CALL_PRIORITY } from './constants';

describe('GOAL_CATEGORY_PRIORITY', () => {
  it('covers every GoalCategory exactly once', () => {
    const categories = Object.values(GoalCategory);
    const mappedCategories = Object.keys(GOAL_CATEGORY_PRIORITY);
    expect(mappedCategories.sort()).toEqual([...categories].sort());
  });

  it('assigns every priority within the DB CHECK(call_priority BETWEEN 1 AND 5) range', () => {
    for (const priority of Object.values(GOAL_CATEGORY_PRIORITY)) {
      expect(priority).toBeGreaterThanOrEqual(MIN_CALL_PRIORITY);
      expect(priority).toBeLessThanOrEqual(MAX_CALL_PRIORITY);
    }
  });

  it('uses a distinct priority per category (no ties) matching the documented order', () => {
    const priorities = Object.values(GOAL_CATEGORY_PRIORITY);
    expect(new Set(priorities).size).toBe(priorities.length);

    expect(GOAL_CATEGORY_PRIORITY[GoalCategory.ADDICTION]).toBeLessThan(GOAL_CATEGORY_PRIORITY[GoalCategory.EXAM]);
    expect(GOAL_CATEGORY_PRIORITY[GoalCategory.EXAM]).toBeLessThan(GOAL_CATEGORY_PRIORITY[GoalCategory.SPORTS]);
    expect(GOAL_CATEGORY_PRIORITY[GoalCategory.SPORTS]).toBeLessThan(GOAL_CATEGORY_PRIORITY[GoalCategory.FITNESS]);
    expect(GOAL_CATEGORY_PRIORITY[GoalCategory.FITNESS]).toBeLessThan(GOAL_CATEGORY_PRIORITY[GoalCategory.HABIT]);
  });
});
