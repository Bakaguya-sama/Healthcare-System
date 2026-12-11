import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Connection, Model, Types } from 'mongoose';
import { ConfigService } from '@nestjs/config';
import { OutboxService } from '../../../../infrastructure/outbox/outbox.service';
import {
  Plan,
  PlanDocument,
  snapshotPlan,
} from '../../domain/entities/plan.entity';
import {
  PaymentOrder,
  PaymentOrderDocument,
  PaymentOrderStatus,
  PaymentTransaction,
  PaymentTransactionDocument,
  PaymentTransactionStatus,
} from '../../domain/entities/payment.entity';
import { PAYMENT_PROVIDER } from '../ports/payment-provider.port';
import type { PaymentProviderPort } from '../ports/payment-provider.port';
import { Inject } from '@nestjs/common';
import { PaymentQrService } from '../../infrastructure/qr/payment-qr.service';
import {
  Subscription,
  SubscriptionDocument,
  SubscriptionSource,
  SubscriptionStatus,
} from '../../domain/entities/subscription.entity';

import {
  OPEN_PAYMENT_STATUSES,
  PAID_IPN_SOURCE_STATUSES,
  paymentOrderStatusAt,
} from '../../domain/policies/payment-order';
import { publishedPlanFilter } from '../../infrastructure/mongoose/published-plan-filter';

