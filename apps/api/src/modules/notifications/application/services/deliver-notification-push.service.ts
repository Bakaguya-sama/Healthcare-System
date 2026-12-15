import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UsersService } from '../../../users/public-api';
import { PushDeliveryStatus } from '../../domain/entities/notification.entity';
import { maySendPushForCategory } from '../../domain/policies/notification-push.policy';
import {
  InvalidPushTokenError,
  NOTIFICATION_PUSH_REPOSITORY,
  PUSH_PROVIDER,
} from '../ports/notification-push.port';
import type {
  NotificationPushRepository,
  PushProviderPort,
} from '../ports/notification-push.port';
import { AUTH_SESSION_ACCESS, type AuthSessionAccessPort } from '../../../authentication/public-api';

@Injectable()
export class DeliverNotificationPush {
  constructor(
    @Inject(NOTIFICATION_PUSH_REPOSITORY)
    private readonly notifications: NotificationPushRepository,
    @Inject(PUSH_PROVIDER) private readonly provider: PushProviderPort,
    private readonly users: UsersService,
    private readonly config: ConfigService,
    @Inject(AUTH_SESSION_ACCESS) private readonly sessions: AuthSessionAccessPort,
  ) {}

  async execute(notificationId: string, requested: boolean) {
    const notification =
      await this.notifications.getNotification(notificationId);
    if (!notification) return;
    const attemptedAt = new Date();
    if (
      !requested ||
      !maySendPushForCategory(notification.category) ||
      this.config.get<boolean>('NOTIFICATION_FCM_ENABLED') !== true
    ) {
      await this.notifications.setDeliveryStatus(
        notificationId,
        PushDeliveryStatus.SKIPPED,
        attemptedAt,
      );
      return;
    }
    if (
      !(await this.users.isActiveNotificationRecipient(notification.userId))
    ) {
      await this.notifications.setDeliveryStatus(
        notificationId,
        PushDeliveryStatus.SKIPPED,
        attemptedAt,
      );
      return;
    }
    const devices = await this.notifications.listDevices(notification.userId);
    if (!devices.length) {
      const status = notification.invalidDeviceIds.length
        ? PushDeliveryStatus.FAILED
        : PushDeliveryStatus.SKIPPED;
      await this.notifications.setDeliveryStatus(
        notificationId,
        status,
        attemptedAt,
      );
      return;
    }
    const accepted = new Set(notification.acceptedDeviceIds);
    const invalid = new Set(notification.invalidDeviceIds);
    let transientFailure = false;
    for (const device of devices) {
      if (accepted.has(device.id) || invalid.has(device.id)) continue;
      if (!device.sessionFamilyId || !(await this.sessions.isActiveFamily(notification.userId, device.sessionFamilyId))) continue;
      if (
        !(await this.notifications.isDeviceStillOwned(
          device.id,
          notification.userId,
          device.token,
        ))
      )
        continue;
      try {
        await this.provider.send({
          token: device.token,
          notificationId,
          category: notification.category,
          ...(device.locale ? { locale: device.locale } : {}),
        });
        await this.notifications.markDeviceAccepted(notificationId, device.id);
        accepted.add(device.id);
      } catch (error) {
        if (error instanceof InvalidPushTokenError) {
          await this.notifications.markDeviceInvalidAndRemove(
            device.id,
            notification.userId,
            device.token,
            notificationId,
          );
          invalid.add(device.id);
        } else {
          transientFailure = true;
        }
      }
    }
    if (transientFailure) {
      await this.notifications.setDeliveryStatus(
        notificationId,
        accepted.size || invalid.size
          ? PushDeliveryStatus.PARTIAL
          : PushDeliveryStatus.FAILED,
        attemptedAt,
        accepted.size ? new Date() : undefined,
      );
      throw new Error('FCM_TEMPORARY_FAILURE');
    }
    const status =
      accepted.size && invalid.size
        ? PushDeliveryStatus.PARTIAL
        : accepted.size
          ? PushDeliveryStatus.ACCEPTED
          : invalid.size
            ? PushDeliveryStatus.FAILED
            : PushDeliveryStatus.SKIPPED;
    await this.notifications.setDeliveryStatus(
      notificationId,
      status,
      attemptedAt,
      accepted.size ? new Date() : undefined,
    );
  }
}
