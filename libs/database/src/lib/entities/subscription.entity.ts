import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { BillingCycle, PaymentProvider, SubscriptionPlan, SubscriptionStatus } from '@org/shared';
import { UserEntity } from './user.entity';

/** Mirrors `subscriptions` in schema.sql. */
@Entity('subscriptions')
export class SubscriptionEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index('idx_subs_user_id')
  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: UserEntity;

  @Column({ type: 'enum', enum: SubscriptionPlan, enumName: 'sub_plan' })
  plan!: SubscriptionPlan;

  @Column({ type: 'enum', enum: SubscriptionStatus, enumName: 'sub_status', default: SubscriptionStatus.ACTIVE })
  status!: SubscriptionStatus;

  @Column({ name: 'payment_provider', type: 'enum', enum: PaymentProvider, enumName: 'payment_provider' })
  paymentProvider!: PaymentProvider;

  @Column({ name: 'provider_subscription_id', type: 'varchar', length: 200, nullable: true })
  providerSubscriptionId!: string | null;

  @Column({ name: 'amount_paise', type: 'int' })
  amountPaise!: number;

  @Column({ name: 'billing_cycle', type: 'enum', enum: BillingCycle, enumName: 'billing_cycle' })
  billingCycle!: BillingCycle;

  @Column({ name: 'starts_at', type: 'timestamptz' })
  startsAt!: Date;

  @Index('idx_subs_ends_at')
  @Column({ name: 'ends_at', type: 'timestamptz' })
  endsAt!: Date;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  /** Maintained by the `set_updated_at_subscriptions` DB trigger. */
  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'NOW()', update: false })
  updatedAt!: Date;
}
