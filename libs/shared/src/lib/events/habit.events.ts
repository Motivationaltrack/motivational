export const HABIT_MISSED_ROUTING_KEY = 'habit.missed';
export const HABIT_COMPLETED_ROUTING_KEY = 'habit.completed';

/** Published once by scheduler-service when a scheduled habit's deadline passes uncompleted. */
export interface HabitMissedEvent {
  userId: string;
  habitId: string;
  goalId: string;
  /** 1 (highest) .. 5 (lowest), copied from `goals.call_priority` at publish time. */
  priority: number;
  scheduledTime: string;
  missedAt: string;
}

/** Published by habit-service when a user marks a habit done for a scheduled date. */
export interface HabitCompletedEvent {
  userId: string;
  habitId: string;
  goalId: string;
  scheduledDate: string;
  completedAt: string;
  currentStreak: number;
}
