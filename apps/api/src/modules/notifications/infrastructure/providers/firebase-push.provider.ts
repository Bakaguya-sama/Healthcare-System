import { decryptPushToken } from '../../../../infrastructure/notification/push-token.crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { applicationDefault, getApps, initializeApp } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import {
  InvalidPushTokenError,
  type PushProviderPort,
} from '../../application/ports/notification-push.port';

@Injectable()
export class FirebasePushProvider implements PushProviderPort {
  constructor(private readonly config: ConfigService) {}

  private messaging() {
    const projectId = this.config.get<string>('FCM_PROJECT_ID')?.trim();
    if (!projectId) throw new Error('FCM_CONFIGURATION_MISSING');
    const app =
      getApps().find((item) => item.name === 'healthcare-notifications') ??
      initializeApp(
        {
          credential: applicationDefault(),
          projectId,
        },
        'healthcare-notifications',
      );
    return getMessaging(app);
  }

  async sendIncomingCall(
    token: string,
    data: Record<string, string>,
    expiresAt: Date,
    priority: 'high' | 'normal' = 'high',
  ) {
    const ttl = expiresAt.getTime() - Date.now();
    if (ttl <= 0) return;
    try {
      await this.messaging().send({
        token: decryptPushToken(token),
        data,
        android: { priority, ttl },
      });
    } catch (error) {
      this.mapError(error);
    }
  }

  async send(input: {
    token: string;
    notificationId: string;
    category: string;
    locale?: 'vi' | 'en';
  }) {
    const banner =
      input.locale === 'vi'
        ? {
            title: 'Healthcare',
            body: 'Bạn có thông báo mới. Mở ứng dụng để xem chi tiết.',
          }
        : {
            title: 'HealthcareApp',
            body: 'You have a new notification. Open the app to view it.',
          };
    try {
      await this.messaging().send({
        token: decryptPushToken(input.token),
        notification: banner,
        data: {
          notificationId: input.notificationId,
          route: 'inbox',
        },
        android: {
          priority: 'high',
          notification: { tag: input.notificationId },
        },
        apns: {
          headers: { 'apns-collapse-id': input.notificationId },
          payload: { aps: { 'content-available': 1 } },
        },
        webpush: {
          headers: { TTL: '300', Topic: input.notificationId },
          data: { notificationId: input.notificationId, route: 'inbox' },
        },
      });
    } catch (error) {
      this.mapError(error);
    }
  }

  private mapError(error: unknown): never {
    const code =
      typeof error === 'object' && error && 'code' in error
        ? String((error as { code: unknown }).code)
        : '';
    if (
      code === 'messaging/registration-token-not-registered' ||
      code === 'messaging/invalid-registration-token'
    )
      throw new InvalidPushTokenError();
    throw new Error(
      code.startsWith('messaging/') ? code : 'FCM_TEMPORARY_FAILURE',
    );
  }
}
