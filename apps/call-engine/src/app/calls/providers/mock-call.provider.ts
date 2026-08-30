import { Injectable } from '@nestjs/common';
import { AppLoggerService } from '@org/logger';
import {
  CallProvider,
  CallStatus,
  PlaceCallParams,
  PlaceCallResult,
} from '@org/shared';

/**
 * Local-development call provider.
 *
 * Places no call. It records what *would* have been dialled and returns a
 * clearly-marked `mock-call-…` identifier, so the entire path — eligibility,
 * rate limits, `call_logs`, status webhooks, fallback — is exercisable without
 * a telephony account, and a mocked call is unmistakable in the database.
 *
 * Returns `INITIATED`, never `ANSWERED`: a call this process did not place
 * cannot be known to have been answered, and reporting otherwise would make
 * every downstream metric a lie. A real answered state only ever arrives via
 * the provider's status webhook.
 */
@Injectable()
export class MockCallProvider implements CallProvider {
  readonly providerName = 'mock';

  constructor(private readonly logger: AppLoggerService) {
    this.logger.setContext(MockCallProvider.name);
  }

  async placeCall(params: PlaceCallParams): Promise<PlaceCallResult> {
    const providerCallId = `mock-call-${crypto.randomUUID()}`;

    this.logger.log('[MOCK call] no call was placed', {
      userId: params.userId,
      habitId: params.habitId,
      // The number is personal data; only its shape is recorded.
      phoneLength: params.phone.length,
      scriptPreview: params.script?.slice(0, 80),
      providerCallId,
    });

    return { providerCallId, status: CallStatus.INITIATED };
  }
}
