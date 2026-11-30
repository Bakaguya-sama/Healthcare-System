import type { Db, Document } from 'mongodb';
import { USER_DEVICE_VALIDATOR } from './202611301000-e4-user-devices';
import { migrationChecksum } from './migration.types';

const schema = USER_DEVICE_VALIDATOR.$jsonSchema as Document;
export const USER_DEVICE_SESSION_VALIDATOR: Document = {
  $jsonSchema: {
    ...schema,
    properties: { ...schema.properties, sessionFamilyId: { bsonType: 'string', minLength: 1, maxLength: 128 } },
  },
};

const version = 202611301100;
const name = 'e4-device-session-family';
export const USER_DEVICE_SESSION_MIGRATION = {
  version,
  name,
  checksum: migrationChecksum({ version, name, steps: ['allow-session-family-binding-with-legacy-fail-closed'] }),
  async up(db: Db) {
    await db.command({ collMod: 'userdevices', validator: USER_DEVICE_SESSION_VALIDATOR, validationLevel: 'strict', validationAction: 'error' });
  },
};
