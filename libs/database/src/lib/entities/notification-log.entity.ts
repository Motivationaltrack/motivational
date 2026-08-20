import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { NotificationChannel, NotificationStatus, NotificationType } from '@org/shared';
import { HabitEntity } from './habit.entity';
import { UserEntity } from './user.entity';

/** Mirrors `notification_logs` in schema.sql. */
@Entity('notification_logs')
export class NotificationLogEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index('idx_notif_user_id')
  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: UserEntity;

  @Column({ name: 'habit_id', type: 'uuid', nullable: true })
  habitId!: string | null;

  @ManyToOne(() => HabitEntity, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'habit_id' })
  habit?: HabitEntity | null;

  @Index('idx_notif_channel')
  @Column({ type: 'enum', enum: NotificationChannel, enumName: 'notif_channel' })
  channel!: NotificationChannel;

  @Column({ type: 'enum', enum: NotificationType, enumName: 'notif_type' })
  type!: NotificationType;

  @Column({ type: 'varchar', length: 255, nullable: true })
  title!: string | null;

  @Column({ type: 'text' })
  body!: string;

  @Index('idx_notif_status')
  @Column({ type: 'enum', enum: NotificationStatus, enumName: 'notif_status', default: NotificationStatus.SENT })
  status!: NotificationStatus;

  @Column({ name: 'provider_message_id', type: 'varchar', length: 200, nullable: true })
  providerMessageId!: string | null;

  @Column({ name: 'sent_at', type: 'timestamptz', default: () => 'NOW()' })
  sentAt!: Date;

  @Column({ name: 'read_at', type: 'timestamptz', nullable: true })
  readAt!: Date | null;
}
