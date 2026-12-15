import {
  HttpException,
  HttpStatus,
  Injectable,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { PageResult } from '../../../../common/pagination';
import {
  PaymentOrder,
  PaymentOrderDocument,
} from '../../domain/entities/payment.entity';
import {
  PAYMENT_ORDER_FIELDS,
  paymentOrderPage,
  type PaymentOrderQuery,
} from '../../infrastructure/mongoose/payment-order-query';
import { projectPaymentOrder } from './payment-order-view';

import { RefundStore } from '../../infrastructure/mongoose/refund-store';
import { PaymentRefundService, refundSummary } from './payment-refund.service';

@Injectable()
export class PatientPaymentOrderReadService {
  constructor(
    @InjectModel(PaymentOrder.name)
    private readonly orders: Model<PaymentOrderDocument>,
    @Optional() private readonly refunds?: RefundStore,
    @Optional() private readonly refundCommands?: PaymentRefundService,
  ) {}

  async list(
    patientId: string,
    query: PaymentOrderQuery,
  ): Promise<PageResult<ReturnType<typeof projectPaymentOrder>>> {
    const now = new Date();
    const { filter, sort, skip } = paymentOrderPage(
      query,
      now,
      this.objectId(patientId),
    );
    const [rows, total] = await Promise.all([
      this.orders
        .find(filter)
        .select(PAYMENT_ORDER_FIELDS)
        .sort(sort)
        .skip(skip)
        .limit(query.limit)
        .lean()
        .exec(),
      this.orders.countDocuments(filter).exec(),
    ]);

    return {
      items: rows.map((row) => projectPaymentOrder(row, now)),
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
    };
  }

  /**
   * BILL-05 is deliberately served by the same projection boundary as BILL-04.
   * PaymentOrder is a persistence aggregate and carries idempotency, provider,
   * grant and reconciliation-adjacent data that a Patient must never receive.
   */
  async get(patientId: string, orderId: string) {
    const userId = this.objectId(patientId);
    if (!Types.ObjectId.isValid(orderId))
      throw new HttpException(
        { code: 'BILLING_NOT_FOUND', message: 'Payment order not found' },
        HttpStatus.NOT_FOUND,
      );

    const row = await this.orders
      .findOne({ _id: new Types.ObjectId(orderId), userId })
      .select(PAYMENT_ORDER_FIELDS + ' paymentEvidenceReview')
      .lean()
      .exec();
    if (!row)
      throw new HttpException(
        { code: 'BILLING_NOT_FOUND', message: 'Payment order not found' },
        HttpStatus.NOT_FOUND,
      );
    const order = projectPaymentOrder(row);
    if (!this.refunds || !this.refundCommands) return order;
    const refund = await this.refunds.forOrder(row._id);
    const candidate =
      !refund && order.status === 'paid' && this.refundCommands.enabled()
        ? await this.refundCommands.inspection(
            row as PaymentOrderDocument,
            new Date(),
          )
        : undefined;
    return {
      ...order,
      ...(refund && { refund: refundSummary(refund) }),
      allowedActions:
        candidate?.receipt && !candidate.reasons.includes('window_expired')
          ? ['request_refund']
          : [],
    };
  }

  private objectId(value: string): Types.ObjectId {
    if (!Types.ObjectId.isValid(value))
      throw new HttpException(
        { code: 'BILLING_FORBIDDEN', message: 'Billing access is forbidden' },
        HttpStatus.FORBIDDEN,
      );
    return new Types.ObjectId(value);
  }
}
