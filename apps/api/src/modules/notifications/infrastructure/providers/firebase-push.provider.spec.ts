const mockSend = jest.fn();
const mockGetApps = jest.fn(() => [{ name: 'healthcare-notifications' }]);

jest.mock('firebase-admin/app', () => ({
  applicationDefault: jest.fn(),
  getApps: () => mockGetApps(),
  initializeApp: jest.fn(),
}));
jest.mock('firebase-admin/messaging', () => ({
  getMessaging: jest.fn(() => ({ send: (...args: unknown[]) => mockSend(...args) })),
}));

import { ConfigService } from '@nestjs/config';
import { InvalidPushTokenError } from '../../application/ports/notification-push.port';
import { FirebasePushProvider } from './firebase-push.provider';
import { encryptPushToken } from '../../../../infrastructure/notification/push-token.crypto';

describe('FirebasePushProvider', () => {
  const config = { get: jest.fn((key: string) => key === 'FCM_PROJECT_ID' ? 'synthetic-project' : undefined) } as unknown as ConfigService;
  let provider: FirebasePushProvider;
  let encryptedToken: string;
  const oldKey = process.env.PUSH_TOKEN_ENCRYPTION_KEY;

  afterAll(() => {
    if (oldKey === undefined) delete process.env.PUSH_TOKEN_ENCRYPTION_KEY;
    else process.env.PUSH_TOKEN_ENCRYPTION_KEY = oldKey;
  });

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.PUSH_TOKEN_ENCRYPTION_KEY = 'ef'.repeat(32);
    encryptedToken = encryptPushToken('synthetic-token-not-a-secret');
    mockGetApps.mockReturnValue([{ name: 'healthcare-notifications' }]);
    mockSend.mockResolvedValue('accepted-message-id');
    provider = new FirebasePushProvider(config);
  });

  it('shows a generic safe banner and sends only an inbox pointer, not notification or clinical content', async () => {
    await provider.send({ token: encryptedToken, notificationId: 'notification-123', category: 'care_alert' });
    const message = mockSend.mock.calls[0][0];
    expect(message.data).toEqual({ notificationId: 'notification-123', route: 'inbox' });
    expect(message.notification).toEqual({
      title: 'HealthcareApp',
      body: 'You have a new notification. Open the app to view it.',
    });
    expect(message.android.notification.tag).toBe('notification-123');
    expect(message.apns.headers['apns-collapse-id']).toBe('notification-123');
    expect(message.webpush.headers.Topic).toBe('notification-123');
    expect(message.token).toBe('synthetic-token-not-a-secret');
    expect(JSON.stringify(message.data)).not.toContain('synthetic-token-not-a-secret');
    expect(JSON.stringify(message)).not.toContain('care_alert');
    expect(JSON.stringify(message)).not.toContain('notification text');
    expect(JSON.stringify(message)).not.toContain('HealthMetric');
  });

  it('localizes the generic non-PHI banner when locale is vi', async () => {
    await provider.send({
      token: encryptedToken,
      notificationId: 'notification-123',
      category: 'care_alert',
      locale: 'vi',
    });
    const message = mockSend.mock.calls[0][0];
    expect(message.notification).toEqual({
      title: 'Healthcare',
      body: 'Bạn có thông báo mới. Mở ứng dụng để xem chi tiết.',
    });
    expect(message.data).toEqual({ notificationId: 'notification-123', route: 'inbox' });
    expect(JSON.stringify(message)).not.toContain('care_alert');
  });

  it('maps invalid registration tokens separately for owner-safe cleanup', async () => {
    mockSend.mockRejectedValueOnce({ code: 'messaging/registration-token-not-registered' });
    await expect(provider.send({ token: encryptedToken, notificationId: 'notification-123', category: 'campaign' })).rejects.toBeInstanceOf(InvalidPushTokenError);
  });

  it('expires Android ringing pushes and uses a data-only payload with a bounded TTL', async () => {
    const data = { type: 'consultation_call_invitation.v1', callId: 'synthetic-call', version: '1' };
    await provider.sendIncomingCall(encryptedToken, data, new Date(Date.now() - 1000));
    expect(mockSend).not.toHaveBeenCalled();
    await provider.sendIncomingCall(encryptedToken, data, new Date(Date.now() + 30_000));
    const message = mockSend.mock.calls[0][0];
    expect(message.data).toEqual(data);
    expect(message.android.priority).toBe('high');
    expect(message.android.ttl).toBeGreaterThan(0);
    expect(message.android.ttl).toBeLessThanOrEqual(30_000);
    expect(message.notification).toBeUndefined();
    expect(message.apns).toBeUndefined();
  });

  it('maps transient Firebase failures to a safe provider code', async () => {
    mockSend.mockRejectedValueOnce({ code: 'messaging/server-unavailable' });
    await expect(provider.send({ token: encryptedToken, notificationId: 'notification-123', category: 'campaign' })).rejects.toThrow('messaging/server-unavailable');
  });
});
