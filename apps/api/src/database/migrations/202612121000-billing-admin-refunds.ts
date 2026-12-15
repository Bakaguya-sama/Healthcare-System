import type { Db } from 'mongodb';
import { CC012_SUBSCRIPTION_COLLECTION } from './202610151000-cc012-billing-access';
import { migrationChecksum } from './migration.types';

const version = 202612121000;
const name = 'billing-admin-refunds';
const schema = CC012_SUBSCRIPTION_COLLECTION.validator.$jsonSchema;

export const BILLING_REFUND_COLLECTIONS = [
  {
    name: 'subscriptions',
    validator: {
      $jsonSchema: {
        ...schema,
        properties: {
          ...schema.properties,
          status: { enum: [...schema.properties.status.enum, 'refund_paused'] },
        },
      },
    },
  },
  {
    name: 'paymentrefunds',
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: [
          'orderId',
          'paymentTransactionId',
          'userId',
          'amount',
          'currency',
          'status',
          'requestId',
          'requestedAt',
          'policy',
          'usage',
        ],
        properties: {
          orderId: { bsonType: 'objectId' },
          paymentTransactionId: { bsonType: 'objectId' },
          userId: { bsonType: 'objectId' },
          subscriptionId: { bsonType: 'objectId' },
          amount: { bsonType: ['int', 'long', 'double'], minimum: 1 },
          currency: { enum: ['VND'] },
          status: {
            enum: [
              'requested',
              'approved',
              'processing',
              'manual_review',
              'rejected',
              'succeeded',
              'failed',
            ],
          },
          requestId: { bsonType: 'string' },
          requestedAt: { bsonType: 'date' },
          policy: { bsonType: 'object' },
          usage: { bsonType: 'object' },
        },
      },
    },
  },
  {
    name: 'billingcommandreceipts',
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: ['_id', 'fingerprint'],
        properties: {
          _id: { bsonType: 'string' },
          fingerprint: { bsonType: 'string' },
          claim: { bsonType: 'string' },
          leaseUntil: { bsonType: 'date' },
          result: { bsonType: ['object', 'array'] },
        },
      },
    },
  },
] as const;

export const BILLING_REFUND_INDEXES = [
  {
    collection: 'paymentrefunds',
    key: { orderId: 1 },
    name: 'orderId_1',
    unique: true,
  },
  {
    collection: 'paymentrefunds',
    key: { requestId: 1 },
    name: 'requestId_1',
    unique: true,
  },
  {
    collection: 'paymentorders',
    key: { userId: 1, refundStatus: 1, createdAt: -1, _id: -1 },
    name: 'owner_refund_created',
  },
  {
    collection: 'paymentorders',
    key: { refundStatus: 1, createdAt: -1, _id: -1 },
    name: 'refund_created',
  },
  {
    collection: 'paymentorders',
    key: { createdAt: -1, _id: -1 },
    name: 'created_id_admin',
  },
  {
    collection: 'aiquotareservations',
    key: { subscriptionId: 1, status: 1 },
    name: 'subscription_status_refund',
  },
] as const;

export const BILLING_REFUND_MIGRATION = {
  version,
  name,
  checksum: migrationChecksum({
    version,
    name,
    steps: [
      'refund-pause-status',
      'payment-refunds',
      'billing-command-receipts',
      'billing-list-and-usage-indexes',
    ],
  }),
  async up(db: Db) {
    for (const { name, validator } of BILLING_REFUND_COLLECTIONS) {
      const options = {
        validator,
        validationLevel: 'strict',
        validationAction: 'error',
      } as const;
      if (await db.listCollections({ name }, { nameOnly: true }).hasNext())
        await db.command({ collMod: name, ...options });
      else await db.createCollection(name, options);
    }
    for (const { collection, key, ...options } of BILLING_REFUND_INDEXES)
      await db.collection(collection).createIndex(key, options);
  },
};
