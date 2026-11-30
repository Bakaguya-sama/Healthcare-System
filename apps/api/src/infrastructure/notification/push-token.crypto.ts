import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';

export function pushTokenHash(token: string) {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

function tokenKey() {
  const value = process.env.PUSH_TOKEN_ENCRYPTION_KEY ?? '';
  if (!/^[a-f\d]{64}$/i.test(value)) throw new Error('PUSH_TOKEN_KEY_UNAVAILABLE');
  return Buffer.from(value, 'hex');
}

function previousTokenKey() {
  const value = process.env.PUSH_TOKEN_PREVIOUS_ENCRYPTION_KEY ?? '';
  if (!value) return null;
  if (!/^[a-f\d]{64}$/i.test(value)) throw new Error('PUSH_TOKEN_PREVIOUS_KEY_INVALID');
  return Buffer.from(value, 'hex');
}

// Opaque registration generation; a fresh encrypted envelope gets a new value.
export function pushDeviceVersion(envelope: string) {
  return createHmac('sha256', tokenKey()).update('push-device-version\0').update(envelope).digest('hex');
}

export function encryptPushToken(token: string) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', tokenKey(), nonce);
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return ['v1', nonce.toString('base64url'), cipher.getAuthTag().toString('base64url'), ciphertext.toString('base64url')].join('.');
}

function decryptWithKey(envelope: string, key: Buffer) {
  const [version, nonce, tag, ciphertext, extra] = envelope.split('.');
  if (version !== 'v1' || !nonce || !tag || !ciphertext || extra !== undefined)
    throw new Error('INVALID_PUSH_TOKEN_ENVELOPE');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(nonce, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64url')), decipher.final()]).toString('utf8');
}

export function decryptPushTokenWithCurrentKey(envelope: string) {
  try {
    return decryptWithKey(envelope, tokenKey());
  } catch {
    throw new Error('PUSH_TOKEN_DECRYPT_FAILED');
  }
}

export function decryptPushToken(envelope: string) {
  try {
    return decryptWithKey(envelope, tokenKey());
  } catch {
    try {
      const previous = previousTokenKey();
      if (previous) return decryptWithKey(envelope, previous);
    } catch { /* Report a generic failure without credential data. */ }
    throw new Error('PUSH_TOKEN_DECRYPT_FAILED');
  }
}
