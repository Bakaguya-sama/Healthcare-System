import type { Db, Document } from 'mongodb';
import { migrationChecksum } from './migration.types';

const name = 'rtc-call-invitations';
const version = 202611301200;
const collection = 'consultationcallinvitations';
const id = { bsonType: 'string', pattern: '^[a-f0-9]{24}$' };
export const CALL_INVITATION_VALIDATOR: Document = {
  $jsonSchema: {
    bsonType: 'object',
    required: [
      'id',
      'consultationId',
      'callerId',
      'calleeId',
      'callerFamily',
      'mode',
      'status',
      'version',
      'createdAt',
      'expiresAt',
      'updatedAt',
      'requestKey',
      'active',
    ],
    properties: {
      id,
      consultationId: id,
      callerId: id,
      calleeId: id,
      callerFamily: { bsonType: 'string' },
      calleeFamily: { bsonType: 'string' },
      mode: { enum: ['audio', 'video'] },
      status: {
        enum: [
          'ringing',
          'accepted',
          'rejected',
          'cancelled',
          'expired',
          'ended',
        ],
      },
      version: { bsonType: ['int', 'long', 'double'], minimum: 1 },
      createdAt: { bsonType: 'date' },
      expiresAt: { bsonType: 'date' },
      updatedAt: { bsonType: 'date' },
      requestKey: { bsonType: 'string', maxLength: 120 },
      active: { bsonType: 'bool' },
    },
  },
};
export const CALL_INVITATION_INDEXES = [
  { collection, name: 'call_invitation_id', key: { id: 1 }, unique: true },
  {
    collection,
    name: 'call_invitation_request',
    key: { consultationId: 1, callerId: 1, requestKey: 1 },
    unique: true,
  },
  {
    collection,
    name: 'call_invitation_active',
    key: { consultationId: 1 },
    unique: true,
    partialFilterExpression: { active: true },
  },
] as const;

export const CALL_INVITATION_MIGRATION = {
  version,
  name,
  checksum: migrationChecksum({
    version,
    name,
    steps: ['create-rtc-invitations-validator-and-unique-indexes'],
  }),
  async up(db: Db) {
    if (!(await db.listCollections({ name: collection }).hasNext()))
      await db.createCollection(collection, {
        validator: CALL_INVITATION_VALIDATOR,
      });
    await db.command({
      collMod: collection,
      validator: CALL_INVITATION_VALIDATOR,
      validationLevel: 'strict',
      validationAction: 'error',
    });
    for (const { name, key, unique, ...options } of CALL_INVITATION_INDEXES) {
      await db
        .collection(collection)
        .createIndex(key, {
          name,
          unique,
          ...('partialFilterExpression' in options && {
            partialFilterExpression: options.partialFilterExpression,
          }),
        });
    }
  },
};
