import type { Db, Document } from 'mongodb';
import { migrationChecksum } from './migration.types';

export const E4_NOTIFICATION_CHANNELS_VERSION = 202611271100;
export const E4_NOTIFICATION_CHANNELS_NAME = 'e4-notification-campaign-fcm';
export const E4_NOTIFICATION_CHANNELS_CHECKSUM = migrationChecksum({
  version: E4_NOTIFICATION_CHANNELS_VERSION,
  name: E4_NOTIFICATION_CHANNELS_NAME,
  steps: [
    'reject-lossy-legacy-notification-data',
    'map-type-and-metadata-to-severity-resource-and-data',
    'backfill-deterministic-unique-key-and-delivery-state',
    'create-campaign-and-device-token-collections',
    'remove-empty-unused-campaign-recipient-collection',
    'replace-notification-unique-index',
  ],
});

export const NOTIFICATION_INBOX_VALIDATOR: Document = {
  $jsonSchema: {
    bsonType: 'object',
    required: ['userId', 'severity', 'category', 'title', 'message', 'delivery', 'isRead', 'uniqueKey', 'createdAt', 'updatedAt'],
    properties: {
      userId: { bsonType: 'objectId' },
      campaignId: { bsonType: ['objectId', 'null'] },
      severity: { enum: ['info', 'success', 'warning', 'critical'] },
      category: { enum: ['appointment', 'consultation_update', 'patient_task_reminder', 'campaign', 'family_companion', 'care_alert', 'health_metric', 'system'] },
      title: { bsonType: 'string', maxLength: 200 },
      message: { bsonType: 'string', maxLength: 1000 },
      resourceType: { bsonType: 'string', maxLength: 80 },
      resourceId: { bsonType: 'string', maxLength: 120 },
      data: { bsonType: 'object' },
      delivery: { bsonType: 'object' },
      isRead: { bsonType: 'bool' },
      readAt: { bsonType: 'date' },
      uniqueKey: { bsonType: 'string', maxLength: 180 },
      createdAt: { bsonType: 'date' },
      updatedAt: { bsonType: 'date' },
    },
  },
};

export const NOTIFICATION_CAMPAIGN_VALIDATOR: Document = {
  $jsonSchema: {
    bsonType: 'object',
    required: ['title', 'message', 'severity', 'targetType', 'targetFilter', 'status', 'totalRecipients', 'stats', 'pushEnabled', 'createdBy', 'revision', 'createdAt', 'updatedAt'],
    properties: {
      title: { bsonType: 'string', maxLength: 160 },
      message: { bsonType: 'string', maxLength: 1000 },
      severity: { enum: ['info', 'success', 'warning', 'critical'] },
      targetType: { enum: ['individual', 'segment', 'all'] },
      targetFilter: { bsonType: 'object' },
      status: { enum: ['draft', 'scheduled', 'processing', 'completed', 'failed', 'cancelled'] },
      scheduledAt: { bsonType: 'date' },
      startedAt: { bsonType: 'date' },
      completedAt: { bsonType: 'date' },
      totalRecipients: { bsonType: ['int', 'long', 'double'], minimum: 0 },
      stats: { bsonType: 'object' },
      batchCursor: { bsonType: 'object' },
      audienceUpperBound: { bsonType: 'object' },
      batchAttemptCount: { bsonType: ['int', 'long', 'double'], minimum: 0 },
      batchAttemptCursor: { bsonType: 'string', maxLength: 64 },
      batchRetryAt: { bsonType: 'date' },
      failureReasonCode: { bsonType: 'string', maxLength: 64 },
      pushEnabled: { bsonType: 'bool' },
      createdBy: { bsonType: 'objectId' },
      revision: { bsonType: ['int', 'long', 'double'], minimum: 1 },
      createdAt: { bsonType: 'date' },
      updatedAt: { bsonType: 'date' },
    },
  },
};

export const DEVICE_TOKEN_VALIDATOR: Document = {
  $jsonSchema: {
    bsonType: 'object',
    required: ['userId', 'token', 'platform', 'lastSeenAt', 'createdAt', 'updatedAt'],
    properties: {
      userId: { bsonType: 'objectId' },
      token: { bsonType: 'string', minLength: 20, maxLength: 4096 },
      platform: { enum: ['ios', 'android', 'web'] },
      lastSeenAt: { bsonType: 'date' },
      createdAt: { bsonType: 'date' },
      updatedAt: { bsonType: 'date' },
    },
  },
};

export const E4_NOTIFICATION_INDEXES = [
  { collection: 'notifications', name: 'userId_1_createdAt_-1__id_-1', key: { userId: 1, createdAt: -1, _id: -1 } },
  { collection: 'notifications', name: 'userId_1_isRead_1_createdAt_-1__id_-1', key: { userId: 1, isRead: 1, createdAt: -1, _id: -1 } },
  { collection: 'notifications', name: 'uniqueKey_unique', key: { uniqueKey: 1 }, unique: true },
  { collection: 'notifications', name: 'category_1_createdAt_-1', key: { category: 1, createdAt: -1 } },
  { collection: 'notificationcampaigns', name: 'campaign_status_schedule', key: { status: 1, scheduledAt: 1, _id: 1 } },
  { collection: 'notificationcampaigns', name: 'campaign_status_started', key: { status: 1, startedAt: 1, _id: 1 } },
  { collection: 'notificationcampaigns', name: 'campaign_creator_created', key: { createdBy: 1, createdAt: -1, _id: -1 } },
  { collection: 'devicetokens', name: 'device_token_unique', key: { token: 1 }, unique: true },
  { collection: 'devicetokens', name: 'device_user_last_seen', key: { userId: 1, lastSeenAt: -1 } },
] as const;

