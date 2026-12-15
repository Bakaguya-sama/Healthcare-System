import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import { OutboxService } from '../../../../infrastructure/outbox/outbox.service';
import { BillingCommands } from '../../infrastructure/mongoose/billing-commands';
import {
  RefundStore,
  type RefundRecord,
} from '../../infrastructure/mongoose/refund-store';
import {
  PaymentOrder,
  PaymentOrderDocument,
  PaymentTransaction,
  PaymentTransactionDocument,
} from '../../domain/entities/payment.entity';
import {
  Subscription,
  SubscriptionDocument,
  SubscriptionStatus,
  SubscriptionSource,
} from '../../domain/entities/subscription.entity';
import {
  MOCK_REFUND_POLICY,
  REFUND_EVENT,
  canDecideRefund,
  mockRefundEnabled,
  refundWindow,
} from '../../domain/policies/payment-refund';
import {
  REFUND_PROVIDER,
  type RefundOutcome,
  type RefundProvider,
} from '../ports/refund-provider.port';

export function refundSummary(refund: RefundRecord) {
  return {
    id: String(refund._id),
    status: refund.status,
    amount: refund.amount,
    currency: refund.currency,
    provider: refund.provider ?? null,
    requestedAt: refund.requestedAt.toISOString(),
    ...(refund.completedAt && {
      completedAt: refund.completedAt.toISOString(),
    }),
    ...(refund.failureReason && { failureReason: refund.failureReason }),
    ...(refund.rejectionReason && { rejectionReason: refund.rejectionReason }),
  };
}

@Injectable()
export class PaymentRefundService {
  constructor(
    @InjectModel(PaymentOrder.name)
    private readonly orders: Model<PaymentOrderDocument>,
    @InjectModel(PaymentTransaction.name)
    private readonly transactions: Model<PaymentTransactionDocument>,
    @InjectModel(Subscription.name)
    private readonly subscriptions: Model<SubscriptionDocument>,
    private readonly store: RefundStore,
    private readonly commands: BillingCommands,
    private readonly outbox: OutboxService,
    private readonly config: ConfigService,
    @Inject(REFUND_PROVIDER) private readonly provider: RefundProvider,
  ) {}

  enabled() {
    return mockRefundEnabled(this.config);
  }

  private requireEnabled() {
    if (!this.enabled())
      throw new ForbiddenException({
        code: 'BILLING_REFUND_DISABLED',
        message: 'Mock refunds are disabled',
      });
  }

  private conflict(code: string) {
    return new ConflictException({
      code,
      message: 'Refund cannot proceed in its current state',
    });
  }

  private async lockOrder(id: string, session: ClientSession, owner?: string) {
    if (
      !Types.ObjectId.isValid(id) ||
      (owner !== undefined && !Types.ObjectId.isValid(owner))
    )
      throw new NotFoundException('Payment order not found');
    const order = await this.orders
      .findOneAndUpdate(
        {
          _id: new Types.ObjectId(id),
          ...(owner && { userId: new Types.ObjectId(owner) }),
        },
        { $inc: { grantRevision: 1 } },
        { session, returnDocument: 'after' },
      )
      .exec();
    if (!order) throw new NotFoundException('Payment order not found');
    return order;
  }

  async inspection(
    order: PaymentOrderDocument,
    requestedAt: Date,
    session?: ClientSession,
  ) {
    const receipts = await this.store.receipts(order, session);
    const [receipt] = receipts;
    if (order.status !== 'paid' || !receipt)
      return { reasons: ['payment_unconfirmed'] };
    if (receipts.length !== 1 || order.paymentEvidenceReview)
      return { reasons: ['payment_evidence_conflict'] };
    if (
      receipt.provider !== 'vnpay' ||
      !Number.isSafeInteger(receipt.amount) ||
      receipt.amount < 1 ||
      receipt.amount !== order.amount ||
      !receipt.signatureVerifiedAt ||
      !receipt.providerTransactionNo ||
      order.currency !== 'VND'
    )
      return { reasons: ['payment_unconfirmed'] };
    const timing = refundWindow(receipt.providerPaidAt, requestedAt);
    const reasons = timing ? [timing] : [];
    const policy = order.orderSnapshot?.refundPolicy;
    if (
      policy?.version !== MOCK_REFUND_POLICY.version ||
      policy.hours !== MOCK_REFUND_POLICY.hours ||
      policy.maxUsage !== MOCK_REFUND_POLICY.maxUsage
    )
      reasons.push('policy_missing');
    return { receipt, reasons };
  }

  private grantUsageReason(
    grant: SubscriptionDocument,
    usage: { ai?: boolean; consultation?: boolean },
  ) {
    const { benefits, activeCareProgramLimit, familyLinkLimit } =
      grant.planSnapshot;
    // These paid capabilities have no reliable usage ledger scoped to the grant.
    if (
      activeCareProgramLimit > 0 ||
      familyLinkLimit > 0 ||
      Object.values(benefits ?? {}).some(Boolean)
    )
      return 'usage_unattributed';
    if (
      usage.ai ||
      usage.consultation ||
      grant.consultationUsageCounted ||
      grant.consultationUsageReserved
    )
      return 'usage_exists';
    return undefined;
  }