@Injectable()
export class PaymentOrderService {
  constructor(
    @InjectModel(Plan.name) private readonly plans: Model<PlanDocument>,
    @InjectModel(PaymentOrder.name)
    private readonly orders: Model<PaymentOrderDocument>,
    @InjectModel(PaymentTransaction.name)
    private readonly transactions: Model<PaymentTransactionDocument>,
    @InjectConnection() private readonly connection: Connection,
    private readonly outbox: OutboxService,
    private readonly config: ConfigService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProviderPort,
    private readonly paymentQr: PaymentQrService,
    @InjectModel(Subscription.name)
    private readonly subscriptions?: Model<SubscriptionDocument>,
  ) {}
  async create(
    userId: string,
    planId: string,
    idempotencyKey: string,
    ipAddress: string,
  ) {
    if (!this.config.get<boolean>('VNPAY_ENABLED')) {
      throw new BadRequestException('VNPAY payments are not available');
    }
    if (!Types.ObjectId.isValid(userId) || !Types.ObjectId.isValid(planId))
      throw new BadRequestException('Invalid payment order identifier');
    if (!idempotencyKey?.trim())
      throw new BadRequestException('Idempotency-Key header is required');
    const key = idempotencyKey.trim();
    const patientId = new Types.ObjectId(userId);
    const existing = await this.orders.findOne({ idempotencyKey: key }).exec();
    if (existing) return this.replay(existing, patientId, planId, ipAddress);

    const now = new Date();
    await this.orders
      .updateMany(
        {
          userId: patientId,
          status: { $in: OPEN_PAYMENT_STATUSES },
          expiresAt: { $lte: now },
        },
        { $set: { status: PaymentOrderStatus.EXPIRED } },
      )
      .exec();
    const open = await this.findOpenOrder(patientId);
    if (open) {
      const retry = await this.orders.findOne({ idempotencyKey: key }).exec();
      if (retry) return this.replay(retry, patientId, planId, ipAddress);
      throw this.openOrderConflict(open._id);
    }
    const hasScheduledPlanChange = await this.subscriptions
      ?.exists({
        userId: patientId,
        status: SubscriptionStatus.ACTIVE,
        source: SubscriptionSource.PAYMENT,
        nextPlanOrderId: { $exists: true },
        nextPlanStartsAt: { $gt: now },
      })
      .exec();
    if (hasScheduledPlanChange) {
      const retry = await this.orders.findOne({ idempotencyKey: key }).exec();
      if (retry) return this.replay(retry, patientId, planId, ipAddress);
      const open = await this.findOpenOrder(patientId);
      if (open) throw this.openOrderConflict(open._id);
      throw new ConflictException('A plan change is already scheduled');
    }
    const plan = await this.plans
      .findOne({
        _id: planId,
        ...publishedPlanFilter(now),
      })
      .exec();
    if (!plan || plan.price <= 0 || plan.currency !== 'VND')
      throw new BadRequestException('Plan is not available for VNPAY payment');

    const expiresAt = new Date(now.getTime() + 15 * 60_000);
    const orderCode = `PAY${now.getTime()}${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    let order: PaymentOrderDocument;
    try {
      order = await this.orders.create({
        userId: patientId,
        planId: plan._id,
        orderCode,
        idempotencyKey: key,
        orderSnapshot: {
          ...snapshotPlan(plan),
          price: plan.price,
          currency: plan.currency,
        },
        amount: plan.price,
        currency: plan.currency,
        status: PaymentOrderStatus.CREATED,
        expiresAt,
      });
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
      const retry = await this.orders.findOne({ idempotencyKey: key }).exec();
      if (retry) return this.replay(retry, patientId, planId, ipAddress);
      const open = await this.findOpenOrder(patientId);
      if (open) throw this.openOrderConflict(open._id);
      throw new ConflictException('Unable to create payment order');
    }
    return this.urlFor(order, ipAddress);
  }

  private findOpenOrder(patientId: Types.ObjectId) {
    return this.orders
      .findOne({
        userId: patientId,
        status: { $in: OPEN_PAYMENT_STATUSES },
        expiresAt: { $gt: new Date() },
      })
      .select('_id')
      .lean()
      .exec();
  }

  private openOrderConflict(orderId: Types.ObjectId) {
    return new ConflictException({
      code: 'BILLING_ORDER_ALREADY_OPEN',
      message: 'A payment order is already open',
      details: { orderId: String(orderId) },
    });
  }

  private replay(
    order: PaymentOrderDocument,
    patientId: Types.ObjectId,
    planId: string,
    ipAddress: string,
  ) {
    if (!order.userId.equals(patientId) || !order.planId.equals(planId))
      throw new ConflictException({
        code: 'BILLING_IDEMPOTENCY_CONFLICT',
        message: 'Idempotency key is already in use',
      });
    return this.urlFor(order, ipAddress);
  }

  private async urlFor(order: PaymentOrderDocument, ipAddress: string) {
    const withoutPayment = { paymentUrl: null, paymentQrDataUrl: null };
    if (
      !OPEN_PAYMENT_STATUSES.includes(
        paymentOrderStatusAt(order.status, order.expiresAt, new Date()),
      )
    )
      return { order, ...withoutPayment };

    const paymentUrl = this.provider.createPaymentUrl({
      orderCode: order.orderCode,
      amount: order.amount,
      ipAddress,
      expiresAt: order.expiresAt,
    });
    const paymentQrDataUrl = await this.paymentQr.toDataUrl(paymentUrl);
    await this.orders
      .updateOne(
        {
          _id: order._id,
          status: PaymentOrderStatus.CREATED,
          expiresAt: { $gt: new Date() },
        },
        { $set: { status: PaymentOrderStatus.PENDING } },
      )
      .exec();
    const latest = await this.orders.findById(order._id).orFail().exec();
    if (
      !OPEN_PAYMENT_STATUSES.includes(
        paymentOrderStatusAt(latest.status, latest.expiresAt, new Date()),
      )
    )
      return { order: latest, ...withoutPayment };
    return { order: latest, paymentUrl, paymentQrDataUrl };
  }

  async cancel(userId: string, orderId: string) {
    if (!Types.ObjectId.isValid(orderId))
      throw new BadRequestException('Invalid order ID');
    const now = new Date();
    const order = await this.orders
      .findOneAndUpdate(
        {
          _id: orderId,
          userId: new Types.ObjectId(userId),
          status: { $in: OPEN_PAYMENT_STATUSES },
          expiresAt: { $gt: now },
        },
        {
          $set: {
            status: PaymentOrderStatus.CANCELLED,
            cancelledAt: now,
            cancelledBy: new Types.ObjectId(userId),
            cancellationReason: 'user_cancelled',
          },
        },
        { returnDocument: 'after' },
      )
      .exec();
    if (!order) throw new NotFoundException('Unpaid order not found');
    return order;
  }

  async handleIpn(query: Record<string, string | undefined>) {
    let notification;
    try {
      notification = await this.provider.verifyNotification(query);
    } catch {
      // A malformed callback must receive VNPAY's invalid-signature response,
      // not a 500 that could trigger provider retries or disclose internals.
      return { RspCode: '97', Message: 'Invalid signature' };
    }
    if (!notification.verified)
      return { RspCode: '97', Message: 'Invalid signature' };
    if (!notification.orderCode || !notification.amount)
      return { RspCode: '01', Message: 'Order not found' };
    return this.connection.transaction(async (session) => {
      const order = await this.orders
        .findOne({ orderCode: notification.orderCode })
        .session(session);
      if (!order) return { RspCode: '01', Message: 'Order not found' };
      if (notification.amount !== order.amount * 100)
        return { RspCode: '04', Message: 'Invalid amount' };
      const now = new Date();
      const confirm = { RspCode: '00', Message: 'Confirm Success' };
      const previous = await this.transactions
        .findOne({ transactionRef: order.orderCode })
        .session(session);
      if (
        !notification.successful &&
        previous?.status === PaymentTransactionStatus.SUCCEEDED
      )
        return confirm;

      // Both outcomes conditionally write the order before creating transaction evidence.
      const changed = await this.orders
        .updateOne(
          {
            _id: order._id,
            status: {
              $in: notification.successful
                ? PAID_IPN_SOURCE_STATUSES
                : OPEN_PAYMENT_STATUSES,
            },
          },
          {
            $set: notification.successful
              ? { status: PaymentOrderStatus.PAID, paidAt: now }
              : {
                  status:
                    paymentOrderStatusAt(order.status, order.expiresAt, now) ===
                    PaymentOrderStatus.EXPIRED
                      ? PaymentOrderStatus.EXPIRED
                      : PaymentOrderStatus.FAILED,
                },
          },
          { session },
        )
        .exec();
      if (!changed.modifiedCount) return confirm;

      if (previous?.status !== PaymentTransactionStatus.SUCCEEDED) {
        const evidence = {
          status: notification.successful
            ? PaymentTransactionStatus.SUCCEEDED
            : PaymentTransactionStatus.FAILED,
          ...(notification.successful && notification.providerTransactionNo
            ? { providerTransactionNo: notification.providerTransactionNo }
            : {}),
          responseCode: notification.responseCode,
          bankCode: notification.bankCode,
          ipnReceivedAt: now,
          signatureVerifiedAt: now,
          gatewayPayload: notification.sanitizedPayload,
        };
        if (previous)
          await this.transactions
            .updateOne(
              {
                _id: previous._id,
                status: { $ne: PaymentTransactionStatus.SUCCEEDED },
              },
              { $set: evidence },
              { session },
            )
            .exec();
        else
          await this.transactions.create(
            [
              {
                orderId: order._id,
                provider: 'vnpay',
                transactionRef: order.orderCode,
                amount: order.amount,
                ...evidence,
              },
            ],
            { session },
          );
      }

      if (notification.successful)
        await this.outbox.enqueue(
          {
            eventType: 'subscription.grant.requested',
            aggregateType: 'PaymentOrder',
            aggregateId: order._id,
            payload: { orderId: String(order._id) },
            idempotencyKey: `subscription.grant.requested.${order._id}`,
          },
          session,
        );
      return confirm;
    });
  }
}
