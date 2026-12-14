import type { PipelineStage } from 'mongoose';
import { PaymentTransactionStatus } from '../../domain/policies/payment-order';

export const confirmedPaymentFilter = {
  type: 'payment',
  status: PaymentTransactionStatus.SUCCEEDED,
} as const;

export const captureSort = { providerPaidAt: -1, _id: -1 } as const;

export const latestPaymentCapture: PipelineStage.Lookup = {
  $lookup: {
    from: 'paymenttransactions',
    localField: '_id',
    foreignField: 'orderId',
    pipeline: [
      { $match: confirmedPaymentFilter },
      { $sort: captureSort },
      { $limit: 1 },
      { $project: { providerTransactionNo: 1, providerPaidAt: 1, amount: 1 } },
    ],
    as: 'latestPayment',
  },
};

export function projectPaymentCapture(row: {
  _id: unknown;
  amount: number;
  providerTransactionNo?: string;
  providerPaidAt?: Date;
}) {
  return {
    id: String(row._id),
    amount: row.amount,
    providerTransactionNo: row.providerTransactionNo ?? null,
    providerPaidAt: row.providerPaidAt?.toISOString() ?? null,
  };
}
