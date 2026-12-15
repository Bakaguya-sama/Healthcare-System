import type { Model, Types } from 'mongoose';
import type { PaymentTransactionDocument } from '../../domain/entities/payment.entity';

export interface PaymentHistoryFilter {
  page: number;
  limit: number;
  transactionAt?: { $gte?: Date; $lt?: Date };
  type?: 'payment' | 'refund';
  orderId?: Types.ObjectId;
  providerTransactionNo?: string;
  bankCode?: string;
}

interface HistoryRow {
  _id: Types.ObjectId;
  orderId: Types.ObjectId;
  amount: number;
  type: 'payment' | 'refund';
  provider: string;
  transactionAt?: Date;
  parentTransactionId?: Types.ObjectId;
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
  { page, limit, type, transactionAt, ...filter }: PaymentHistoryFilter,
) {
  const dateField =
    type === 'payment'
      ? 'providerPaidAt'
      : type === 'refund'
        ? 'refundedAt'
        : undefined;
  const [result] = await transactions
    .aggregate<{
      items: HistoryRow[];
      totals: { count: number; incoming: number; outgoing: number }[];
    }>([
      {
        $match: {
          type: type ?? { $in: ['payment', 'refund'] },
          ...(transactionAt && dateField && { [dateField]: transactionAt }),
          ...filter,
          status: 'succeeded',
        },
      },
      {
        $set: {
          transactionAt: {
            $cond: [
              { $eq: ['$type', 'refund'] },
              '$refundedAt',
              '$providerPaidAt',
            ],
          },
        },
      },
      ...(transactionAt && !dateField ? [{ $match: { transactionAt } }] : []),
      { $sort: { transactionAt: -1, _id: -1 } },
      {
        $facet: {
          items: [
            { $skip: (page - 1) * limit },
            { $limit: limit },
            {
              $project: {
                orderId: 1,
                amount: 1,
                type: 1,
                provider: 1,
                transactionAt: 1,
                parentTransactionId: 1,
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
                incoming: {
                  $sum: {
                    $cond: [{ $eq: ['$type', 'payment'] }, '$amount', 0],
                  },
                },
                outgoing: {
                  $sum: { $cond: [{ $eq: ['$type', 'refund'] }, '$amount', 0] },
                },
              },
            },
          ],
        },
      },
    ])
    .exec();
  return result;
}
