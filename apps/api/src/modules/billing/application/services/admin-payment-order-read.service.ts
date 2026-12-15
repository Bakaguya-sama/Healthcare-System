import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  PaymentOrder,
  PaymentOrderDocument,
} from '../../domain/entities/payment.entity';
import type { ReconciliationState } from '../../domain/policies/payment-order';
import {
  listAdminOrders,
  type PaymentOrderQuery,
} from '../../infrastructure/mongoose/payment-order-query';
import { projectPaymentCapture } from '../../infrastructure/mongoose/payment-capture-query';
import { appendReconciliationState } from '../../infrastructure/mongoose/payment-reconciliation-query';
import { projectPaymentOrder } from './payment-order-view';

import { RefundStore } from '../../infrastructure/mongoose/refund-store';
import {
  canDecideRefund,
  type RefundStatus,
} from '../../domain/policies/payment-refund';
import { PaymentRefundService, refundSummary } from './payment-refund.service';

interface AdminPaymentOrderQuery extends PaymentOrderQuery {
  userId?: string;
  reconciliationStatus?: ReconciliationState;
  refundStatus?: RefundStatus;
}

@Injectable()
export class AdminPaymentOrderReadService {
  constructor(
    @InjectModel(PaymentOrder.name)
    private readonly orders: Model<PaymentOrderDocument>,
    @Optional() private readonly refunds?: RefundStore,
    @Optional() private readonly refundCommands?: PaymentRefundService,
  ) {}

  async list(query: AdminPaymentOrderQuery) {
    const now = new Date();
    const userId = query.userId ? new Types.ObjectId(query.userId) : undefined;
    const result = await listAdminOrders(this.orders, query, now, userId);
    return {
      ...result,
      items: result.items.map((row) => ({
        ...projectPaymentOrder(row, now),
        ...(row.refunds?.[0] && { refund: refundSummary(row.refunds[0]) }),
        userId: String(row.userId),
        reconciliationStatus: row.reconciliationStatus,
        ...(row.nextPlanStartsAt && {
          nextPlanStartsAt: row.nextPlanStartsAt.toISOString(),
        }),
        ...(row.latestPayment[0] && {
          latestPayment: projectPaymentCapture(row.latestPayment[0]),
        }),
      })),
    };
  }

  async get(orderId: string) {
    if (!Types.ObjectId.isValid(orderId))
      throw new NotFoundException('Payment order not found');
    const [order] = await this.orders
      .aggregate<
        PaymentOrderDocument & {
          reconciliationStatus: ReconciliationState;
          nextPlanStartsAt?: Date;
        }
      >([
        { $match: { _id: new Types.ObjectId(orderId) } },
        ...appendReconciliationState(),
      ])
      .exec();
    if (!order) throw new NotFoundException('Payment order not found');
    const refund = await this.refunds?.forOrder(order._id);
    const originalPayment = refund
      ? await this.refunds?.originalPayment(
          order._id,
          refund.paymentTransactionId,
        )
      : undefined;
    const enabled =
      refund?.provider === 'mock' && this.refundCommands?.enabled();
    const inspection =
      enabled && refund && ['requested', 'failed'].includes(refund.status)
        ? await this.refundCommands!.approvalReasons(order, refund.requestedAt)
        : undefined;

    return {
      order: {
        ...projectPaymentOrder(order),
        ...(refund && {
          refund: {
            ...refundSummary(refund),
            reason: refund.reason,
            attempt: refund.attempt,
            paymentTransactionId: String(refund.paymentTransactionId),
            ...(originalPayment && {
              originalPayment: projectPaymentCapture(originalPayment),
            }),
            ...(order.refundGrantState && {
              grantState: order.refundGrantState,
            }),
            policyVersion: (refund.policy as { version?: string } | undefined)
              ?.version,
            decidedAt: refund.decidedAt?.toISOString(),
            reviewReasons: inspection ?? refund.reviewReasons ?? [],
            allowedActions: enabled
              ? [
                  ...(!inspection?.length &&
                  canDecideRefund(refund.status, 'approve')
                    ? ['approve']
                    : []),
                  ...(canDecideRefund(refund.status, 'reject')
                    ? ['reject']
                    : []),
                ]
              : [],
          },
        }),
        userId: String(order.userId),
        reconciliationStatus: order.reconciliationStatus,
        ...(order.nextPlanStartsAt && {
          nextPlanStartsAt: order.nextPlanStartsAt.toISOString(),
        }),
      },
    };
  }
}
