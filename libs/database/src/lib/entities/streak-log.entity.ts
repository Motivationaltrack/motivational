import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { HabitEntity } from './habit.entity';
import { UserEntity } from './user.entity';

/**
 * One row per streak span.
 *
 * `habits.current_streak` holds only the present value, so breaking a streak
 * erases the fact that it ever existed. The accountability engine and analytics
 * both need that history — "you had a 12-day streak before this" is the whole
 * point of the intervention message. The open span (end_date IS NULL) is the
 * running streak; a partial unique index guarantees at most one per habit.
 */
@Entity('streak_logs')
export class StreakLogEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index('idx_streak_logs_habit_id')
  @Column({ name: 'habit_id', type: 'uuid' })
  habitId!: string;

  @ManyToOne(() => HabitEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'habit_id' })
  habit?: HabitEntity;

  @Index('idx_streak_logs_user_id')
  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: UserEntity;

  @Column({ name: 'start_date', type: 'date' })
  startDate!: string;

  /** Null while the streak is still running. */
  @Column({ name: 'end_date', type: 'date', nullable: true })
  endDate!: string | null;

  @Column({ type: 'int', default: 1 })
  length!: number;

  /** Set when the streak breaks, distinguishing "still going" from "ended". */
  @Column({ name: 'broken_at', type: 'timestamptz', nullable: true })
  brokenAt!: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  /** Maintained by the `set_updated_at_streak_logs` DB trigger. */
  @Column({
    name: 'updated_at',
    type: 'timestamptz',
    default: () => 'NOW()',
    update: false,
  })
  updatedAt!: Date;
}
