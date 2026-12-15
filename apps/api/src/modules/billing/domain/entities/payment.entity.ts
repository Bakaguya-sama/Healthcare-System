import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import {
  OPEN_PAYMENT_STATUSES,
  PaymentOrderStatus,
  PaymentTransactionStatus,
} from '../policies/payment-order';
export {
  PaymentOrderStatus,
  PaymentTransactionStatus,
} from '../policies/payment-order';
import type { PlanSnapshot } from './plan.entity';

export type PaymentOrderDocument = HydratedDocument<PaymentOrder>;
export type PaymentTransactionDocument = HydratedDocument<PaymentTransaction>;

@Schema({ timestamps: true, collection: 'paymentorders' })
export class PaymentOrder {
  @Prop({ type: Types.ObjectId, required: true, ref: 'User' })
  userId!: Types.ObjectId;
  @Prop({ type: Types.ObjectId, required: true, ref: 'Plan' })
  planId!: Types.ObjectId;
  @Prop({ required: true, unique: true, maxlength: 64 }) orderCode!: string;
  @Prop({ required: true, unique: true, maxlength: 128 })
  idempotencyKey!: string;
  @Prop({ type: MongooseSchema.Types.Mixed, required: true })
  orderSnapshot!: PlanSnapshot & {
    price: number;
    currency: string;
  };
  @Prop({ required: true, min: 1 }) amount!: number;
  @Prop({ required: true, default: 'VND', maxlength: 8 }) currency!: string;
  @Prop({ required: true, type: String, enum: PaymentOrderStatus })
  status!: PaymentOrderStatus;
  @Prop({ required: true }) expiresAt!: Date;
  @Prop() grantRevision?: number;
  @Prop({ enum: ['held', 'refunded'], type: String }) refundGrantState?:
    | 'held'
    | 'refunded';
  @Prop() checkoutCreatedAt?: Date;
  @Prop({ type: String }) reconciliationStatus?:
    | 'verified'
    | 'unconfirmed'
    | 'review_required';
  @Prop() paidAt?: Date;
  @Prop({ type: Boolean }) paymentEvidenceReview?: boolean;
  @Prop() cancelledAt?: Date;
  @Prop({ type: Types.ObjectId, ref: 'User' }) cancelledBy?: Types.ObjectId;
  @Prop({ maxlength: 64 }) cancellationReason?: string;
}
export const PaymentOrderSchema = SchemaFactory.createForClass(PaymentOrder);
PaymentOrderSchema.index(
  { orderCode: 1 },
  { name: 'orderCode_1', unique: true },
);
PaymentOrderSchema.index(
  { idempotencyKey: 1 },
  { name: 'idempotencyKey_1', unique: true },
);
PaymentOrderSchema.index(
  { userId: 1, status: 1, createdAt: -1 },
  { name: 'userId_1_status_1_createdAt_-1' },
);
PaymentOrderSchema.index(
  { userId: 1, createdAt: -1, _id: -1 },
  { name: 'userId_1_createdAt_-1__id_-1' },
);
PaymentOrderSchema.index(
  { userId: 1, status: 1, createdAt: -1, _id: -1 },
  { name: 'userId_1_status_1_createdAt_-1__id_-1' },
);
PaymentOrderSchema.index(
  { userId: 1 },
  {
    name: 'userId_1_open_payment_unique',
    unique: true,
    partialFilterExpression: { status: { $in: OPEN_PAYMENT_STATUSES } },
  },
);
PaymentOrderSchema.index({ status: 1, _id: 1 }, { name: 'status_1__id_1' });
PaymentOrderSchema.index({ expiresAt: 1 }, { name: 'expiresAt_1' });

@Schema({ timestamps: true, collection: 'paymenttransactions' })
export class PaymentTransaction {
  @Prop({ type: Types.ObjectId, required: true, ref: PaymentOrder.name })
  orderId!: Types.ObjectId;
  @Prop({ required: true, default: 'vnpay', maxlength: 32 }) provider!: string;
  @Prop({ required: true, unique: true, maxlength: 64 })
  transactionRef!: string;
  @Prop({ unique: true, sparse: true, maxlength: 64 })
  providerTransactionNo?: string;
  @Prop({ required: true, min: 1 }) amount!: number;
  @Prop({ required: true, type: String, enum: PaymentTransactionStatus })
  status!: PaymentTransactionStatus;
  @Prop({
    type: String,
    required: true,
    default: 'payment',
    enum: ['payment', 'refund'],
  })
  type!: 'payment' | 'refund';
  @Prop({ type: Types.ObjectId }) parentTransactionId?: Types.ObjectId;
  @Prop() refundedAt?: Date;
  @Prop() providerPaidAt?: Date;
  @Prop({ type: String, enum: ['ipn', 'querydr'] })
  verificationSource?: 'ipn' | 'querydr';
  @Prop({ maxlength: 16 }) responseCode?: string;
  @Prop({ maxlength: 32 }) bankCode?: string;
  @Prop() ipnReceivedAt?: Date;
  @Prop() signatureVerifiedAt?: Date;
  @Prop({ type: MongooseSchema.Types.Mixed }) gatewayPayload?: Record<
    string,
    string
  >;
}
export const PaymentTransactionSchema =
  SchemaFactory.createForClass(PaymentTransaction);
PaymentTransactionSchema.index(
  { transactionRef: 1 },
  { name: 'transactionRef_1', unique: true },
);
PaymentTransactionSchema.index(
  { providerTransactionNo: 1 },
  { name: 'providerTransactionNo_1', unique: true, sparse: true },
);
PaymentTransactionSchema.index(
  { orderId: 1, createdAt: 1 },
  { name: 'orderId_1_createdAt_1' },
);
PaymentTransactionSchema.index(
  { type: 1, status: 1, providerPaidAt: -1, _id: -1 },
  { name: 'payment_history_by_date' },
);
