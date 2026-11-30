import type { Db, Document } from 'mongodb';
import { NOTIFICATION_INBOX_VALIDATOR } from './202611271100-e4-notification-campaign-fcm';
import { migrationChecksum } from './migration.types';

export const E4_NOTIFICATION_READ_STATE_VERSION = 202611271120;
export const E4_NOTIFICATION_READ_STATE_NAME = 'e4-notification-read-state-validator';
export const E4_NOTIFICATION_READ_STATE_CHECKSUM = migrationChecksum({
  version: E4_NOTIFICATION_READ_STATE_VERSION,
  name: E4_NOTIFICATION_READ_STATE_NAME,
  steps: ['allow-null-read-at-when-owner-marks-notification-unread'],
});

export const NOTIFICATION_INBOX_READ_STATE_VALIDATOR: Document = {
  ...NOTIFICATION_INBOX_VALIDATOR,
  $jsonSchema: {
    ...(NOTIFICATION_INBOX_VALIDATOR.$jsonSchema as Document),
    properties: {
      ...((NOTIFICATION_INBOX_VALIDATOR.$jsonSchema as Document).properties as Document),
      readAt: { bsonType: ['date', 'null'] },
    },
  },
};

export async function applyE4NotificationReadStateValidator(db: Db) {
  const collectionExists = await db.listCollections({ name: 'notifications' }, { nameOnly: true }).hasNext();
  if (!collectionExists) throw new Error('E4 notification collection must exist before applying read-state validator');
  await db.command({
    collMod: 'notifications',
    validator: NOTIFICATION_INBOX_READ_STATE_VALIDATOR,
    validationLevel: 'strict',
    validationAction: 'error',
  });
}
