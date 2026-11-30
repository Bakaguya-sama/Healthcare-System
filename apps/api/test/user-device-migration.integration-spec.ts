import { MongoClient, ObjectId, type Db } from 'mongodb';
import { USER_DEVICE_MIGRATION } from '../src/database/migrations/202611301000-e4-user-devices';
import { decryptPushToken, pushTokenHash } from '../src/infrastructure/notification/push-token.crypto';
import { migrateDatabase } from '../src/database/migrations/run-migrations';
import { verifyDatabase } from '../src/database/verify-database';

jest.setTimeout(60_000);
describe('user device migration', () => {
  let client: MongoClient;
  let db: Db;
  const oldKey = process.env.PUSH_TOKEN_ENCRYPTION_KEY;
  beforeAll(async () => {
    client = new MongoClient(process.env.TEST_MONGODB_URI ?? 'mongodb://127.0.0.1:27018/?replicaSet=rs0&directConnection=true');
    await client.connect();
    db = client.db(`healthcare_e4_migration_${new ObjectId().toHexString()}`);
  });
  beforeEach(() => { process.env.PUSH_TOKEN_ENCRYPTION_KEY = 'cd'.repeat(32); });
  afterEach(async () => { await db.dropDatabase(); });
  afterAll(async () => {
    await client.close();
    if (oldKey === undefined) delete process.env.PUSH_TOKEN_ENCRYPTION_KEY;
    else process.env.PUSH_TOKEN_ENCRYPTION_KEY = oldKey;
  });

  it('copies encrypted credentials, verifies them, and reruns safely', async () => {
    const token = `synthetic-legacy-token-${new ObjectId()}`;
    const id = new ObjectId();
    await db.collection('devicetokens').insertOne({ _id: id, userId: new ObjectId(), token, platform: 'web', lastSeenAt: new Date() });
    await USER_DEVICE_MIGRATION.up(db);
    const device = await db.collection('userdevices').findOne({ _id: id });
    expect(device?.token).toBeUndefined();
    expect(device?.tokenHash).toBe(pushTokenHash(token));
    expect(decryptPushToken(device!.tokenCiphertext)).toBe(token);
    expect(await db.collection('devicetokens').countDocuments()).toBe(0);
    await USER_DEVICE_MIGRATION.up(db);
    expect(await db.collection('userdevices').countDocuments()).toBe(1);
  });

  it('preserves the legacy row when the encryption key is missing', async () => {
    await db.collection('devicetokens').insertOne({ userId: new ObjectId(), token: `synthetic-legacy-token-${new ObjectId()}`, platform: 'ios', lastSeenAt: new Date() });
    delete process.env.PUSH_TOKEN_ENCRYPTION_KEY;
    await expect(USER_DEVICE_MIGRATION.up(db)).rejects.toThrow('PUSH_TOKEN_KEY_UNAVAILABLE');
    expect(await db.collection('devicetokens').countDocuments()).toBe(1);
    process.env.PUSH_TOKEN_ENCRYPTION_KEY = 'cd'.repeat(32);
    await USER_DEVICE_MIGRATION.up(db);
    expect(await db.collection('userdevices').countDocuments()).toBe(1);
  });

  it('does not delete a legacy row when token hashes collide', async () => {
    const token = `synthetic-collision-token-${new ObjectId()}`;
    const row = { userId: new ObjectId(), token, platform: 'android', lastSeenAt: new Date() };
    await db.collection('devicetokens').insertMany([row, { ...row, userId: new ObjectId() }]);
    await expect(USER_DEVICE_MIGRATION.up(db)).rejects.toThrow('USER_DEVICE_MIGRATION_COLLISION');
    expect(await db.collection('devicetokens').countDocuments()).toBe(1);
    expect(await db.collection('userdevices').countDocuments()).toBe(1);
  });

  it('applies the registry, verifies the schema, and is a no-op on rerun', async () => {
    const first = await migrateDatabase(db);
    expect(first.applied).toContain('202611301000-e4-user-devices');
    expect((await verifyDatabase(db)).currentVersion).toBe(first.currentVersion);
    const second = await migrateDatabase(db);
    expect(second.applied).toEqual([]);
    expect(second.skipped).toContain('202611301000-e4-user-devices');
  });
});
