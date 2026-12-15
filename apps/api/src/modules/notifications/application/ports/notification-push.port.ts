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
    locale?: 'vi' | 'en';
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
export type PushDevice = {
  id: string;
  userId: string;
  token: string;
  locale?: 'vi' | 'en';
  sessionFamilyId?: string;
};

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

export const ANDROID_CALL_DEVICES = Symbol('ANDROID_CALL_DEVICES');
export const ANDROID_CALL_PUSH_PROVIDER = Symbol('ANDROID_CALL_PUSH_PROVIDER');

export interface AndroidCallDevices {
  listAndroidDevices(
    userId: string,
  ): Promise<Array<Pick<PushDevice, 'id' | 'token' | 'sessionFamilyId'>>>;
  isDeviceStillOwned(
    deviceId: string,
    userId: string,
    token: string,
  ): Promise<boolean>;
  removeInvalidDevice(
    deviceId: string,
    userId: string,
    token: string,
  ): Promise<void>;
}

export interface AndroidCallPushProvider {
  sendIncomingCall(
    token: string,
    data: Record<string, string>,
    expiresAt: Date,
    priority: 'high' | 'normal',
  ): Promise<void>;
}
