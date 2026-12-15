import type { Model, Types } from 'mongoose';
import {
  PaymentOrderStatus,
  type PaymentOrderDocument,
} from '../../domain/entities/payment.entity';
import {
  SubscriptionStatus,
  SubscriptionSource,
} from '../../domain/entities/subscription.entity';

export function scanUnfulfilledPaymentOrders(
  orders: Model<PaymentOrderDocument>,
  subscriptionCollection: string,
  now: Date,
  batchSize: number,
) {
  return orders
    .aggregate<{ _id: Types.ObjectId }>([
      {
        $match: {
          status: PaymentOrderStatus.PAID,
          refundGrantState: { $exists: false },
        },
      },
      { $sort: { _id: 1 } },
      {
        $lookup: {
          from: subscriptionCollection,
          localField: '_id',
          foreignField: 'sourceOrderId',
          as: 'grant',
          pipeline: [{ $project: { _id: 1 } }],
        },
      },
      { $match: { 'grant.0': { $exists: false } } },
      {
        $lookup: {
          from: subscriptionCollection,
          localField: '_id',
          foreignField: 'nextPlanOrderId',
          as: 'scheduled',
          pipeline: [
            {
              $match: {
                status: SubscriptionStatus.ACTIVE,
                nextPlanStartsAt: { $gt: now },
              },
            },
            { $project: { _id: 1 } },
          ],
        },
      },
      { $match: { 'scheduled.0': { $exists: false } } },
      { $project: { _id: 1 } },
    ])
    .cursor({ batchSize });
}

export function duePaymentSchedule(userId: Types.ObjectId, now: Date) {
  return {
    userId,
    $and: [
      {
        $or: [
          {
            status: {
              $in: [
                SubscriptionStatus.ACTIVE,
                SubscriptionStatus.EXPIRED,
                SubscriptionStatus.REFUND_PAUSED,
              ],
            },
          },
          {
            status: SubscriptionStatus.CANCELLED,
            cancellationReason: 'payment_refunded',
          },
        ],
      },
    ],
    source: SubscriptionSource.PAYMENT,
    nextPlanOrderId: { $exists: true },
    $or: [
      { nextPlanStartsAt: { $lte: now } },
      { nextPlanStartsAt: { $exists: false }, currentPeriodEnd: { $lte: now } },
    ],
  };
}
