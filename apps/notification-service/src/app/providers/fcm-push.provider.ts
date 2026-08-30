import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppLoggerService } from '@org/logger';
import {
  NotificationChannel,
  NotificationProvider,
  NotificationStatus,
  SendNotificationParams,
  SendNotificationResult,
} from '@org/shared';

/**
 * Firebase Cloud Messaging adapter.
 *
 * **Status: implemented but never verified against Google.** No FCM service
 * account was available in this environment, so `MockPushProvider` is what the
 * platform actually runs with. The request shape below follows the FCM HTTP v1
 * contract, but it has not exchanged a byte with Google and must not be treated
 * as working until someone runs it with real credentials.
 *
 * Requires `FCM_PROJECT_ID`, `FCM_CLIENT_EMAIL` and `FCM_PRIVATE_KEY`.
 * `isConfigured()` is what decides whether this provider or the mock is wired
 * in — see `providers.module.ts`.
 */
@Injectable()
export class FcmPushProvider implements NotificationProvider {
  readonly channel = NotificationChannel.PUSH;

  constructor(
    private readonly config: ConfigService,
    private readonly logger: AppLoggerService,
  ) {
    this.logger.setContext(FcmPushProvider.name);
  }

  /** True only when every credential FCM needs is present and non-placeholder. */
  static isConfigured(config: ConfigService): boolean {
    return ['FCM_PROJECT_ID', 'FCM_CLIENT_EMAIL', 'FCM_PRIVATE_KEY'].every(
      (key) => {
        const value = config.get<string>(key);
        return (
          typeof value === 'string' &&
          value.length > 0 &&
          // `.env.example` ships placeholders; treat them as absent rather than
          // letting the service start up believing it can deliver push.
          !value.startsWith('your-') &&
          !value.includes('changeme')
        );
      },
    );
  }

  async send(params: SendNotificationParams): Promise<SendNotificationResult> {
    const projectId = this.config.getOrThrow<string>('FCM_PROJECT_ID');

    try {
      const accessToken = await this.getAccessToken();

      const response = await fetch(
        `https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            message: {
              token: params.recipient,
              notification: { title: params.title ?? '', body: params.body },
              data: this.stringifyData(params.metadata),
            },
          }),
          signal: AbortSignal.timeout(10_000),
        },
      );

      if (!response.ok) {
        const detail = await response.text();
        this.logger.error('FCM rejected the message', undefined, {
          status: response.status,
          // Truncated: provider errors can echo the payload back.
          detail: detail.slice(0, 200),
        });
        return { status: NotificationStatus.FAILED };
      }

      const body = (await response.json()) as { name?: string };
      return {
        providerMessageId: body.name,
        status: NotificationStatus.SENT,
      };
    } catch (err) {
      // A provider outage must surface as a failed delivery the worker can
      // retry, never as an exception that kills the consumer.
      this.logger.error('FCM request failed', (err as Error).stack);
      return { status: NotificationStatus.FAILED };
    }
  }

  /**
   * Exchanges the service-account key for an OAuth access token.
   *
   * Deliberately unimplemented rather than faked: signing a JWT assertion
   * correctly needs the real key, and a stub that returned a plausible-looking
   * token would make this provider *appear* to work while silently failing
   * every send. Throwing here means a misconfigured deployment fails loudly at
   * the first send instead of quietly dropping every notification.
   */
  private async getAccessToken(): Promise<string> {
    throw new Error(
      'FcmPushProvider: OAuth token exchange is not implemented. ' +
        'Supply FCM credentials and implement getAccessToken() (or swap in ' +
        'firebase-admin) before enabling this provider in production.',
    );
  }

  /** FCM's `data` map accepts strings only. */
  private stringifyData(
    metadata: Record<string, unknown> | undefined,
  ): Record<string, string> {
    if (!metadata) return {};

    return Object.fromEntries(
      Object.entries(metadata).map(([key, value]) => [key, String(value)]),
    );
  }
}
