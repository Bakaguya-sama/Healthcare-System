import type { Db } from 'mongodb';
import { migrationChecksum } from './migration.types';

const version = 202612111000;
const name = 'payment-open-order';

const open = { $in: ['created', 'pending'] };

export const PAYMENT_OPEN_ORDER_INDEXES = [
  {
    collection: 'paymentorders',
    name: 'userId_1_open_payment_unique',
    key: { userId: 1 },
    unique: true,
    partialFilterExpression: { status: open },
  },
  {
    collection: 'paymentorders',
    name: 'status_1__id_1',
    key: { status: 1, _id: 1 },
  },
] as const;

export const PAYMENT_OPEN_ORDER_MIGRATION = {
  version,
  name,
  checksum: migrationChecksum({
    version,
    name,
    steps: [
      'expire-overdue-unpaid-orders-without-deleting-payment-evidence',
      'refuse-multiple-payable-orders-then-enforce-one-open-order-per-patient',
      'index-paid-order-reconciliation-scan',
    ],
  }),
  async up(db: Db) {
    const orders = db.collection('paymentorders');
    const now = new Date();
    await orders.updateMany(
      { status: open, expiresAt: { $lte: now } },
      { $set: { status: 'expired', updatedAt: now } },
    );
    const duplicate = await orders
      .aggregate([
        { $match: { status: open } },
        { $group: { _id: '$userId', count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } },
        { $limit: 1 },
      ])
      .hasNext();
    if (duplicate)
      throw new Error(
        'BILLING_MULTIPLE_OPEN_ORDERS: wait for open checkouts to expire or resolve them before retrying migration',
      );

    for (const { collection, key, ...options } of PAYMENT_OPEN_ORDER_INDEXES)
      await db.collection(collection).createIndex(key, options);
  },
};
