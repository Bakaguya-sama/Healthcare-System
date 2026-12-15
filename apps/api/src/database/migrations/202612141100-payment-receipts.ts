import type { AnyBulkWriteOperation, Db, Document } from 'mongodb';
import { parseVnpayPaymentDate } from '../../modules/billing/infrastructure/vnpay/vnpay-payment-date';
import { CC7_PAYMENT_COLLECTIONS } from './202610231000-cc7-payment-orders';
import { migrationChecksum } from './migration.types';

const version = 202612141100;
const name = 'payment-receipts';
const [orders, transactions] = CC7_PAYMENT_COLLECTIONS;

export const PAYMENT_RECEIPT_COLLECTIONS = [
  {
    name: orders.name,
    validator: {
      $jsonSchema: {
        ...orders.validator.$jsonSchema,
        properties: {
          ...orders.validator.$jsonSchema.properties,
          paymentEvidenceReview: { bsonType: 'bool' },
        },
      },
    },
  },
  {
    name: transactions.name,
    validator: {
      $jsonSchema: {
        ...transactions.validator.$jsonSchema,
        required: [...transactions.validator.$jsonSchema.required, 'type'],
        properties: {
          ...transactions.validator.$jsonSchema.properties,
          type: { enum: ['payment'] },
          providerPaidAt: { bsonType: 'date' },
          verificationSource: { enum: ['ipn', 'querydr'] },
        },
      },
    },
  },
] as const;

export const PAYMENT_HISTORY_INDEX = {
  collection: 'paymenttransactions',
  name: 'payment_history_by_date',
  key: { type: 1, status: 1, providerPaidAt: -1, _id: -1 },
} as const;

export const PAYMENT_RECEIPT_MIGRATION = {
  version,
  name,
  checksum: migrationChecksum({
    version,
    name,
    steps: [
      'classify-existing-payments',
      'backfill-verified-ipn-dates',
      'payment-history-index-and-validators',
    ],
  }),
  async up(db: Db) {
    const captures = db.collection('paymenttransactions');
    await captures.updateMany(
      { type: { $exists: false } },
      { $set: { type: 'payment' } },
    );
    let batch: AnyBulkWriteOperation<Document>[] = [];
    const candidates = captures.find(
      {
        provider: 'vnpay',
        status: 'succeeded',
        signatureVerifiedAt: { $type: 'date' },
        ipnReceivedAt: { $type: 'date' },
        providerPaidAt: { $exists: false },
        'gatewayPayload.vnp_PayDate': { $type: 'string' },
      },
      {
        projection: {
          transactionRef: 1,
          providerTransactionNo: 1,
          amount: 1,
          gatewayPayload: 1,
          verificationSource: 1,
        },
      },
    );
    for await (const tx of candidates) {
      const payload = tx.gatewayPayload;
      if (
        payload.vnp_ResponseCode !== '00' ||
        payload.vnp_TransactionStatus !== '00' ||
        payload.vnp_TxnRef !== tx.transactionRef ||
        !tx.providerTransactionNo ||
        payload.vnp_TransactionNo !== tx.providerTransactionNo ||
        Number(payload.vnp_Amount) !== tx.amount * 100
      )
        continue;
      const date = parseVnpayPaymentDate(payload.vnp_PayDate);
      if (!date) continue;
      batch.push({
        updateOne: {
          filter: { _id: tx._id, providerPaidAt: { $exists: false } },
          update: {
            $set: {
              providerPaidAt: date,
              verificationSource: tx.verificationSource ?? 'ipn',
            },
          },
        },
      });
      if (batch.length >= 200) {
        await captures.bulkWrite(batch);
        batch = [];
      }
    }
    if (batch.length) await captures.bulkWrite(batch);

    for (const { name: collection, validator } of PAYMENT_RECEIPT_COLLECTIONS)
      await db.command({
        collMod: collection,
        validator,
        validationLevel: 'strict',
        validationAction: 'error',
      });
    await captures.createIndex(PAYMENT_HISTORY_INDEX.key, {
      name: PAYMENT_HISTORY_INDEX.name,
    });
  },
};
