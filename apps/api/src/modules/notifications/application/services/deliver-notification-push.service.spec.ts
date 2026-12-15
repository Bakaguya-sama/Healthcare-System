import { NotificationCategory, PushDeliveryStatus } from '../../domain/entities/notification.entity';
import {
  InvalidPushTokenError,
  type NotificationPushRepository,
  type PushProviderPort,
} from '../ports/notification-push.port';
import { DeliverNotificationPush } from './deliver-notification-push.service';

describe('DeliverNotificationPush', () => {
  const notification = {
    id: 'notification-1',
    userId: 'patient-1',
    category: NotificationCategory.CONSULTATION_UPDATE,
    acceptedDeviceIds: [],
    invalidDeviceIds: [],
  };
  const devices = [
    { id: 'device-1', userId: 'patient-1', token: 'secret-token-1', sessionFamilyId: 'family-1' },
    { id: 'device-2', userId: 'patient-1', token: 'secret-token-2', sessionFamilyId: 'family-2' },
  ];
  let repository: jest.Mocked<NotificationPushRepository>;
  let provider: jest.Mocked<PushProviderPort>;
  let users: { isActiveNotificationRecipient: jest.Mock };
  let service: DeliverNotificationPush;
  let fcmEnabled = true;
  let sessions: { isActiveFamily: jest.Mock };

  beforeEach(() => {
    repository = {
      getNotification: jest.fn().mockResolvedValue(notification),
      listDevices: jest.fn().mockResolvedValue(devices),
      isDeviceStillOwned: jest.fn().mockResolvedValue(true),
      markDeviceAccepted: jest.fn().mockResolvedValue(undefined),
      markDeviceInvalidAndRemove: jest.fn().mockResolvedValue(undefined),
      setDeliveryStatus: jest.fn().mockResolvedValue(undefined),
    };
    fcmEnabled = true;
    provider = { send: jest.fn().mockResolvedValue(undefined) };
    users = { isActiveNotificationRecipient: jest.fn().mockResolvedValue(true) };
    sessions = { isActiveFamily: jest.fn().mockResolvedValue(true) };
    service = new DeliverNotificationPush(
      repository,
      provider,
      users as never,
      { get: (key: string) => key === 'NOTIFICATION_FCM_ENABLED' && fcmEnabled } as never,
      sessions as never,
    );
  });

  it('skips legacy and revoked family devices without affecting another active family', async () => {
    repository.listDevices.mockResolvedValueOnce([...devices, { id: 'legacy', userId: 'patient-1', token: 'encrypted' }]);
    sessions.isActiveFamily.mockImplementation(async (_user, family) => family === 'family-2');
    await service.execute(notification.id, true);
    expect(provider.send).toHaveBeenCalledTimes(1);
    expect(provider.send.mock.calls[0][0].token).toBe('secret-token-2');
  });

  it('sends only eligible notifications with inbox navigation metadata', async () => {
    await service.execute(notification.id, true);

    expect(provider.send.mock.calls).toHaveLength(2);
    expect(provider.send.mock.calls).toContainEqual([{
      token: 'secret-token-1',
      notificationId: notification.id,
      category: NotificationCategory.CONSULTATION_UPDATE,
    }]);
    expect(repository.markDeviceAccepted.mock.calls).toContainEqual([notification.id, 'device-1']);
    expect(repository.setDeliveryStatus.mock.calls.at(-1)).toEqual([
      notification.id,
      PushDeliveryStatus.ACCEPTED,
      expect.any(Date),
      expect.any(Date),
    ]);
  });

  it.each([
    [NotificationCategory.FAMILY_COMPANION, true],
    [NotificationCategory.CARE_ALERT, true],
    [NotificationCategory.HEALTH_METRIC, true],
    [NotificationCategory.CONSULTATION_UPDATE, false],
  ])('skips category %s when push is not allowed/requested', async (category, requested) => {
    repository.getNotification.mockResolvedValueOnce({ ...notification, category });
    await service.execute(notification.id, requested);

    expect(provider.send.mock.calls).toHaveLength(0);
    expect(repository.setDeliveryStatus.mock.calls).toContainEqual([
      notification.id,
      PushDeliveryStatus.SKIPPED,
      expect.any(Date),
    ]);
  });

  it('does not send when the account is no longer eligible', async () => {
    users.isActiveNotificationRecipient.mockResolvedValueOnce(false);
    await service.execute(notification.id, true);

    expect(provider.send.mock.calls).toHaveLength(0);
    expect(repository.setDeliveryStatus.mock.calls).toContainEqual([
      notification.id,
      PushDeliveryStatus.SKIPPED,
      expect.any(Date),
    ]);
  });

  it('keeps the inbox record and skips provider delivery when the FCM kill switch is off', async () => {
    fcmEnabled = false;
    await service.execute(notification.id, true);

    expect(repository.getNotification.mock.calls).toHaveLength(1);
    expect(provider.send.mock.calls).toHaveLength(0);
    expect(repository.setDeliveryStatus.mock.calls).toContainEqual([
      notification.id,
      PushDeliveryStatus.SKIPPED,
      expect.any(Date),
    ]);
  });

  it('retries transient provider failures without resending devices already accepted', async () => {
    provider.send.mockRejectedValueOnce(new Error('temporary'));
    provider.send.mockResolvedValueOnce(undefined);
    await expect(service.execute(notification.id, true)).rejects.toThrow('FCM_TEMPORARY_FAILURE');

    repository.getNotification.mockResolvedValueOnce({
      ...notification,
      acceptedDeviceIds: ['device-2'],
    });
    provider.send.mockClear();
    await service.execute(notification.id, true);

    expect(provider.send.mock.calls).toHaveLength(1);
    expect(provider.send.mock.calls).toContainEqual([{
      token: 'secret-token-1',
      notificationId: notification.id,
      category: NotificationCategory.CONSULTATION_UPDATE,
    }]);
  });

  it('removes invalid tokens and continues with other devices', async () => {
    provider.send.mockRejectedValueOnce(new InvalidPushTokenError());
    await service.execute(notification.id, true);

    expect(repository.markDeviceInvalidAndRemove.mock.calls).toContainEqual([
      'device-1',
      'patient-1',
      'secret-token-1',
      notification.id,
    ]);
    expect(repository.markDeviceAccepted.mock.calls).toContainEqual([notification.id, 'device-2']);
    expect(repository.setDeliveryStatus.mock.calls.at(-1)).toEqual([
      notification.id,
      PushDeliveryStatus.PARTIAL,
      expect.any(Date),
      expect.any(Date),
    ]);
  });

  it('forwards device locale to the push provider when present', async () => {
    repository.listDevices.mockResolvedValueOnce([
      { ...devices[0], locale: 'vi' },
      devices[1],
    ]);
    await service.execute(notification.id, true);

    expect(provider.send.mock.calls).toContainEqual([
      {
        token: 'secret-token-1',
        notificationId: notification.id,
        category: NotificationCategory.CONSULTATION_UPDATE,
        locale: 'vi',
      },
    ]);
    expect(provider.send.mock.calls).toContainEqual([
      {
        token: 'secret-token-2',
        notificationId: notification.id,
        category: NotificationCategory.CONSULTATION_UPDATE,
      },
    ]);
  });
});
