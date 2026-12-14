import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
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

@Injectable()
export class PatientPaymentOrderReadService {
  constructor(
    @InjectModel(PaymentOrder.name)
    private readonly orders: Model<PaymentOrderDocument>,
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
      .select(PAYMENT_ORDER_FIELDS)
      .lean()
      .exec();
    if (!row)
      throw new HttpException(
        { code: 'BILLING_NOT_FOUND', message: 'Payment order not found' },
        HttpStatus.NOT_FOUND,
      );
    return projectPaymentOrder(row);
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
