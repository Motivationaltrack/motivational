import { Check, Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

/** Runtime toggles managed from the admin app. */
@Entity('feature_flags')
@Check('CHK_feature_flags_rollout', '"rollout_percentage" BETWEEN 0 AND 100')
export class FeatureFlagEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  /** Stable lookup key, e.g. `call_engine.enabled`. */
  @Column({ type: 'varchar', length: 100, unique: true })
  key!: string;

  @Column({ type: 'text', nullable: true })
  description!: string | null;

  @Column({ name: 'is_enabled', type: 'boolean', default: false })
  isEnabled!: boolean;

  /**
   * Percentage rollout for a flag that is enabled. 0 with `isEnabled` true means
   * on for nobody — the bucketing is by user id, so a given user's answer is
   * stable across calls rather than flickering per request.
   */
  @Column({ name: 'rollout_percentage', type: 'int', default: 0 })
  rolloutPercentage!: number;

  @Column({ type: 'jsonb', default: () => "'{}'" })
  metadata!: Record<string, unknown>;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  /** Maintained by the `set_updated_at_feature_flags` DB trigger. */
  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'NOW()', update: false })
  updatedAt!: Date;
}
