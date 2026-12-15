import type { Db } from 'mongodb';
import { CC012_PLAN_COLLECTION } from './202610151000-cc012-billing-access';
import { migrationChecksum } from './migration.types';

const version = 202612141000;
const name = 'retire-billing-refund-runtime';

const schema = CC012_PLAN_COLLECTION.validator.$jsonSchema;
export const BILLING_PLAN_COLLECTION = {
  name: CC012_PLAN_COLLECTION.name,
  validator: {
    $jsonSchema: {
      ...schema,
      required: schema.required.filter((field) => field !== 'refundPolicy'),
    },
  },
};

export const RETIRED_BILLING_INDEXES = [
  { collection: 'paymentorders', name: 'owner_refund_created' },
  { collection: 'paymentorders', name: 'refund_created' },
  { collection: 'aiquotareservations', name: 'subscription_status_refund' },
] as const;

export async function applyBillingPlanValidator(db: Db) {
  await db.command({
    collMod: BILLING_PLAN_COLLECTION.name,
    validator: BILLING_PLAN_COLLECTION.validator,
    validationLevel: 'strict',
    validationAction: 'error',
  });
}

export const RETIRE_BILLING_REFUND_MIGRATION = {
  version,
  name,
  checksum: migrationChecksum({
    version,
    name,
    steps: ['allow-plans-without-refund-policy', 'remove-refund-lookup-indexes'],
  }),
  async up(db: Db) {
    await applyBillingPlanValidator(db);
    for (const { collection, name: index } of RETIRED_BILLING_INDEXES) {
      const target = db.collection(collection);
      if (await target.indexExists(index)) await target.dropIndex(index);
    }
  },
};
