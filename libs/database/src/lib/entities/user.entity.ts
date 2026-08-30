import { Column, CreateDateColumn, DeleteDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { UserPlan, UserRole } from '@org/shared';

/** Mirrors `users` in schema.sql — do not add columns here without a matching migration. */
@Entity('users')
export class UserEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  // Uniqueness comes from the partial indexes `uq_users_phone_active` /
  // `uq_users_email_active` (live rows only), not a column-level UNIQUE — a
  // soft-deleted account must not reserve its phone number forever.
  @Index('idx_users_phone')
  @Column({ type: 'varchar', length: 15 })
  phone!: string;

  @Index('idx_users_email')
  @Column({ type: 'varchar', length: 255, nullable: true })
  email!: string | null;

  @Column({ type: 'varchar', length: 255 })
  name!: string;

  @Column({ name: 'password_hash', type: 'varchar', length: 255, nullable: true })
  passwordHash!: string | null;

  @Index('idx_users_plan')
  @Column({ type: 'enum', enum: UserPlan, enumName: 'user_plan', default: UserPlan.FREE })
  plan!: UserPlan;

  @Column({ type: 'enum', enum: UserRole, enumName: 'user_role', default: UserRole.USER })
  role!: UserRole;

  @Column({ name: 'call_opt_in', type: 'boolean', default: false })
  callOptIn!: boolean;

  @Column({ name: 'call_opt_in_at', type: 'timestamptz', nullable: true })
  callOptInAt!: Date | null;

  @Column({ name: 'call_window_start', type: 'time', default: '07:00' })
  callWindowStart!: string;

  @Column({ name: 'call_window_end', type: 'time', default: '21:00' })
  callWindowEnd!: string;

  @Column({ name: 'max_calls_per_day', type: 'int', default: 3 })
  maxCallsPerDay!: number;

  // Push targets live in `device_tokens` (one row per device), not here.

  @Column({ name: 'whatsapp_number', type: 'varchar', length: 15, nullable: true })
  whatsappNumber!: string | null;

  @Column({ type: 'varchar', length: 50, default: 'Asia/Kolkata' })
  timezone!: string;

  @Index('idx_users_is_active')
  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive!: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  /** Maintained by the `set_updated_at_users` DB trigger, not by the application. */
  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'NOW()', update: false })
  updatedAt!: Date;

  /**
   * Set by account deletion. TypeORM excludes soft-deleted rows from every find
   * automatically; pass `withDeleted: true` to see them (admin/audit views only).
   */
  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamptz', nullable: true })
  deletedAt!: Date | null;
}
