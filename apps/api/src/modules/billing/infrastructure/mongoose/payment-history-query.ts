import type { Model, Types } from 'mongoose';
import type { PaymentTransactionDocument } from '../../domain/entities/payment.entity';
import { captureSort, confirmedPaymentFilter } from './payment-capture-query';

export interface PaymentHistoryFilter {
  page: number;
  limit: number;
  providerPaidAt?: { $gte?: Date; $lt?: Date };
  orderId?: Types.ObjectId;
  providerTransactionNo?: string;
  bankCode?: string;
}

interface HistoryRow {
  _id: Types.ObjectId;
  orderId: Types.ObjectId;
  amount: number;
  providerTransactionNo?: string;
  providerPaidAt?: Date;
  bankCode?: string;
  order?: {
    orderCode: string;
    plan: { code: string; name: string; version: number };
  };
}

export async function listPaymentHistory(
  transactions: Model<PaymentTransactionDocument>,
  { page, limit, ...filter }: PaymentHistoryFilter,
) {
  const [result] = await transactions
    .aggregate<{
      items: HistoryRow[];
      totals: { count: number; amount: number }[];
    }>([
      { $match: { ...filter, ...confirmedPaymentFilter } },
      { $sort: captureSort },
      {
        $facet: {
          items: [
            { $skip: (page - 1) * limit },
            { $limit: limit },
            {
              $project: {
                orderId: 1,
                amount: 1,
                providerTransactionNo: 1,
                providerPaidAt: 1,
                bankCode: 1,
              },
            },
            {
              $lookup: {
                from: 'paymentorders',
                localField: 'orderId',
                foreignField: '_id',
                pipeline: [
                  {
                    $project: {
                      _id: 0,
                      orderCode: 1,
                      plan: {
                        code: '$orderSnapshot.code',
                        name: '$orderSnapshot.name',
                        version: '$orderSnapshot.version',
                      },
                    },
                  },
                ],
                as: 'order',
              },
            },
            { $unwind: { path: '$order', preserveNullAndEmptyArrays: true } },
          ],
          totals: [
            {
              $group: {
                _id: null,
                count: { $sum: 1 },
                amount: { $sum: '$amount' },
              },
            },
          ],
        },
      },
    ])
    .exec();
  return result;
}
