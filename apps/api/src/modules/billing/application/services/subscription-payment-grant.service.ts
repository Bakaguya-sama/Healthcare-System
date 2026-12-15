import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { ClientSession, Connection, Model, Types } from 'mongoose';
import {
  duePaymentSchedule,
  scanUnfulfilledPaymentOrders,
} from '../../infrastructure/mongoose/payment-grant-queries';
import {
  PaymentOrder,
  PaymentOrderDocument,
  PaymentOrderStatus,
  PaymentTransactionStatus,
} from '../../domain/entities/payment.entity';
import {
  Subscription,
  SubscriptionDocument,
  SubscriptionSource,
  SubscriptionStatus,
} from '../../domain/entities/subscription.entity';

const queuedFields = {
  nextPlanId: '',
  nextPlanSnapshot: '',
  nextPlanOrderId: '',
  nextPlanStartsAt: '',
};

@Injectable()
export class SubscriptionPaymentGrantService {
  private readonly logger = new Logger(SubscriptionPaymentGrantService.name);

  constructor(
    @InjectModel(PaymentOrder.name)
    private readonly orders: Model<PaymentOrderDocument>,
    @InjectModel(Subscription.name)
    private readonly subscriptions: Model<SubscriptionDocument>,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  async activateDuePlan(userId: Types.ObjectId, now: Date) {
    if (!(await this.subscriptions.exists(duePaymentSchedule(userId, now))))
      return null;
    return this.grantTransaction((session) =>
      this.activateScheduledGrant(userId, now, session),
    );
  }

  async grantForPaidOrder(orderId: string) {
    return (await this.applyPaidOrder(orderId)).grant;
  }

  private async grantTransaction<T>(
    operation: (session: ClientSession) => Promise<T>,
  ): Promise<T> {
    try {
      return await this.connection.transaction(operation);
    } catch (error) {
      // Competing creation of the first active grant can surface as a duplicate
      // rather than a write conflict. Re-read the winner in a fresh transaction.
      if ((error as { code?: number }).code !== 11000) throw error;
      return this.connection.transaction(operation);
    }
  }

  private async applyPaidOrder(orderId: string, deferOccupiedSlot = false) {
    return this.grantTransaction(async (session) => {
      const order = await this.orders
        .findOne({ _id: orderId, status: PaymentOrderStatus.PAID })
        .session(session);
      if (!order) throw new NotFoundException('Paid order not found');
      if (order.refundGrantState) return { grant: null, repaired: false };
      await this.orders
        .updateOne(
          { _id: order._id },
          { $inc: { grantRevision: 1 } },
          { session },
        )
        .exec();
      await this.requirePaymentEvidence(order, session);
      const granted = await this.subscriptions
        .findOne({ sourceOrderId: order._id })
        .session(session);
      if (granted) return { grant: granted, repaired: false };
      const now = new Date();
      if (await this.pausedPaidGrant(order.userId, now, session)) {
        if (deferOccupiedSlot) return { grant: null, repaired: false };
        throw new ConflictException('Another paid grant is temporarily paused');
      }
      const activated = await this.activateScheduledGrant(
        order.userId,
        now,
        session,
      );
      if (activated?.sourceOrderId?.equals(order._id))
        return { grant: activated, repaired: true };

      const active = await this.subscriptions
        .findOne({
          userId: order.userId,
          status: SubscriptionStatus.ACTIVE,
        })
        .session(session);
      if (
        active?.source === SubscriptionSource.PAYMENT &&
        active.currentPeriodEnd > now &&
        active.expiresAt > now
      ) {
        if (active.nextPlanOrderId?.equals(order._id))
          return { grant: active, repaired: false };
        if (active.nextPlanOrderId) {
          if (deferOccupiedSlot) return { grant: null, repaired: false };
          throw new ConflictException('A plan change is already scheduled');
        }

        const grant = await this.subscriptions
          .findOneAndUpdate(
            {
              _id: active._id,
              status: SubscriptionStatus.ACTIVE,
              nextPlanOrderId: { $exists: false },
            },
            {
              $set: {
                nextPlanId: order.planId,
                nextPlanSnapshot: order.orderSnapshot,
                nextPlanOrderId: order._id,
                nextPlanStartsAt: active.currentPeriodEnd,
              },
            },
            { returnDocument: 'after', session },
          )
          .orFail()
          .exec();
        return { grant, repaired: true };
      }

      if (active)
        await this.subscriptions
          .updateOne(
            {
              _id: active._id,
              status: SubscriptionStatus.ACTIVE,
              nextPlanOrderId: { $exists: false },
            },
            {
              $set: {
                status: SubscriptionStatus.EXPIRED,
                expiresAt: active.expiresAt > now ? now : active.expiresAt,
              },
            },
            { session },
          )
          .exec();
      const grant = await this.createPaidGrant(order, now, now, session);
      return { grant, repaired: true };
    });
  }

  private async activateScheduledGrant(
    userId: Types.ObjectId,
    now: Date,
    session: ClientSession,
  ) {
    if (await this.pausedPaidGrant(userId, now, session)) return null;
    // Expired predecessors may still hold a paid renewal from before this fix.
    const previous = await this.subscriptions
      .findOne(duePaymentSchedule(userId, now))
      .sort({ nextPlanStartsAt: 1, _id: 1 })
      .session(session);
    if (!previous) return null;

    const order = await this.orders
      .findOne({
        _id: previous.nextPlanOrderId,
        userId,
        planId: previous.nextPlanId,
        status: PaymentOrderStatus.PAID,
      })
      .session(session);
    if (order?.refundGrantState) return null;
    const start = previous.nextPlanStartsAt;
    if (
      !order ||
      !previous.nextPlanSnapshot ||
      !start ||
      start.getTime() !== previous.currentPeriodEnd.getTime()
    )
      throw new ServiceUnavailableException({
        code: 'BILLING_SCHEDULE_INVALID',
        message: 'Scheduled subscription cannot be activated',
      });

    await this.orders
      .updateOne(
        { _id: order._id },
        { $inc: { grantRevision: 1 } },
        { session },
      )
      .exec();
    await this.requirePaymentEvidence(order, session);
    const existing = await this.subscriptions
      .findOne({ sourceOrderId: order._id })
      .session(session);
    const active = await this.subscriptions
      .findOne({ userId, status: SubscriptionStatus.ACTIVE })
      .session(session);
    const end = this.periodEnd(order, start);
    if (!existing && active && !active._id.equals(previous._id) && end > now) {
      if (active.source !== SubscriptionSource.FREE_GRANT)
        throw new ServiceUnavailableException({
          code: 'BILLING_SCHEDULE_OVERLAP',
          message: 'Scheduled subscription requires reconciliation',
        });
      await this.subscriptions
        .updateOne(
          {
            _id: active._id,
            status: SubscriptionStatus.ACTIVE,
            source: SubscriptionSource.FREE_GRANT,
          },
          { $set: { status: SubscriptionStatus.EXPIRED, expiresAt: now } },
          { session },
        )
        .exec();
    }

    await this.subscriptions
      .findOneAndUpdate(
        {
          _id: previous._id,
          nextPlanOrderId: order._id,
          nextPlanStartsAt: start,
        },
        {
          $set: {
            status:
              previous.status === SubscriptionStatus.ACTIVE ||
              previous.status === SubscriptionStatus.REFUND_PAUSED
                ? SubscriptionStatus.EXPIRED
                : previous.status,
          },
          $unset: queuedFields,
        },
        { session },
      )
      .orFail()
      .exec();
    return existing ?? this.createPaidGrant(order, start, now, session);
  }

  private pausedPaidGrant(
    userId: Types.ObjectId,
    now: Date,
    session: ClientSession,
  ) {
    return this.subscriptions
      .exists({
        userId,
        source: SubscriptionSource.PAYMENT,
        status: SubscriptionStatus.REFUND_PAUSED,
        currentPeriodEnd: { $gt: now },
        expiresAt: { $gt: now },
      })
      .session(session);
  }

  private async requirePaymentEvidence(
    order: PaymentOrderDocument,
    session: ClientSession,
  ) {
    const evidence = await this.connection
      .collection('paymenttransactions')
      .findOne(
        {
          orderId: order._id,
          amount: order.amount,
          provider: 'vnpay',
          type: 'payment',
          status: PaymentTransactionStatus.SUCCEEDED,
        },
        { session, projection: { _id: 1 } },
      );
    if (!evidence)
      throw new ServiceUnavailableException({
        code: 'BILLING_PAYMENT_EVIDENCE_MISSING',
        message: 'Payment evidence is unavailable',
      });
  }

  private periodEnd(order: PaymentOrderDocument, start: Date) {
    const days = order.orderSnapshot?.durationDays;
    const end = new Date(start.getTime() + days * 86_400_000);
    if (
      !Number.isSafeInteger(days) ||
      days < 1 ||
      !Number.isFinite(end.getTime())
    )
      throw new ServiceUnavailableException({
        code: 'BILLING_SCHEDULE_INVALID',
        message: 'Paid plan duration is unavailable',
      });
    return end;
  }

  private async createPaidGrant(
    order: PaymentOrderDocument,
    start: Date,
    now: Date,
    session: ClientSession,
  ) {
    const end = this.periodEnd(order, start);
    const [grant] = await this.subscriptions.create(
      [
        {
          userId: order.userId,
          planId: order.planId,
          sourceOrderId: order._id,
          status:
            end > now ? SubscriptionStatus.ACTIVE : SubscriptionStatus.EXPIRED,
          source: SubscriptionSource.PAYMENT,
          planSnapshot: order.orderSnapshot,
          cycleNumber: 1,
          currentPeriodStart: start,
          currentPeriodEnd: end,
          startedAt: start,
          expiresAt: end,
        },
      ],
      { session },
    );
    return grant;
  }

  async reconcilePaidWithoutGrant(limit = 100) {
    const batchSize = Math.max(1, Math.min(100, limit));
    const candidates = scanUnfulfilledPaymentOrders(
      this.orders,
      this.subscriptions.collection.name,
      new Date(),
      batchSize,
    );
    let repaired = 0;
    let deferred = 0;
    let failed = 0;
    for await (const order of candidates) {
      const orderId = String(order._id);
      try {
        const result = await this.applyPaidOrder(orderId, true);
        if (result.repaired) repaired += 1;
        if (!result.grant) {
          deferred += 1;
          this.logger.warn({ code: 'BILLING_GRANT_SLOT_OCCUPIED', orderId });
        }
      } catch (error) {
        failed += 1;
        const response =
          error instanceof ServiceUnavailableException
            ? error.getResponse()
            : null;
        const code =
          response && typeof response === 'object' && 'code' in response
            ? response.code
            : 'BILLING_GRANT_RECONCILIATION_FAILED';
        this.logger.warn({ code, orderId });
      }
    }
    return { repaired, deferred, failed };
  }

  async reconcilePaidOrder(orderId: string) {
    const { repaired } = await this.applyPaidOrder(orderId);
    return { repaired };
  }
}