  async approvalReasons(order: PaymentOrderDocument, requestedAt: Date) {
    const { reasons } = await this.inspection(order, requestedAt);
    if (reasons.length) return reasons;
    const grant = await this.subscriptions
      .findOne({ sourceOrderId: order._id })
      .exec();
    if (!grant) return [];
    const reason = this.grantUsageReason(grant, await this.store.usage(grant));
    return reason ? [reason] : [];
  }

  request(actor: string, id: string, key: string, reason: string) {
    this.requireEnabled();
    return this.commands.transaction(
      actor,
      key,
      { action: 'refund_request', id, reason },
      async (session) => {
        const order = await this.lockOrder(id, session, actor);
        if (
          await this.store.refunds.findOne({ orderId: order._id }, { session })
        )
          throw this.conflict('BILLING_REFUND_ALREADY_EXISTS');
        const requestedAt = new Date();
        const { receipt, reasons } = await this.inspection(
          order,
          requestedAt,
          session,
        );
        if (!receipt || reasons.includes('window_expired'))
          throw this.conflict(
            !receipt
              ? 'BILLING_REFUND_PAYMENT_UNVERIFIED'
              : 'BILLING_REFUND_WINDOW_EXPIRED',
          );
        const _id = new Types.ObjectId();
        const refund: RefundRecord = {
          _id,
          orderId: order._id,
          userId: order.userId,
          paymentTransactionId: receipt._id,
          amount: receipt.amount,
          currency: 'VND',
          status: 'requested',
          requestId: String(_id),
          requestedAt,
          reason,
          provider: 'mock',
          reviewReasons: reasons,
          policy: order.orderSnapshot.refundPolicy ?? {},
          usage: {},
        };
        await this.store.refunds.insertOne(refund, { session });
        await this.commands.audit(
          actor,
          order._id,
          'refund_requested',
          { refundId: String(_id), provider: 'mock' },
          session,
        );
        return refundSummary(refund);
      },
    );
  }

  decide(
    actor: string,
    id: string,
    key: string,
    action: 'approve' | 'reject',
    reason?: string,
  ) {
    this.requireEnabled();
    return this.commands.transaction(
      actor,
      key,
      { action, id, reason },
      async (session) => {
        const order = await this.lockOrder(id, session);
        const refund = await this.store.refunds.findOne(
          { orderId: order._id, provider: 'mock' },
          { session },
        );
        if (!refund) throw new NotFoundException('Mock refund not found');
        if (!canDecideRefund(refund.status, action))
          throw this.conflict('BILLING_REFUND_STATE_CONFLICT');
        const decided = {
          decidedBy: new Types.ObjectId(actor),
          decidedAt: new Date(),
        };
        if (action === 'reject') {
          const rejected = {
            ...decided,
            status: 'rejected' as const,
            rejectionReason: reason,
            completedAt: decided.decidedAt,
          };
          await this.store.refunds.updateOne(
            { _id: refund._id, status: 'requested' },
            { $set: rejected },
            { session },
          );
          await this.commands.audit(
            actor,
            order._id,
            'refund_rejected',
            { refundId: String(refund._id) },
            session,
          );
          return refundSummary({ ...refund, ...rejected });
        }

        const { receipt, reasons } = await this.inspection(
          order,
          refund.requestedAt,
          session,
        );
        if (!receipt?._id.equals(refund.paymentTransactionId) || reasons.length)
          throw this.conflict('BILLING_REFUND_REVIEW_REQUIRED');
        if (order.refundGrantState)
          throw this.conflict('BILLING_REFUND_STATE_CONFLICT');

        const grant = await this.subscriptions
          .findOne({ sourceOrderId: order._id })
          .session(session)
          .exec();
        const usage = grant ? await this.store.usage(grant, session) : {};
        if (grant) {
          const usageReason = this.grantUsageReason(grant, usage);
          if (usageReason)
            throw this.conflict('BILLING_REFUND_' + usageReason.toUpperCase());
          if (grant.status === SubscriptionStatus.ACTIVE)
            await this.subscriptions
              .updateOne(
                { _id: grant._id, status: SubscriptionStatus.ACTIVE },
                { $set: { status: SubscriptionStatus.REFUND_PAUSED } },
                { session },
              )
              .exec();
        }

        await this.orders
          .updateOne(
            { _id: order._id },
            { $set: { refundGrantState: 'held' } },
            { session },
          )
          .exec();
        const attempt = (refund.attempt ?? 0) + 1;
        const approved = {
          ...decided,
          attempt,
          status: 'approved' as const,
          reviewReasons: [],
          usage,
        };
        await this.store.refunds.updateOne(
          { _id: refund._id, status: refund.status },
          {
            $set: approved,
            $unset: { failureReason: '', completedAt: '' },
          },
          { session },
        );
        await this.commands.audit(
          actor,
          order._id,
          'refund_approved',
          { refundId: String(refund._id), attempt },
          session,
        );
        await this.outbox.enqueue(
          {
            eventType: REFUND_EVENT,
            aggregateType: 'PaymentOrder',
            aggregateId: order._id,
            payload: {
              refundId: String(refund._id),
              attempt,
              scenario:
                this.config.get<string>('BILLING_MOCK_REFUND_SCENARIO') ??
                'success',
            },
            idempotencyKey:
              REFUND_EVENT + ':' + refund._id.toHexString() + ':' + attempt,
          },
          session,
        );
        return refundSummary({
          ...refund,
          ...approved,
          failureReason: undefined,
          completedAt: undefined,
        });
      },
    );
  }

