import { Column, CreateDateColumn,
  DeleteDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { HabitFrequency } from '@org/shared';
import { GoalEntity } from './goal.entity';
import { UserEntity } from './user.entity';

/** Mirrors `habits` in schema.sql. */
@Entity('habits')
export class HabitEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index('idx_habits_goal_id')
  @Column({ name: 'goal_id', type: 'uuid' })
  goalId!: string;

  @ManyToOne(() => GoalEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'goal_id' })
  goal?: GoalEntity;

  @Index('idx_habits_user_id')
  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: UserEntity;

  @Column({ type: 'varchar', length: 255 })
  title!: string;

  @Column({ type: 'text', nullable: true })
  description!: string | null;

  @Column({ type: 'enum', enum: HabitFrequency, enumName: 'habit_frequency', default: HabitFrequency.DAILY })
  frequency!: HabitFrequency;

  /** 0=Sun..6=Sat. Required (non-empty) iff frequency = 'custom' — enforced at the service layer. */
  @Column({ name: 'custom_days', type: 'int', array: true, nullable: true })
  customDays!: number[] | null;

  @Index('idx_habits_scheduled_time')
  @Column({ name: 'scheduled_time', type: 'time' })
  scheduledTime!: string;

  @Column({ name: 'reminder_offset_mins', type: 'int', default: 30 })
  reminderOffsetMins!: number;

  @Column({ name: 'current_streak', type: 'int', default: 0 })
  currentStreak!: number;

  @Column({ name: 'longest_streak', type: 'int', default: 0 })
  longestStreak!: number;

  @Column({ name: 'total_completions', type: 'int', default: 0 })
  totalCompletions!: number;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive!: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  /** Maintained by the `set_updated_at_habits` DB trigger. */
  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'NOW()', update: false })
  updatedAt!: Date;

  /** Set when the habit is archived. Excluded from finds automatically. */
  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamptz', nullable: true })
  deletedAt!: Date | null;
}
