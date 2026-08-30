import { Check, Column, CreateDateColumn,
  DeleteDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { GoalCategory, GoalStatus } from '@org/shared';
import { UserEntity } from './user.entity';

/** Mirrors `goals` in schema.sql. */
@Entity('goals')
@Check('CHK_goals_call_priority', '"call_priority" BETWEEN 1 AND 5')
export class GoalEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index('idx_goals_user_id')
  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: UserEntity;

  @Column({ type: 'varchar', length: 255 })
  title!: string;

  @Column({ type: 'text', nullable: true })
  description!: string | null;

  @Index('idx_goals_category')
  @Column({ type: 'enum', enum: GoalCategory, enumName: 'goal_category' })
  category!: GoalCategory;

  @Column({ name: 'target_date', type: 'date', nullable: true })
  targetDate!: string | null;

  @Column({ type: 'enum', enum: GoalStatus, enumName: 'goal_status', default: GoalStatus.ACTIVE })
  status!: GoalStatus;

  /** 1 = highest priority. Derived from `category` via GOAL_CATEGORY_PRIORITY at creation time. */
  @Column({ name: 'call_priority', type: 'int', default: 5 })
  callPriority!: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  /** Maintained by the `set_updated_at_goals` DB trigger. */
  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'NOW()', update: false })
  updatedAt!: Date;

  /** Set when the goal is archived. Excluded from finds automatically. */
  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamptz', nullable: true })
  deletedAt!: Date | null;
}