  async dispatch(refundId: string, attempt: number, scenario: string) {
    this.requireEnabled();
    const _id = new Types.ObjectId(refundId);
    const refund = await this.store.refunds.findOneAndUpdate(
      {
        _id,
        attempt,
        provider: 'mock',
        status: { $in: ['approved', 'processing'] },
      },
      { $set: { status: 'processing' } },
      { returnDocument: 'after' },
    );
    if (!refund) return;
    const outcome = await this.provider.execute({
      refundId,
      attempt,
      scenario,
      paymentTransactionId: String(refund.paymentTransactionId),
      amount: refund.amount,
      currency: refund.currency,
    });
    await this.commands.atomic(async (session) => {
      const order = await this.lockOrder(String(refund.orderId), session);
      const current = await this.store.refunds.findOne(
        { _id, attempt, status: 'processing', provider: 'mock' },
        { session },
      );
      if (!current) return;
      if (order.refundGrantState !== 'held')
        throw this.conflict('BILLING_REFUND_STATE_CONFLICT');
      const completedAt = new Date();
      await this.finishGrant(order, outcome, completedAt, session);
      const success = outcome === 'succeeded';
      await this.orders
        .updateOne(
          { _id: order._id },
          success
            ? { $set: { refundGrantState: 'refunded' } }
            : { $unset: { refundGrantState: '' } },
          { session },
        )
        .exec();
      if (success)
        await this.transactions.create(
          [
            {
              orderId: order._id,
              transactionRef: 'mock-refund:' + refundId,
              provider: 'mock',
              type: 'refund',
              status: 'succeeded',
              amount: current.amount,
              parentTransactionId: current.paymentTransactionId,
              refundedAt: completedAt,
            },
          ],
          { session },
        );
      await this.store.refunds.updateOne(
        { _id, attempt, status: 'processing' },
        {
          $set: {
            status: success ? 'succeeded' : 'failed',
            completedAt,
            ...(!success && { failureReason: outcome }),
          },
        },
        { session },
      );
      await this.commands.audit(
        String(current.decidedBy),
        order._id,
        'refund_completed',
        {
          refundId,
          attempt,
          outcome,
          provider: 'mock',
        },
        session,
      );
    });
  }

  private async finishGrant(
    order: PaymentOrderDocument,
    outcome: RefundOutcome,
    now: Date,
    session: ClientSession,
  ) {
    const grant = await this.subscriptions
      .findOne({ sourceOrderId: order._id })
      .session(session)
      .exec();
    if (outcome === 'succeeded') {
      await this.subscriptions
        .updateOne(
          { nextPlanOrderId: order._id },
          {
            $unset: {
              nextPlanId: '',
              nextPlanSnapshot: '',
              nextPlanOrderId: '',
              nextPlanStartsAt: '',
            },
          },
          { session },
        )
        .exec();
      if (grant)
        await this.subscriptions
          .updateOne(
            { _id: grant._id },
            {
              $set: {
                status: SubscriptionStatus.CANCELLED,
                cancelledAt: now,
                cancellationReason: 'payment_refunded',
              },
            },
            { session },
          )
          .exec();
      return;
    }
    if (grant?.status !== SubscriptionStatus.REFUND_PAUSED) {
      if (!grant)
        await this.outbox.enqueue(
          {
            eventType: 'subscription.grant.requested',
            aggregateType: 'PaymentOrder',
            aggregateId: order._id,
            payload: { orderId: String(order._id) },
            idempotencyKey:
              'subscription.grant.resume:' +
              order._id.toHexString() +
              ':' +
              now.getTime(),
          },
          session,
        );
      return;
    }
    let status = SubscriptionStatus.EXPIRED;
    if (grant.currentPeriodEnd > now && grant.expiresAt > now) {
      await this.subscriptions
        .updateOne(
          {
            userId: order.userId,
            status: SubscriptionStatus.ACTIVE,
            source: SubscriptionSource.FREE_GRANT,
          },
          { $set: { status: SubscriptionStatus.EXPIRED, expiresAt: now } },
          { session },
        )
        .exec();
      status = SubscriptionStatus.ACTIVE;
    }
    await this.subscriptions
      .updateOne(
        { _id: grant._id, status: SubscriptionStatus.REFUND_PAUSED },
        { $set: { status } },
        { session },
      )
      .exec();
  }
}
