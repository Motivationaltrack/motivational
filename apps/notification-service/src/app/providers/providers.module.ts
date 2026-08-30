import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AppLoggerService, LoggerModule } from '@org/logger';
import type { NotificationProvider } from '@org/shared';
import { NOTIFICATION_PROVIDERS } from '@org/shared';
import { FcmPushProvider } from './fcm-push.provider';
import {
  MockEmailProvider,
  MockPushProvider,
  MockSmsProvider,
  MockWhatsappProvider,
} from './mock.providers';

/**
 * Decides which implementation backs each channel.
 *
 * This is the only place that knows whether a real vendor adapter or a mock is
 * in use. The choice is made from the credentials actually present, so a
 * developer with no accounts gets a fully working pipeline, and a deployment
 * with credentials gets the real thing — with no code change and nothing
 * downstream able to tell the difference.
 *
 * The selection is logged at startup on purpose: "which of these are real?" is
 * the first question anyone asks of a notification system, and it should be
 * answerable from the logs rather than by reading config.
 */
@Module({
  imports: [ConfigModule, LoggerModule],
  providers: [
    FcmPushProvider,
    MockPushProvider,
    MockWhatsappProvider,
    MockSmsProvider,
    MockEmailProvider,
    {
      provide: NOTIFICATION_PROVIDERS,
      inject: [
        ConfigService,
        AppLoggerService,
        FcmPushProvider,
        MockPushProvider,
        MockWhatsappProvider,
        MockSmsProvider,
        MockEmailProvider,
      ],
      useFactory: (
        config: ConfigService,
        logger: AppLoggerService,
        fcm: FcmPushProvider,
        mockPush: MockPushProvider,
        mockWhatsapp: MockWhatsappProvider,
        mockSms: MockSmsProvider,
        mockEmail: MockEmailProvider,
      ): NotificationProvider[] => {
        logger.setContext('NotificationProviders');

        const pushIsReal = FcmPushProvider.isConfigured(config);

        // WhatsApp, SMS and email have no real adapter yet — the mocks are not
        // a fallback here, they are the only implementation. Stated plainly
        // rather than implied by a missing branch.
        const selection = {
          push: pushIsReal ? 'FcmPushProvider (real)' : 'MockPushProvider',
          whatsapp: 'MockWhatsappProvider (no real adapter implemented)',
          sms: 'MockSmsProvider (no real adapter implemented)',
          email: 'MockEmailProvider (no real adapter implemented)',
        };

        logger.log('Notification providers selected', selection);

        if (!pushIsReal) {
          logger.warn(
            'Push notifications are MOCKED — set FCM_PROJECT_ID, FCM_CLIENT_EMAIL ' +
              'and FCM_PRIVATE_KEY to deliver for real. Nothing is being sent.',
          );
        }

        return [
          pushIsReal ? fcm : mockPush,
          mockWhatsapp,
          mockSms,
          mockEmail,
        ];
      },
    },
  ],
  exports: [NOTIFICATION_PROVIDERS],
})
export class ProvidersModule {}
