import { decryptPushToken, encryptPushToken, pushDeviceVersion, pushTokenHash } from './push-token.crypto';

describe('push token cryptography', () => {
  const oldKey = process.env.PUSH_TOKEN_ENCRYPTION_KEY;
  beforeEach(() => { process.env.PUSH_TOKEN_ENCRYPTION_KEY = '12'.repeat(32); });
  afterAll(() => {
    if (oldKey === undefined) delete process.env.PUSH_TOKEN_ENCRYPTION_KEY;
    else process.env.PUSH_TOKEN_ENCRYPTION_KEY = oldKey;
  });

  it('uses fresh authenticated envelopes and distinct opaque versions', () => {
    const token = 'synthetic-push-token-value';
    const first = encryptPushToken(token);
    const second = encryptPushToken(token);
    expect(first).not.toBe(second);
    expect(first).not.toContain(token);
    expect(decryptPushToken(first)).toBe(token);
    expect(pushTokenHash(token)).toBe(pushTokenHash(token));
    expect(pushDeviceVersion(first)).not.toBe(pushDeviceVersion(second));
  });

  it('rejects tampered ciphertext and the wrong key without revealing credentials', () => {
    const envelope = encryptPushToken('synthetic-push-token-value');
    const parts = envelope.split('.');
    parts[2] = (parts[2][0] === 'A' ? 'B' : 'A') + parts[2].slice(1);
    expect(() => decryptPushToken(parts.join('.'))).toThrow('PUSH_TOKEN_DECRYPT_FAILED');
    process.env.PUSH_TOKEN_ENCRYPTION_KEY = '34'.repeat(32);
    expect(() => decryptPushToken(envelope)).toThrow('PUSH_TOKEN_DECRYPT_FAILED');
    delete process.env.PUSH_TOKEN_ENCRYPTION_KEY;
    expect(() => encryptPushToken('synthetic-push-token-value')).toThrow('PUSH_TOKEN_KEY_UNAVAILABLE');
  });
});
