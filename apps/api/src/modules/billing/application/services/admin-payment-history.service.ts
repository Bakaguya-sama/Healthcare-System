import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  PaymentOrder,
  PaymentOrderDocument,
  PaymentTransaction,
  PaymentTransactionDocument,
} from '../../domain/entities/payment.entity';
import { projectPaymentCapture } from '../../infrastructure/mongoose/payment-capture-query';
import { listPaymentHistory } from '../../infrastructure/mongoose/payment-history-query';

interface PaymentHistoryQuery {
  page: number;
  limit: number;
  paidFrom?: string;
  paidTo?: string;
  orderCode?: string;
  providerTransactionNo?: string;
  bankCode?: string;
}

@Injectable()
export class AdminPaymentHistoryService {
  constructor(
    @InjectModel(PaymentOrder.name)
    private readonly orders: Model<PaymentOrderDocument>,
    @InjectModel(PaymentTransaction.name)
    private readonly transactions: Model<PaymentTransactionDocument>,
  ) {}

  async list({
    page,
    limit,
    paidFrom,
    paidTo,
    orderCode,
    providerTransactionNo,
    bankCode,
  }: PaymentHistoryQuery) {
    const from = paidFrom ? new Date(paidFrom) : undefined;
    const to = paidTo ? new Date(paidTo) : undefined;
    if (
      (from && !Number.isFinite(from.getTime())) ||
      (to && !Number.isFinite(to.getTime())) ||
      (from && to && from >= to)
    )
      throw new BadRequestException('Invalid paidFrom/paidTo range');

    const order = orderCode
      ? await this.orders.findOne({ orderCode }).select('_id').lean().exec()
      : undefined;
    const result =
      orderCode && !order
        ? undefined
        : await listPaymentHistory(this.transactions, {
            page,
            limit,
            ...(providerTransactionNo && { providerTransactionNo }),
            ...(bankCode && { bankCode }),
            ...(order && { orderId: order._id }),
            ...((from || to) && {
              providerPaidAt: {
                ...(from && { $gte: from }),
                ...(to && { $lt: to }),
              },
            }),
          });
    const totals = result?.totals[0];
    const total = totals?.count ?? 0;
    const totalAmount = totals?.amount ?? 0;
    if (!Number.isSafeInteger(totalAmount))
      throw new ServiceUnavailableException(
        'Payment history total is unavailable',
      );
    return {
      items: (result?.items ?? []).map((row) => ({
        ...projectPaymentCapture(row),
        orderId: String(row.orderId),
        orderCode:
          typeof row.order?.orderCode === 'string' ? row.order.orderCode : null,
        plan: this.planSnapshot(row.order?.plan),
        bankCode: row.bankCode ?? null,
        currency: 'VND' as const,
        type: 'payment' as const,
      })),
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
      totalAmount,
      currency: 'VND' as const,
    };
  }
  private planSnapshot(
    plan: { code: string; name: string; version: number } | undefined,
  ) {
    if (
      !plan ||
      typeof plan.code !== 'string' ||
      typeof plan.name !== 'string' ||
      !Number.isSafeInteger(plan.version) ||
      plan.version < 1
    )
      return null;
    return plan;
  }
}
