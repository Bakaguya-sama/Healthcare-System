import { BadRequestException } from '@nestjs/common';
import type { Model, Types } from 'mongoose';
import {
  OPEN_PAYMENT_STATUSES,
  PaymentOrderStatus,
  type ReconciliationState,
} from '../../domain/policies/payment-order';
import type { PaymentOrderDocument } from '../../domain/entities/payment.entity';
import { latestPaymentCapture } from './payment-capture-query';
import { appendReconciliationState } from './payment-reconciliation-query';

import type { RefundRecord } from './refund-store';
import type { RefundStatus } from '../../domain/policies/payment-refund';
import type { PipelineStage } from 'mongoose';

const refundLookup: PipelineStage.Lookup = {
  $lookup: {
    from: 'paymentrefunds',
    localField: '_id',
    foreignField: 'orderId',
    as: 'refunds',
    pipeline: [
      {
        $project: {
          _id: 1,
          status: 1,
          amount: 1,
          currency: 1,
          provider: 1,
          requestedAt: 1,
          completedAt: 1,
        },
      },
    ],
  },
};

export interface PaymentOrderQuery {
  page: number;
  limit: number;
  sortOrder: 1 | -1;
  status?: PaymentOrderStatus;
  orderCode?: string;
  from?: string;
  to?: string;
}

export const PAYMENT_ORDER_FIELDS =
  '_id orderCode orderSnapshot amount currency status expiresAt paidAt cancelledAt createdAt updatedAt';

export function paymentOrderPage(
  query: PaymentOrderQuery,
  now: Date,
  userId?: Types.ObjectId,
) {
  const from = query.from ? new Date(query.from) : undefined;
  const to = query.to ? new Date(query.to) : undefined;
  if (from && to && from >= to)
    throw new BadRequestException('from must be before to');
  const filter = {
    ...(userId && { userId }),
    ...statusFilter(query.status, now),
    ...(query.orderCode && { orderCode: query.orderCode }),
    ...((from || to) && {
      createdAt: { ...(from && { $gte: from }), ...(to && { $lt: to }) },
    }),
  };
  const skip = (query.page - 1) * query.limit;
  const sort = { createdAt: query.sortOrder, _id: query.sortOrder } as const;
  return { filter, sort, skip };
}

function statusFilter(status: PaymentOrderStatus | undefined, now: Date) {
  if (!status) return {};
  if (status === PaymentOrderStatus.EXPIRED)
    return {
      $or: [
        { status },
        { status: { $in: OPEN_PAYMENT_STATUSES }, expiresAt: { $lte: now } },
      ],
    };
  if (OPEN_PAYMENT_STATUSES.includes(status))
    return { status, expiresAt: { $gt: now } };
  return { status };
}

interface AdminOrderPage {
  items: Array<
    PaymentOrderDocument & {
      reconciliationStatus: ReconciliationState;
      refunds: RefundRecord[];
      nextPlanStartsAt?: Date;
      latestPayment: Array<{
        _id: Types.ObjectId;
        amount: number;
        providerPaidAt?: Date;
        providerTransactionNo?: string;
      }>;
    }
  >;
  count: Array<{ total: number }>;
}

export async function listAdminOrders(
  orders: Model<PaymentOrderDocument>,
  query: PaymentOrderQuery & {
    reconciliationStatus?: ReconciliationState;
    refundStatus?: RefundStatus;
  },
  now: Date,
  userId?: Types.ObjectId,
) {
  const { filter, sort, skip } = paymentOrderPage(query, now, userId);
  const state = appendReconciliationState();
  const pageWindow = [{ $skip: skip }, { $limit: query.limit }];
  const statusStages = query.reconciliationStatus
    ? [
        ...state,
        { $match: { reconciliationStatus: query.reconciliationStatus } },
      ]
    : [];
  const [page] = await orders
    .aggregate<AdminOrderPage>([
      {
        $match: filter,
      },
      { $sort: sort },
      ...statusStages,
      ...(query.refundStatus
        ? [refundLookup, { $match: { 'refunds.status': query.refundStatus } }]
        : []),
      {
        $facet: {
          items: [
            ...pageWindow,
            ...(query.reconciliationStatus ? [] : state),
            latestPaymentCapture,
            ...(query.refundStatus ? [] : [refundLookup]),
            { $project: { idempotencyKey: 0 } },
          ],
          count: [{ $count: 'total' }],
        },
      },
    ])
    .exec();
  const total = page?.count[0]?.total ?? 0;
  return {
    items: page?.items ?? [],
    page: query.page,
    limit: query.limit,
    total,
    totalPages: Math.ceil(total / query.limit),
  };
}
