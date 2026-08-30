import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AppLoggerService, getCurrentRequestId } from '@org/logger';
import { AuditActorType } from '@org/shared';
import { AuditLogEntity } from '../entities/audit-log.entity';

export interface AuditEntryInput {
  actorType: AuditActorType;
  actorId?: string | null;
  /** Dotted action name, e.g. `user.deleted`. Use the constants in `AuditAction`. */
  action: string;
  entityType?: string;
  entityId?: string;
  /** Never put secrets, tokens or OTP values in here. */
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
  userAgent?: string | null;
}

/** Canonical action names, so the same event isn't recorded under two spellings. */
export const AuditAction = {
  USER_REGISTERED: 'user.registered',
  USER_LOGGED_IN: 'user.logged_in',
  USER_LOGGED_OUT: 'user.logged_out',
  USER_UPDATED: 'user.updated',
  USER_DELETED: 'user.deleted',
  USER_REACTIVATED: 'user.reactivated',
  CALL_CONSENT_GRANTED: 'call.consent.granted',
  CALL_CONSENT_REVOKED: 'call.consent.revoked',
  DEVICE_TOKEN_REGISTERED: 'device_token.registered',
  DEVICE_TOKEN_REMOVED: 'device_token.removed',
  ADMIN_LOGGED_IN: 'admin.logged_in',
  ADMIN_LOGGED_OUT: 'admin.logged_out',
  ADMIN_LOGIN_FAILED: 'admin.login_failed',
} as const;

/**
 * Append-only audit trail. Writes are best-effort by design: an audit failure
 * must not roll back or block the action the user asked for, so failures are
 * logged loudly and swallowed rather than thrown. If an action needs a
 * guaranteed trail, write the audit row inside that action's own transaction
 * with `withTransaction` instead of calling `record`.
 */
@Injectable()
export class AuditService {
  constructor(
    @InjectRepository(AuditLogEntity) private readonly auditLogs: Repository<AuditLogEntity>,
    private readonly logger: AppLoggerService,
  ) {
    this.logger.setContext(AuditService.name);
  }

  async record(entry: AuditEntryInput): Promise<void> {
    try {
      await this.auditLogs.save(this.toRow(this.auditLogs, entry));
    } catch (err) {
      this.logger.error(`Failed to write audit entry "${entry.action}"`, (err as Error).stack, {
        action: entry.action,
        actorId: entry.actorId,
      });
    }
  }

  /**
   * Same row, but written through a caller-supplied repository (i.e. an active
   * transaction's manager) so the trail commits or rolls back with the action.
   * Errors propagate here — that is the point of using it.
   */
  async recordWith(repository: Repository<AuditLogEntity>, entry: AuditEntryInput): Promise<void> {
    await repository.save(this.toRow(repository, entry));
  }

  private toRow(repository: Repository<AuditLogEntity>, entry: AuditEntryInput): AuditLogEntity {
    return repository.create({
      actorType: entry.actorType,
      actorId: entry.actorId ?? null,
      action: entry.action,
      entityType: entry.entityType ?? null,
      entityId: entry.entityId ?? null,
      metadata: entry.metadata ?? {},
      ipAddress: entry.ipAddress ?? null,
      userAgent: entry.userAgent ?? null,
      correlationId: getCurrentRequestId() ?? null,
    });
  }
}
