import type { Db } from 'mongodb';
import {
  BILLING_REFUND_COLLECTIONS,
  BILLING_REFUND_INDEXES,
} from './202612121000-billing-admin-refunds';
import { PAYMENT_RECEIPT_COLLECTIONS } from './202612141100-payment-receipts';
import { migrationChecksum } from './migration.types';

const version = 202612151000;
const name = 'mock-payment-refunds';
const [orders, transactions] = PAYMENT_RECEIPT_COLLECTIONS;
const schema = transactions.validator.$jsonSchema;

export const MOCK_REFUND_COLLECTIONS = [
  {
    name: orders.name,
    validator: {
      $jsonSchema: {
        ...orders.validator.$jsonSchema,
        properties: {
          ...orders.validator.$jsonSchema.properties,
          refundGrantState: { enum: ['held', 'refunded'] },
        },
      },
    },
  },
  {
    name: transactions.name,
    validator: {
      $jsonSchema: {
        ...schema,
        properties: {
          ...schema.properties,
          type: { enum: ['payment', 'refund'] },
          parentTransactionId: { bsonType: 'objectId' },
          refundedAt: { bsonType: 'date' },
        },
        oneOf: [
          { properties: { type: { enum: ['payment'] } } },
          {
            required: ['parentTransactionId', 'refundedAt'],
            properties: {
              type: { enum: ['refund'] },
              provider: { enum: ['mock'] },
              status: { enum: ['succeeded'] },
            },
          },
        ],
      },
    },
  },
  BILLING_REFUND_COLLECTIONS[1],
] as const;

export const MOCK_REFUND_INDEXES = BILLING_REFUND_INDEXES.filter(
  ({ collection, name: index }) =>
    collection === 'paymentrefunds' || index === 'subscription_status_refund',
);

export const MOCK_REFUND_MIGRATION = {
  version,
  name,
  checksum: migrationChecksum({
    version,
    name,
    steps: ['mock-refund-validators', 'restore-refund-read-and-usage-indexes'],
  }),
  async up(db: Db) {
    for (const { name: collection, validator } of MOCK_REFUND_COLLECTIONS)
      await db.command({
        collMod: collection,
        validator,
        validationLevel: 'strict',
        validationAction: 'error',
      });
    for (const { collection, key, ...options } of MOCK_REFUND_INDEXES)
      await db.collection(collection).createIndex(key, options);
  },
};