async function exists(db: Db, collection: string) {
  return db.listCollections({ name: collection }, { nameOnly: true }).hasNext();
}

async function ensureCollection(db: Db, name: string, validator: Document) {
  if (!(await exists(db, name))) {
    await db.createCollection(name, { validator, validationLevel: 'strict', validationAction: 'error' });
  } else {
    await db.command({ collMod: name, validator, validationLevel: 'strict', validationAction: 'error' });
  }
}

export async function applyE4NotificationChannels(db: Db): Promise<void> {
  const notificationsExists = await exists(db, 'notifications');
  if (notificationsExists) {
    const notifications = db.collection('notifications');
    const lossy = await notifications.countDocuments({
      $or: [
        { attachments: { $exists: true, $ne: [] } },
        { expiresAt: { $exists: true, $ne: null } },
      ],
    });
    if (lossy > 0) {
      throw new Error('E4 notification migration requires review of legacy attachments/expiry fields');
    }
    const rows = await notifications.find({}, { projection: { type: 1, metadata: 1, idempotencyKey: 1, uniqueKey: 1 } }).toArray();
    const keyOwners = new Map<string, string>();
    for (const row of rows) {
      const key = typeof row.uniqueKey === 'string' && row.uniqueKey.trim()
        ? row.uniqueKey.trim()
        : typeof row.idempotencyKey === 'string' && row.idempotencyKey.trim()
          ? row.idempotencyKey.trim()
          : `notification:migrated:${String(row._id)}`;
      const owner = keyOwners.get(key);
      if (owner && owner !== String(row._id)) throw new Error('E4 notification unique-key collision requires manual review');
      keyOwners.set(key, String(row._id));
    }
    for (const row of rows) {
      const metadata = row.metadata && typeof row.metadata === 'object' ? row.metadata as Record<string, unknown> : {};
      const legacyResourceType = String(row.resourceType ?? metadata.relatedEntityType ?? '').toLowerCase();
      const category = row.category ?? (
        legacyResourceType.includes('consultation') ? 'consultation_update'
          : legacyResourceType.includes('appointment') || legacyResourceType.includes('booking') ? 'appointment'
            : legacyResourceType.includes('caretask') || legacyResourceType.includes('care_task') ? 'patient_task_reminder'
              : legacyResourceType.includes('family') ? 'family_companion'
                : legacyResourceType.includes('carealert') || legacyResourceType.includes('care_alert') ? 'care_alert'
                  : legacyResourceType.includes('metric') ? 'health_metric'
                    : 'system'
      );
      await notifications.updateOne(
        { _id: row._id },
        {
          $set: {
            severity: row.severity ?? row.type ?? 'info',
            category,
            delivery: row.delivery ?? { push: { status: 'not_requested' } },
            uniqueKey: typeof row.uniqueKey === 'string' && row.uniqueKey.trim()
              ? row.uniqueKey.trim()
              : typeof row.idempotencyKey === 'string' && row.idempotencyKey.trim()
                ? row.idempotencyKey.trim()
                : `notification:migrated:${String(row._id)}`,
            ...(row.resourceType || metadata.relatedEntityType ? { resourceType: row.resourceType ?? metadata.relatedEntityType } : {}),
            ...(row.resourceId || metadata.relatedEntityId ? { resourceId: row.resourceId ?? metadata.relatedEntityId } : {}),
            ...(row.data || Object.keys(metadata).length ? { data: row.data ?? metadata } : {}),
          },
          $unset: { type: '', idempotencyKey: '', metadata: '', attachments: '', expiresAt: '' },
        },
      );
    }
    await ensureCollection(db, 'notifications', NOTIFICATION_INBOX_VALIDATOR);
  } else {
    await ensureCollection(db, 'notifications', NOTIFICATION_INBOX_VALIDATOR);
  }

  await ensureCollection(db, 'notificationcampaigns', NOTIFICATION_CAMPAIGN_VALIDATOR);
  await ensureCollection(db, 'devicetokens', DEVICE_TOKEN_VALIDATOR);

  if (await exists(db, 'notificationcampaignrecipients')) {
    const recipients = db.collection('notificationcampaignrecipients');
    if (await recipients.countDocuments({}) > 0) {
      throw new Error('E4 migration cannot drop non-empty notification campaign recipient records');
    }
    await db.dropCollection('notificationcampaignrecipients');
  }

  const indexes = await db.collection('notifications').listIndexes().toArray();
  if (indexes.some((index) => index.name === 'idempotencyKey_unique')) {
    await db.collection('notifications').dropIndex('idempotencyKey_unique');
  }
  for (const index of E4_NOTIFICATION_INDEXES) {
    await db.collection(index.collection).createIndex(index.key, {
      name: index.name,
      ...('unique' in index ? { unique: index.unique } : {}),
    });
  }
}
