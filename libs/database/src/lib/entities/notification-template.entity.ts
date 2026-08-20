import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, Unique } from 'typeorm';
import { NotificationChannel, NotificationType } from '@org/shared';

/** Mirrors `notification_templates` in schema.sql — admin-managed, seeded by the initial migration. */
@Entity('notification_templates')
@Unique('uq_template_type_channel', ['type', 'channel'])
export class NotificationTemplateEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'enum', enum: NotificationType, enumName: 'notif_type' })
  type!: NotificationType;

  @Column({ type: 'enum', enum: NotificationChannel, enumName: 'notif_channel' })
  channel!: NotificationChannel;

  @Column({ type: 'varchar', length: 255, nullable: true })
  title!: string | null;

  @Column({ type: 'text' })
  body!: string;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive!: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  /** Maintained by the `set_updated_at_notif_templates` DB trigger. */
  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'NOW()', update: false })
  updatedAt!: Date;
}
