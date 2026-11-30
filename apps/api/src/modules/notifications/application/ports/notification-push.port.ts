import type {
  NotificationCategory,
  PushDeliveryStatus,
} from '../../domain/entities/notification.entity';

export class InvalidPushTokenError extends Error {
  constructor() {
    super('FCM_TOKEN_INVALID');
  }
}

export const PUSH_PROVIDER = Symbol('PUSH_PROVIDER');
export interface PushProviderPort {
  send(input: {
    token: string;
    notificationId: string;
    category: NotificationCategory;
  }): Promise<void>;
}

export const NOTIFICATION_PUSH_REPOSITORY = Symbol(
  'NOTIFICATION_PUSH_REPOSITORY',
);
export type PushNotification = {
  id: string;
  userId: string;
  category: NotificationCategory;
  acceptedDeviceIds: string[];
  invalidDeviceIds: string[];
};
export type PushDevice = { id: string; userId: string; token: string; sessionFamilyId?: string };

export interface NotificationPushRepository {
  getNotification(notificationId: string): Promise<PushNotification | null>;
  listDevices(userId: string): Promise<PushDevice[]>;
  isDeviceStillOwned(
    deviceId: string,
    userId: string,
    token: string,
  ): Promise<boolean>;
  markDeviceAccepted(notificationId: string, deviceId: string): Promise<void>;
  markDeviceInvalidAndRemove(
    deviceId: string,
    userId: string,
    token: string,
    notificationId: string,
  ): Promise<void>;
  setDeliveryStatus(
    notificationId: string,
    status: PushDeliveryStatus,
    attemptedAt: Date,
    acceptedAt?: Date,
  ): Promise<void>;
}
