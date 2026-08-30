import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { DevicePlatform } from '@org/shared';
import { UserEntity } from './user.entity';

/**
 * One row per device install. Replaces the single `users.fcm_token` column, which
 * could not express a user with a phone and a tablet, or removing one device's
 * token on logout without silencing the others.
 */
@Entity('device_tokens')
export class DeviceTokenEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index('idx_device_tokens_user_id')
  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: UserEntity;

  /** The provider-issued push token. Unique: re-registering updates, never duplicates. */
  @Column({ type: 'text', unique: true })
  token!: string;

  @Column({ type: 'enum', enum: DevicePlatform, enumName: 'device_platform' })
  platform!: DevicePlatform;

  /** Client-supplied stable device identifier, when the app can provide one. */
  @Column({ name: 'device_id', type: 'varchar', length: 255, nullable: true })
  deviceId!: string | null;

  /**
   * Deactivated rather than deleted when the provider reports the token invalid,
   * so a device that unregisters can be distinguished from one that never existed.
   */
  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive!: boolean;

  @Column({ name: 'last_used_at', type: 'timestamptz', nullable: true })
  lastUsedAt!: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  /** Maintained by the `set_updated_at_device_tokens` DB trigger. */
  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'NOW()', update: false })
  updatedAt!: Date;
}
