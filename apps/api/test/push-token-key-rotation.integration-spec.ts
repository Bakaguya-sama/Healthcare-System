import { MongoClient, ObjectId, type Db } from 'mongodb';
import { encryptPushToken, decryptPushToken, decryptPushTokenWithCurrentKey, pushTokenHash } from '../src/infrastructure/notification/push-token.crypto';
import { rotatePushTokenKey } from '../src/scripts/rotate-push-token-key';

describe('push token key rotation', () => {
  let client: MongoClient;
  let db: Db;
  const oldPrimary = process.env.PUSH_TOKEN_ENCRYPTION_KEY;
  const oldPrevious = process.env.PUSH_TOKEN_PREVIOUS_ENCRYPTION_KEY;
  beforeAll(async () => {
    client = new MongoClient(process.env.TEST_MONGODB_URI ?? 'mongodb://127.0.0.1:27018/?replicaSet=rs0&directConnection=true');
    await client.connect();
    db = client.db(`healthcare_e4_rotation_${new ObjectId().toHexString()}`);
  });
  afterEach(async () => { await db.dropDatabase(); });
  afterAll(async () => {
    await client.close();
    if (oldPrimary === undefined) delete process.env.PUSH_TOKEN_ENCRYPTION_KEY; else process.env.PUSH_TOKEN_ENCRYPTION_KEY = oldPrimary;
    if (oldPrevious === undefined) delete process.env.PUSH_TOKEN_PREVIOUS_ENCRYPTION_KEY; else process.env.PUSH_TOKEN_PREVIOUS_ENCRYPTION_KEY = oldPrevious;
  });
  it('supports mixed keys during rollout and is safe to rerun', async () => {
    const token = `synthetic-rotation-token-${new ObjectId()}`;
    process.env.PUSH_TOKEN_ENCRYPTION_KEY = '12'.repeat(32);
    const oldEnvelope = encryptPushToken(token);
    await db.collection('userdevices').insertOne({ tokenHash: pushTokenHash(token), tokenCiphertext: oldEnvelope });
    process.env.PUSH_TOKEN_PREVIOUS_ENCRYPTION_KEY = '12'.repeat(32);
    process.env.PUSH_TOKEN_ENCRYPTION_KEY = '34'.repeat(32);
    expect(decryptPushToken(oldEnvelope)).toBe(token);
    expect(() => decryptPushTokenWithCurrentKey(oldEnvelope)).toThrow('PUSH_TOKEN_DECRYPT_FAILED');
    expect(await rotatePushTokenKey(db)).toEqual({ rotated: 1, conflicted: 0, remaining: 0 });
    const row = await db.collection('userdevices').findOne({});
    expect(decryptPushTokenWithCurrentKey(String(row?.tokenCiphertext))).toBe(token);
    expect(await rotatePushTokenKey(db)).toEqual({ rotated: 0, conflicted: 0, remaining: 0 });
  });
  it('does not change credentials when the old key is unavailable', async () => {
    process.env.PUSH_TOKEN_ENCRYPTION_KEY = '56'.repeat(32);
    const envelope = encryptPushToken('synthetic-rotation-token-123');
    await db.collection('userdevices').insertOne({ tokenHash: pushTokenHash('synthetic-rotation-token-123'), tokenCiphertext: envelope });
    process.env.PUSH_TOKEN_ENCRYPTION_KEY = '78'.repeat(32);
    delete process.env.PUSH_TOKEN_PREVIOUS_ENCRYPTION_KEY;
    await expect(rotatePushTokenKey(db)).rejects.toThrow('PUSH_TOKEN_DECRYPT_FAILED');
    expect((await db.collection('userdevices').findOne({}))?.tokenCiphertext).toBe(envelope);
  });

  it('does not overwrite a newer registration between scan and update', async () => {
    const token = 'synthetic-concurrent-token-123';
    process.env.PUSH_TOKEN_ENCRYPTION_KEY = '12'.repeat(32);
    const original = encryptPushToken(token);
    const collection = db.collection('userdevices');
    const id = new ObjectId();
    await collection.insertOne({ _id: id, tokenHash: pushTokenHash(token), tokenCiphertext: original });
    process.env.PUSH_TOKEN_PREVIOUS_ENCRYPTION_KEY = '12'.repeat(32);
    process.env.PUSH_TOKEN_ENCRYPTION_KEY = '34'.repeat(32);
    const newer = encryptPushToken(token);
    const dbWrapper = { collection: () => ({
      find: collection.find.bind(collection),
      updateOne: async (filter: any, update: any) => {
        await collection.updateOne({ _id: id }, { $set: { tokenCiphertext: newer } });
        return collection.updateOne(filter, update);
      },
    }) } as unknown as Db;
    expect(await rotatePushTokenKey(dbWrapper)).toEqual({ rotated: 0, conflicted: 1, remaining: 0 });
    expect((await collection.findOne({ _id: id }))?.tokenCiphertext).toBe(newer);
  });
});
