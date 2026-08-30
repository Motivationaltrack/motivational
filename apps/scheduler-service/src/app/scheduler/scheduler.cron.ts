import { Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { AppLoggerService } from '@org/logger';
import { RedisService } from '@org/redis';
import { SchedulerService, SweepResult } from './scheduler.service';

/** Key held for the duration of one tick, so instances do not duplicate a sweep. */
const TICK_LOCK_KEY = 'lock:scheduler:tick';

/**
 * Slightly shorter than the tick interval. The lock is released by expiry
 * rather than by an explicit delete: a delete could remove a lock this instance
 * no longer owns (if its sweep overran), which would let two instances sweep at
 * once. Expiry cannot make that mistake.
 */
const TICK_LOCK_TTL_SECONDS = 55;

@Injectable()
export class SchedulerCron {
  constructor(
    private readonly scheduler: SchedulerService,
    private readonly redis: RedisService,
    private readonly logger: AppLoggerService,
  ) {
    this.logger.setContext(SchedulerCron.name);
  }

  /**
   * Runs every minute.
   *
   * A minute is fine-grained enough that a deadline is detected promptly, and
   * coarse enough that the sweep is cheap. Correctness does not depend on the
   * interval: the DB claim in `SchedulerService` makes a missed tick recoverable
   * on the next one, and a duplicate tick harmless.
   */
  @Cron(CronExpression.EVERY_MINUTE, { name: 'habit-deadline-sweep' })
  async tick(): Promise<SweepResult | null> {
    const acquired = await this.acquireLock();

    if (!acquired) {
      // Another instance is sweeping. Not an error — this is the lock working.
      this.logger.log('Tick skipped; another instance holds the sweep lock');
      return null;
    }

    try {
      return await this.scheduler.sweep();
    } catch (err) {
      // Never let a failed sweep kill the cron: the next tick must still run.
      this.logger.error('Sweep failed', (err as Error).stack);
      return null;
    }
  }

  private async acquireLock(): Promise<boolean> {
    try {
      return await this.redis.setIfNotExists(TICK_LOCK_KEY, TICK_LOCK_TTL_SECONDS);
    } catch (err) {
      // Redis unreachable. Skip rather than sweep unlocked: with the DB claim in
      // place a duplicate sweep is harmless, but skipping keeps behaviour
      // predictable and the next tick will retry.
      this.logger.error(
        'Could not acquire the sweep lock; skipping this tick',
        (err as Error).stack,
      );
      return false;
    }
  }
}
