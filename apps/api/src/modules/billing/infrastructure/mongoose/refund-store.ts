import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { ClientSession, Connection, Types } from 'mongoose';
import {
  PaymentTransactionStatus,
  type PaymentOrderDocument,
  type PaymentTransaction,
} from '../../domain/entities/payment.entity';
import type { RefundStatus } from '../../domain/policies/payment-refund';
import type { SubscriptionDocument } from '../../domain/entities/subscription.entity';

export interface RefundRecord {
  _id: Types.ObjectId;
  orderId: Types.ObjectId;
  userId: Types.ObjectId;
  paymentTransactionId: Types.ObjectId;
  amount: number;
  currency: 'VND';
  status: RefundStatus;
  requestId: string;
  requestedAt: Date;
  provider?: 'mock';
  reason?: string;
  policy: object;
  usage: object;
  attempt?: number;
  reviewReasons?: string[];
  decidedBy?: Types.ObjectId;
  decidedAt?: Date;
  rejectionReason?: string;
  failureReason?: string;
  completedAt?: Date;
}

@Injectable()
export class RefundStore {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  get refunds() {
    return this.connection.collection<RefundRecord>('paymentrefunds');
  }

  receipts(order: PaymentOrderDocument, session?: ClientSession) {
    return this.connection
      .collection<PaymentTransaction & { _id: Types.ObjectId }>(
        'paymenttransactions',
      )
      .find(
        {
          orderId: order._id,
          type: 'payment',
          status: PaymentTransactionStatus.SUCCEEDED,
        },
        { session },
      )
      .project<PaymentTransaction & { _id: Types.ObjectId }>({
        _id: 1,
        amount: 1,
        provider: 1,
        providerTransactionNo: 1,
        providerPaidAt: 1,
        signatureVerifiedAt: 1,
      })
      .limit(2)
      .toArray();
  }

  async usage(grant: SubscriptionDocument, session?: ClientSession) {
    const ai = await this.connection.collection('aiquotareservations').findOne(
      {
        subscriptionId: grant._id,
        status: {
          $in: ['reserved', 'committed', 'usage_reconciliation_required'],
        },
      },
      { session, projection: { _id: 1 } },
    );
    const consultation = await this.connection
      .collection('consultationusages')
      .findOne(
        {
          subscriptionId: grant._id,
          status: { $in: ['reserved', 'counted'] },
        },
        { session, projection: { _id: 1 } },
      );
    return { ai: Boolean(ai), consultation: Boolean(consultation) };
  }

  originalPayment(orderId: Types.ObjectId, id: Types.ObjectId) {
    return this.connection
      .collection<
        PaymentTransaction & { _id: Types.ObjectId }
      >('paymenttransactions')
      .findOne(
        {
          _id: id,
          orderId,
          type: 'payment',
          status: PaymentTransactionStatus.SUCCEEDED,
        },
        {
          projection: {
            _id: 1,
            amount: 1,
            providerTransactionNo: 1,
            providerPaidAt: 1,
          },
        },
      );
  }

  async forOrder(id: Types.ObjectId) {
    return this.refunds.findOne(
      { orderId: id },
      {
        projection: {
          _id: 1,
          status: 1,
          amount: 1,
          currency: 1,
          provider: 1,
          requestedAt: 1,
          completedAt: 1,
          failureReason: 1,
          rejectionReason: 1,
          reviewReasons: 1,
          attempt: 1,
          reason: 1,
          paymentTransactionId: 1,
          decidedBy: 1,
          decidedAt: 1,
          policy: 1,
        },
      },
    );
  }
}
