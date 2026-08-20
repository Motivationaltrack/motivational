import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { CallStatus } from '@org/shared';
import { HabitEntity } from './habit.entity';
import { UserEntity } from './user.entity';

/** Mirrors `call_logs` in schema.sql. `provider` is a free-text column (not a PG enum) — see
 * docs/ARCHITECTURE_AUDIT.md §3 item 5: intentionally loose to allow a second CallProvider later
 * without a migration. */
@Entity('call_logs')
export class CallLogEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index('idx_call_logs_user_id')
  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: UserEntity;

  @Index('idx_call_logs_habit_id')
  @Column({ name: 'habit_id', type: 'uuid' })
  habitId!: string;

  @ManyToOne(() => HabitEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'habit_id' })
  habit?: HabitEntity;

  @Column({ type: 'varchar', length: 50, default: 'exotel' })
  provider!: string;

  @Index('idx_call_logs_call_sid')
  @Column({ name: 'call_sid', type: 'varchar', length: 100, nullable: true })
  callSid!: string | null;

  @Index('idx_call_logs_status')
  @Column({ type: 'enum', enum: CallStatus, enumName: 'call_status', default: CallStatus.INITIATED })
  status!: CallStatus;

  @Column({ name: 'duration_secs', type: 'int', default: 0 })
  durationSecs!: number;

  @Column({ name: 'fallback_sent', type: 'boolean', default: false })
  fallbackSent!: boolean;

  @Column({ name: 'triggered_at', type: 'timestamptz', default: () => 'NOW()' })
  triggeredAt!: Date;

  @Column({ name: 'answered_at', type: 'timestamptz', nullable: true })
  answeredAt!: Date | null;

  @Column({ name: 'ended_at', type: 'timestamptz', nullable: true })
  endedAt!: Date | null;
}
