import { Injectable, NotFoundException } from '@nestjs/common';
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

interface AdminPaymentOrderQuery extends PaymentOrderQuery {
  userId?: string;
  reconciliationStatus?: ReconciliationState;
}

@Injectable()
export class AdminPaymentOrderReadService {
  constructor(
    @InjectModel(PaymentOrder.name)
    private readonly orders: Model<PaymentOrderDocument>,
  ) {}

  async list(query: AdminPaymentOrderQuery) {
    const now = new Date();
    const userId = query.userId ? new Types.ObjectId(query.userId) : undefined;
    const result = await listAdminOrders(this.orders, query, now, userId);
    return {
      ...result,
      items: result.items.map((row) => ({
        ...projectPaymentOrder(row, now),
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

    return {
      order: {
        ...projectPaymentOrder(order),
        userId: String(order.userId),
        reconciliationStatus: order.reconciliationStatus,
        ...(order.nextPlanStartsAt && {
          nextPlanStartsAt: order.nextPlanStartsAt.toISOString(),
        }),
      },
    };
  }
}
