import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { AuditActorType } from '@org/shared';

/**
 * Append-only record of who changed what. Never updated or deleted — a row that
 * can be altered is not an audit trail. Written by `AuditService` (@org/shared)
 * on security-relevant actions: auth events, permission changes, account
 * deletion, admin mutations, consent changes.
 */
@Entity('audit_logs')
export class AuditLogEntity {
  @PrimaryGeneratedColumn('increment', { type: 'bigint' })
  id!: string;

  @Column({ name: 'actor_type', type: 'enum', enum: AuditActorType, enumName: 'audit_actor_type' })
  actorType!: AuditActorType;

  /**
   * No foreign key by design: the actor may be a `users` row, an `admin_users`
   * row, or absent entirely for system actions, and the trail must survive the
   * actor being deleted.
   */
  @Index('idx_audit_actor')
  @Column({ name: 'actor_id', type: 'uuid', nullable: true })
  actorId!: string | null;

  /** Dotted action name, e.g. `user.deleted`, `admin.login`, `call.consent.revoked`. */
  @Index('idx_audit_action')
  @Column({ type: 'varchar', length: 100 })
  action!: string;

  @Column({ name: 'entity_type', type: 'varchar', length: 50, nullable: true })
  entityType!: string | null;

  @Column({ name: 'entity_id', type: 'varchar', length: 64, nullable: true })
  entityId!: string | null;

  /** Action-specific context. Must never contain secrets, tokens, or OTP values. */
  @Column({ type: 'jsonb', default: () => "'{}'" })
  metadata!: Record<string, unknown>;

  @Column({ name: 'ip_address', type: 'inet', nullable: true })
  ipAddress!: string | null;

  @Column({ name: 'user_agent', type: 'text', nullable: true })
  userAgent!: string | null;

  /** Ties the entry back to the request's log lines. */
  @Column({ name: 'correlation_id', type: 'varchar', length: 64, nullable: true })
  correlationId!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
