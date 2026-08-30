import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, Unique } from 'typeorm';
import { ActivityStatus } from '@org/shared';
import { HabitEntity } from './habit.entity';
import { UserEntity } from './user.entity';

/**
 * Mirrors `activity_logs` in schema.sql. `UNIQUE(habit_id, scheduled_date)` is the DB-level
 * guarantee behind "one log per habit per day" — the idempotency primitive Phase 4/5 rely on.
 */
@Entity('activity_logs')
@Unique('uq_activity_habit_date', ['habitId', 'scheduledDate'])
export class ActivityLogEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index('idx_activity_habit_id')
  @Column({ name: 'habit_id', type: 'uuid' })
  habitId!: string;

  @ManyToOne(() => HabitEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'habit_id' })
  habit?: HabitEntity;

  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: UserEntity;

  @Column({ type: 'enum', enum: ActivityStatus, enumName: 'activity_status' })
  status!: ActivityStatus;

  @Index('idx_activity_date')
  @Column({ name: 'scheduled_date', type: 'date' })
  scheduledDate!: string;

  @Column({ name: 'completed_at', type: 'timestamptz', nullable: true })
  completedAt!: Date | null;

  @Column({ type: 'text', nullable: true })
  notes!: string | null;

  /**
   * How the completion felt, 1 (worst) to 5 (best); null when not recorded.
   * An ordinal smallint rather than an enum so `AVG(mood)` and trend charts stay
   * straightforward — enforced by `chk_activity_mood`.
   */
  @Column({ type: 'smallint', nullable: true })
  mood!: number | null;

  /** Evidence of completion, for habits where proof is expected. */
  @Column({ name: 'proof_url', type: 'text', nullable: true })
  proofUrl!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
