import type { Db, Document, ObjectId } from 'mongodb';
import { decryptPushToken, encryptPushToken, pushTokenHash } from '../../infrastructure/notification/push-token.crypto';
import { migrationChecksum } from './migration.types';

const name = 'e4-user-devices';
const version = 202611301000;

export const USER_DEVICE_VALIDATOR: Document = {
  $jsonSchema: {
    bsonType: 'object',
    required: ['userId', 'platform', 'lastSeenAt', 'tokenHash', 'tokenCiphertext'],
    properties: {
      userId: { bsonType: 'objectId' },
      platform: { enum: ['ios', 'android', 'web'] },
      lastSeenAt: { bsonType: 'date' },
      tokenHash: { bsonType: 'string', pattern: '^[a-f0-9]{64}$' },
      tokenCiphertext: { bsonType: 'string', pattern: '^v1[.]' },
    },
    not: { required: ['token'] },
  },
};

export const USER_DEVICE_INDEXES = [
  { collection: 'userdevices', name: 'user_device_token_hash', key: { tokenHash: 1 }, unique: true },
  { collection: 'userdevices', name: 'user_device_owner_seen', key: { userId: 1, lastSeenAt: -1, _id: -1 } },
] as const;

export const USER_DEVICE_MIGRATION = {
  version, name,
  checksum: migrationChecksum({ version, name, steps: ['copy-and-verify-encrypted-device-credentials', 'remove-verified-plaintext-rows'] }),
  async up(db: Db) {
    const exists = await db.listCollections({ name: 'userdevices' }, { nameOnly: true }).hasNext();
    if (!exists) await db.createCollection('userdevices', { validator: USER_DEVICE_VALIDATOR });
    const devices = db.collection('userdevices');
    for (const index of USER_DEVICE_INDEXES) {
      await devices.createIndex(index.key, { name: index.name, ...('unique' in index ? { unique: index.unique } : {}) });
    }
    const legacy = db.collection<{ _id: ObjectId; token: string; userId: ObjectId; platform: string; lastSeenAt: Date; createdAt?: Date; updatedAt?: Date }>('devicetokens');
    for await (const { token, ...row } of legacy.find()) {
      if (typeof token !== 'string' || token.length < 20) throw new Error('INVALID_LEGACY_PUSH_DEVICE');
      const tokenHash = pushTokenHash(token);
      const tokenCiphertext = encryptPushToken(token);
      try {
        await devices.updateOne({ _id: row._id }, { $setOnInsert: { ...row, tokenHash, tokenCiphertext } }, { upsert: true });
      } catch (error) {
        if ((error as { code?: number }).code === 11000) throw new Error('USER_DEVICE_MIGRATION_COLLISION');
        throw new Error('USER_DEVICE_MIGRATION_WRITE_FAILED');
      }
      const saved = await devices.findOne({ _id: row._id, userId: row.userId, tokenHash, platform: row.platform, lastSeenAt: row.lastSeenAt });
      if (!saved || decryptPushToken(String(saved.tokenCiphertext)) !== token)
        throw new Error('USER_DEVICE_MIGRATION_VERIFICATION_FAILED');
      const removed = await legacy.deleteOne({ _id: row._id, token, userId: row.userId, lastSeenAt: row.lastSeenAt });
      if (!removed.deletedCount) throw new Error('LEGACY_PUSH_DEVICE_CHANGED_DURING_MIGRATION');
    }
    if (await legacy.countDocuments()) throw new Error('LEGACY_PUSH_DEVICES_REMAIN');
    await db.command({ collMod: 'userdevices', validator: USER_DEVICE_VALIDATOR, validationLevel: 'strict', validationAction: 'error' });
  },
};
