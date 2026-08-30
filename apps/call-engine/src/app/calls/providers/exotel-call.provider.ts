import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppLoggerService } from '@org/logger';
import {
  CallProvider,
  CallStatus,
  PlaceCallParams,
  PlaceCallResult,
} from '@org/shared';

/** Exotel's call states, mapped onto ours. */
const EXOTEL_STATUS: Record<string, CallStatus> = {
  queued: CallStatus.INITIATED,
  ringing: CallStatus.INITIATED,
  'in-progress': CallStatus.ANSWERED,
  completed: CallStatus.ANSWERED,
  failed: CallStatus.FAILED,
  busy: CallStatus.BUSY,
  'no-answer': CallStatus.MISSED,
};

/**
 * Exotel adapter.
 *
 * **Status: implemented but never verified against Exotel.** No Exotel account
 * was available in this environment, so `MockCallProvider` is what the platform
 * actually runs with. The request below follows Exotel's documented
 * `Calls/connect` form-encoded API, but it has not exchanged a byte with them
 * and must not be treated as working until someone runs it with real
 * credentials.
 *
 * Requires `EXOTEL_SID`, `EXOTEL_API_KEY`, `EXOTEL_API_TOKEN` and
 * `EXOTEL_CALLER_ID`. `isConfigured()` decides whether this or the mock is
 * wired in — see `calls.module.ts`.
 */
@Injectable()
export class ExotelCallProvider implements CallProvider {
  readonly providerName = 'exotel';

  constructor(
    private readonly config: ConfigService,
    private readonly logger: AppLoggerService,
  ) {
    this.logger.setContext(ExotelCallProvider.name);
  }

  /** True only when every credential is present and not a placeholder. */
  static isConfigured(config: ConfigService): boolean {
    return [
      'EXOTEL_SID',
      'EXOTEL_API_KEY',
      'EXOTEL_API_TOKEN',
      'EXOTEL_CALLER_ID',
    ].every((key) => {
      const value = config.get<string>(key);
      return (
        typeof value === 'string' &&
        value.length > 0 &&
        // `.env.example` ships placeholders; treat them as absent rather than
        // letting the service believe it can place calls.
        !value.startsWith('your-') &&
        !value.includes('changeme')
      );
    });
  }

  /** Maps a provider status string onto ours, defaulting to FAILED. */
  static mapStatus(providerStatus: string): CallStatus {
    return EXOTEL_STATUS[providerStatus?.toLowerCase()] ?? CallStatus.FAILED;
  }

  async placeCall(params: PlaceCallParams): Promise<PlaceCallResult> {
    const sid = this.config.getOrThrow<string>('EXOTEL_SID');
    const key = this.config.getOrThrow<string>('EXOTEL_API_KEY');
    const token = this.config.getOrThrow<string>('EXOTEL_API_TOKEN');
    const callerId = this.config.getOrThrow<string>('EXOTEL_CALLER_ID');

    const auth = Buffer.from(`${key}:${token}`).toString('base64');
    const body = new URLSearchParams({
      From: params.phone,
      CallerId: callerId,
      // Exotel connects the user to a flow/applet rather than synthesising
      // speech inline; the script is selected by the configured app id.
      Url: this.config.getOrThrow<string>('EXOTEL_FLOW_URL'),
      CallType: 'trans',
    });

    try {
      const response = await fetch(
        `https://api.exotel.com/v1/Accounts/${sid}/Calls/connect.json`,
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${auth}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body,
          signal: AbortSignal.timeout(15_000),
        },
      );

      if (!response.ok) {
        const detail = await response.text();
        this.logger.error('Exotel rejected the call', undefined, {
          status: response.status,
          detail: detail.slice(0, 200),
        });
        return { providerCallId: '', status: CallStatus.FAILED };
      }

      const payload = (await response.json()) as {
        Call?: { Sid?: string; Status?: string };
      };

      return {
        providerCallId: payload.Call?.Sid ?? '',
        status: ExotelCallProvider.mapStatus(payload.Call?.Status ?? 'queued'),
      };
    } catch (err) {
      // A provider outage surfaces as a failed call the worker can fall back
      // from, never as an exception that kills the consumer.
      this.logger.error('Exotel request failed', (err as Error).stack);
      return { providerCallId: '', status: CallStatus.FAILED };
    }
  }
}
