import { createConnection, type Connection, Types } from 'mongoose';
import { UserDevice, UserDeviceSchema } from '../src/modules/notifications/infrastructure/mongoose/schemas/user-device.schema';
import { MongooseDeviceTokenRepository } from '../src/modules/notifications/infrastructure/mongoose/repositories/mongoose-device-token.repository';

jest.setTimeout(60_000);
const baseUri = process.env.TEST_MONGODB_URI ?? 'mongodb://127.0.0.1:27018/healthcare_e4_device_tokens?replicaSet=rs0&directConnection=true';

describe('device token MongoDB integration', () => {
  let connection: Connection;
  let devices: MongooseDeviceTokenRepository;
  const previousKey = process.env.PUSH_TOKEN_ENCRYPTION_KEY;

  beforeAll(async () => {
    // This isolated database contains synthetic tokens only.
    process.env.PUSH_TOKEN_ENCRYPTION_KEY = 'ab'.repeat(32);
    const uri = new URL(baseUri);
    uri.pathname = `/healthcare_e4_devices_${new Types.ObjectId().toHexString()}`;
    connection = await createConnection(uri.toString(), { serverSelectionTimeoutMS: 5_000 }).asPromise();
    const model = connection.model(UserDevice.name, UserDeviceSchema);
    await model.init();
    devices = new MongooseDeviceTokenRepository(model as never);
  });

  afterAll(async () => {
    await connection?.dropDatabase();
    await connection?.close();
    if (previousKey === undefined) delete process.env.PUSH_TOKEN_ENCRYPTION_KEY;
    else process.env.PUSH_TOKEN_ENCRYPTION_KEY = previousKey;
  });

  it('moves a rotated token to the latest account without exposing the token and scopes removal to its owner', async () => {
    const firstUserId = new Types.ObjectId().toString();
    const secondUserId = new Types.ObjectId().toString();
    const token = `synthetic-device-token-${new Types.ObjectId().toHexString()}`;

    const firstDevice = await devices.register({ userId: firstUserId, token, platform: 'android' });
    expect(firstDevice).toEqual(expect.objectContaining({ id: expect.any(String), platform: 'android', lastSeenAt: expect.any(Date) }));
    expect(JSON.stringify(firstDevice)).not.toContain(token);
    expect(await devices.removeForUser(secondUserId, firstDevice.id, firstDevice.version)).toBe(false);

    const movedDevice = await devices.register({ userId: secondUserId, token, platform: 'ios' });
    expect(movedDevice.id).toBe(firstDevice.id);
    expect(movedDevice.platform).toBe('ios');
    expect(await devices.listForUser(firstUserId)).toEqual([]);
    expect(await devices.listForUser(secondUserId)).toEqual([movedDevice]);
    expect(await devices.removeForUser(firstUserId, movedDevice.id, firstDevice.version)).toBe(false);
    expect(await devices.removeForUser(secondUserId, movedDevice.id, firstDevice.version)).toBe(false);
    const refreshed = await devices.register({ userId: secondUserId, token, platform: 'ios' });
    expect(refreshed.version).not.toBe(movedDevice.version);
    expect(await devices.removeForUser(secondUserId, movedDevice.id, movedDevice.version)).toBe(false);
    expect(await devices.removeForUser(secondUserId, refreshed.id, refreshed.version)).toBe(true);
  });

  it('paginates tied timestamps deterministically and excludes other owners', async () => {
    const userId = new Types.ObjectId().toHexString();
    const otherId = new Types.ObjectId().toHexString();
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      ids.push((await devices.register({ userId, token: `synthetic-pagination-token-${new Types.ObjectId()}`, platform: 'web' })).id);
    }
    await devices.register({ userId: otherId, token: `synthetic-other-token-${new Types.ObjectId()}`, platform: 'ios' });
    await connection.model(UserDevice.name).updateMany({ userId: new Types.ObjectId(userId) }, { $set: { lastSeenAt: new Date('2026-01-01T00:00:00Z') } });
    const first = await devices.listForUser(userId, 1, 2);
    const second = await devices.listForUser(userId, 2, 2);
    expect(first.map((device) => device.id)).toEqual([...ids].sort().reverse());
    expect(second.map((device) => device.id)).toEqual([[...ids].sort()[0]]);
    expect(await devices.listForUser(userId, 3, 2)).toEqual([]);
    expect(JSON.stringify(first)).not.toMatch(/tokenHash|tokenCiphertext|synthetic/);
  });

  it('does not delete a refreshed registration when refresh wins between read and delete', async () => {
    const userId = new Types.ObjectId().toHexString();
    const token = `synthetic-race-token-${new Types.ObjectId()}`;
    const original = await devices.register({ userId, token, platform: 'android' });
    const model = connection.model(UserDevice.name);
    const deleteOne = model.deleteOne.bind(model);
    const spy = jest.spyOn(model, 'deleteOne').mockImplementationOnce(((filter: unknown) => {
      return (async () => {
        await devices.register({ userId, token, platform: 'android' });
        return deleteOne(filter as never);
      })() as never;
    }) as never);
    try {
      expect(await devices.removeForUser(userId, original.id, original.version)).toBe(false);
      expect((await devices.listForUser(userId)).length).toBe(1);
    } finally { spy.mockRestore(); }
  });
});
