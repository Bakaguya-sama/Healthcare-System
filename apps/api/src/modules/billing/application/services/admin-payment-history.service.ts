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
  transactionFrom?: string;
  transactionTo?: string;
  type?: 'payment' | 'refund';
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
    transactionFrom,
    transactionTo,
    type,
    orderCode,
    providerTransactionNo,
    bankCode,
  }: PaymentHistoryQuery) {
    const transactionStart = transactionFrom
      ? new Date(transactionFrom)
      : undefined;
    const transactionEnd = transactionTo ? new Date(transactionTo) : undefined;
    if (
      (transactionStart && !Number.isFinite(transactionStart.getTime())) ||
      (transactionEnd && !Number.isFinite(transactionEnd.getTime())) ||
      (transactionStart && transactionEnd && transactionStart >= transactionEnd)
    )
      throw new BadRequestException(
        'Invalid transactionFrom/transactionTo range',
      );

    const order = orderCode
      ? await this.orders.findOne({ orderCode }).select('_id').lean().exec()
      : undefined;
    const result =
      orderCode && !order
        ? undefined
        : await listPaymentHistory(this.transactions, {
            page,
            limit,
            ...(type && { type }),
            ...((transactionStart || transactionEnd) && {
              transactionAt: {
                ...(transactionStart && { $gte: transactionStart }),
                ...(transactionEnd && { $lt: transactionEnd }),
              },
            }),
            ...(providerTransactionNo && { providerTransactionNo }),
            ...(bankCode && { bankCode }),
            ...(order && { orderId: order._id }),
          });
    const totals = result?.totals[0];
    const total = totals?.count ?? 0;
    const incomingAmount = totals?.incoming ?? 0;
    const outgoingAmount = totals?.outgoing ?? 0;
    const netAmount = incomingAmount - outgoingAmount;
    if (
      ![incomingAmount, outgoingAmount, netAmount].every(Number.isSafeInteger)
    )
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
        type: row.type,
        provider: row.provider,
        transactionAt: row.transactionAt?.toISOString() ?? null,
        parentTransactionId: row.parentTransactionId?.toHexString() ?? null,
      })),
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
      totalAmount: incomingAmount,
      incomingAmount,
      outgoingAmount,
      netAmount,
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
