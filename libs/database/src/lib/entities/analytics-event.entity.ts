import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** Mirrors `analytics_events` in schema.sql. MVP store — replace with ClickHouse later (schema.sql's own note). */
@Entity('analytics_events')
export class AnalyticsEventEntity {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id!: string;

  @Index('idx_analytics_event')
  @Column({ type: 'varchar', length: 100 })
  event!: string;

  @Index('idx_analytics_user_id')
  @Column({ name: 'user_id', type: 'uuid', nullable: true })
  userId!: string | null;

  @Column({ type: 'jsonb', default: {} })
  properties!: Record<string, unknown>;

  @Index('idx_analytics_created_at')
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
