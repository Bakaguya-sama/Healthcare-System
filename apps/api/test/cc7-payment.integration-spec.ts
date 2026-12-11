import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { HttpExceptionFilter } from '../src/core/filters/http-exception.filter';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { getModelToken } from '@nestjs/mongoose';
import { PassportModule } from '@nestjs/passport';
import { AccountStatus, UserRole } from '../src/core/domain/user.enums';
import { JwtStrategy } from '../src/modules/authentication/infrastructure/strategies/jwt.strategy';
import { User, UserSchema } from '../src/modules/users/domain/entities/users/user.schema';
import { RolesGuard } from '../src/core/guards/roles.guard';
import { PAYMENT_OPEN_ORDER_MIGRATION } from '../src/database/migrations/202612111000-payment-open-order';
import { FreeSubscriptionGrantService } from '../src/modules/billing/application/services/free-subscription-grant.service';
import { PatientPaymentOrderReadService } from '../src/modules/billing/application/services/patient-payment-order-read.service';
import { PaymentEvidenceService } from '../src/modules/billing/application/services/payment-evidence.service';
import { PaymentsController } from '../src/modules/billing/presentation/controllers/payments.controller';
import { ObjectId } from 'mongodb';
import { Connection, createConnection, Model, Types } from 'mongoose';
import { applyCc012BillingAccess } from '../src/database/migrations/202610151000-cc012-billing-access';
import { applyCc7PaymentOrders } from '../src/database/migrations/202610231000-cc7-payment-orders';
import { applyRf9Outbox } from '../src/database/migrations/202609182500-rf9-outbox';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { OutboxEvent, OutboxEventSchema } from '../src/infrastructure/outbox/entities/outbox-event.entity';
import { PaymentOrderService } from '../src/modules/billing/application/services/payment-order.service';
import { SubscriptionPaymentGrantService } from '../src/modules/billing/application/services/subscription-payment-grant.service';
import { Plan, PlanDocument, PlanSchema, PlanStatus } from '../src/modules/billing/domain/entities/plan.entity';
import { PaymentOrder, PaymentOrderDocument, PaymentOrderSchema, PaymentOrderStatus, PaymentTransaction, PaymentTransactionDocument, PaymentTransactionSchema } from '../src/modules/billing/domain/entities/payment.entity';
import { Subscription, SubscriptionDocument, SubscriptionSchema, SubscriptionSource, SubscriptionStatus } from '../src/modules/billing/domain/entities/subscription.entity';

jest.setTimeout(30_000);

const baseMongoUri = process.env.TEST_MONGODB_URI ?? 'mongodb://127.0.0.1:27018/healthcare_cc7_test?replicaSet=rs0&directConnection=true';

describe('CC-7 payment state machine and grant recovery', () => {
  const patientId = new Types.ObjectId();
  const otherId = new Types.ObjectId();
  const adminId = new Types.ObjectId();
  const secret = 'synthetic-billing-http-test-signing-key';
  const jwt = new JwtService({ secret });
  let app: INestApplication;
  let outbox: OutboxService;
  let effective: FreeSubscriptionGrantService;
  let connection: Connection;
  let plans: Model<PlanDocument>;
  let orders: Model<PaymentOrderDocument>;
  let subscriptions: Model<SubscriptionDocument>;
  let payments: PaymentOrderService;
  let grants: SubscriptionPaymentGrantService;
  let planId: Types.ObjectId;

  beforeAll(async () => {
    const uri = new URL(baseMongoUri);
    uri.pathname = `/healthcare_cc7_${new ObjectId().toHexString()}`;
    connection = await createConnection(uri.toString(), { autoIndex: false, serverSelectionTimeoutMS: 5_000 }).asPromise();
    await applyRf9Outbox(connection.db!);
    await applyCc012BillingAccess(connection.db!);
    await applyCc7PaymentOrders(connection.db!);
    await PAYMENT_OPEN_ORDER_MIGRATION.up(connection.db!);
    plans = connection.model<PlanDocument>(Plan.name, PlanSchema);
    orders = connection.model<PaymentOrderDocument>(PaymentOrder.name, PaymentOrderSchema);
    const transactions = connection.model<PaymentTransactionDocument>(PaymentTransaction.name, PaymentTransactionSchema);
    subscriptions = connection.model<SubscriptionDocument>(Subscription.name, SubscriptionSchema);
    outbox = new OutboxService(connection.model(OutboxEvent.name, OutboxEventSchema) as never);
    const provider = {
      createPaymentUrl: jest.fn(() => 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html?test=1'),
      verifyNotification: jest.fn(async (query: Record<string, string | undefined>) => ({
        verified: query.signature === 'valid',
        successful: query.success === '00',
        orderCode: query.orderCode,
        amount: Number(query.amount),
        providerTransactionNo: query.providerTransactionNo,
        responseCode: query.success,
        bankCode: 'NCB',
        sanitizedPayload: { callback: 'redacted' },
      })),
    };
    payments = new PaymentOrderService(
      plans as never,
      orders as never,
      transactions as never,
      connection,
      outbox,
      { get: jest.fn((key: string) => key === 'VNPAY_ENABLED') } as never,
      provider,
      { toDataUrl: jest.fn(async () => 'data:image/png;base64,test') } as never,
      subscriptions as never,
    );
    grants = new SubscriptionPaymentGrantService(orders as never, subscriptions as never, connection);
    const createdBy = new Types.ObjectId();
    const plan = await plans.create({
      code: 'PLUS', version: 1, name: 'Plus', price: 99_000, currency: 'VND', durationDays: 30,
      aiRequestLimit: 40, aiTokenLimit: 120_000, aiQuotaPeriod: 'day', consultationLimitPerCycle: 3,
      activeCareProgramLimit: 2, benefits: {}, refundPolicy: {}, status: PlanStatus.PUBLISHED,
      createdBy, publishedBy: createdBy, publishedAt: new Date(),
    });
    planId = plan._id;
    await plans.create({
      ...plan.toObject(), _id: new Types.ObjectId(), code: 'FREE',
      name: 'Free', price: 0, aiRequestLimit: 5,
    });
    effective = new FreeSubscriptionGrantService(plans as never, subscriptions as never, grants);
    await connection.collection('users').insertMany([
      { _id: patientId, role: UserRole.PATIENT, accountStatus: AccountStatus.ACTIVE },
      { _id: otherId, role: UserRole.PATIENT, accountStatus: AccountStatus.ACTIVE },
      { _id: adminId, role: UserRole.ADMIN, accountStatus: AccountStatus.ACTIVE },
    ]);
    const module = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt' })],
      controllers: [PaymentsController],
      providers: [
        RolesGuard,
        JwtStrategy,
        { provide: ConfigService, useValue: { getOrThrow: () => secret } },
        { provide: getModelToken(User.name), useValue: connection.model(User.name, UserSchema) },
        { provide: PaymentOrderService, useValue: payments },
        { provide: PaymentEvidenceService, useValue: {} },
        { provide: PatientPaymentOrderReadService, useValue: new PatientPaymentOrderReadService(orders) },
      ],
    }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalFilters(new HttpExceptionFilter());
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    if (!connection) return;
    await connection.dropDatabase();
    await connection.close();
  });

  it('rejects invalid signatures without creating a payment transaction', async () => {
    await expect(payments.handleIpn({ signature: 'invalid', success: '00', orderCode: 'UNKNOWN', amount: '9900000' })).resolves.toEqual({ RspCode: '97', Message: 'Invalid signature' });
    expect(await connection.db!.collection('paymenttransactions').countDocuments()).toBe(0);
  });

  it('accepts a late valid IPN once, deduplicates its replay, then reconciles a missing grant', async () => {
    const patientId = new Types.ObjectId();
    const order = await createOrder(patientId, PaymentOrderStatus.CANCELLED, 'late-ipn');
    const query = {
      signature: 'valid', success: '00', orderCode: order.orderCode, amount: '9900000', providerTransactionNo: 'late-provider-transaction',
    };
    await expect(payments.handleIpn(query)).resolves.toEqual({ RspCode: '00', Message: 'Confirm Success' });
    await expect(payments.handleIpn(query)).resolves.toEqual({ RspCode: '00', Message: 'Confirm Success' });
    expect(await orders.findById(order._id).lean()).toMatchObject({ status: PaymentOrderStatus.PAID });
    expect(await connection.db!.collection('paymenttransactions').countDocuments({ orderId: order._id })).toBe(1);
    expect(await connection.db!.collection('outboxevents').countDocuments({ 'payload.orderId': String(order._id) })).toBe(1);

    await expect(grants.reconcilePaidOrder(String(order._id))).resolves.toEqual({ repaired: true });
    await expect(grants.reconcilePaidOrder(String(order._id))).resolves.toEqual({ repaired: false });
    expect(await subscriptions.findOne({ sourceOrderId: order._id, status: SubscriptionStatus.ACTIVE }).lean()).toBeTruthy();
  });

  it('queues a paid renewal at the existing period end without overwriting it', async () => {
    const patientId = new Types.ObjectId();
    const currentPeriodEnd = new Date(Date.now() + 7 * 86_400_000);
    await subscriptions.create({
      userId: patientId, planId, sourceOrderId: new Types.ObjectId(), status: SubscriptionStatus.ACTIVE,
      source: SubscriptionSource.PAYMENT, planSnapshot: planSnapshot(), cycleNumber: 1,
      currentPeriodStart: new Date(), currentPeriodEnd, startedAt: new Date(), expiresAt: currentPeriodEnd,
    });
    const renewal = await createOrder(patientId, PaymentOrderStatus.PAID, 'renewal');
    await expect(grants.reconcilePaidOrder(String(renewal._id))).resolves.toEqual({ repaired: true });
    const active = await subscriptions.findOne({ userId: patientId, status: SubscriptionStatus.ACTIVE }).lean();
    expect(active).toMatchObject({ nextPlanOrderId: renewal._id, nextPlanStartsAt: currentPeriodEnd });
    expect(active?.currentPeriodEnd).toEqual(currentPeriodEnd);
  });

  const confirm = { RspCode: '00', Message: 'Confirm Success' };

  function callback(order: PaymentOrderDocument, success: string) {
    return {
      signature: 'valid', success, orderCode: order.orderCode, amount: '9900000',
      providerTransactionNo: `fixture-${order._id}`,
    };
  }

  it('keeps successful evidence when a failure and success arrive in either order', async () => {
    for (const first of ['00', '24']) {
      const order = await createOrder(new Types.ObjectId(), PaymentOrderStatus.PENDING, 'ipn-ordering');
      expect(await payments.handleIpn(callback(order, first))).toEqual(confirm);
      expect((await orders.findById(order._id))?.status).toBe(first === '00' ? 'paid' : 'failed');
      expect(await payments.handleIpn(callback(order, first === '00' ? '24' : '00'))).toEqual(confirm);
      expect(await orders.findById(order._id).lean()).toMatchObject({ status: 'paid' });
      expect(await connection.db!.collection('paymenttransactions').findOne({ orderId: order._id })).toMatchObject({
        status: 'succeeded', responseCode: '00',
      });
      expect(await connection.db!.collection('outboxevents').countDocuments({ 'payload.orderId': String(order._id) })).toBe(1);
    }
  });

  it('rolls back expiry-to-paid and transaction evidence if enqueue fails', async () => {
    const order = await createOrder(new Types.ObjectId(), PaymentOrderStatus.EXPIRED, 'ipn-rollback');
    const enqueue = jest.spyOn(outbox, 'enqueue').mockRejectedValueOnce(new Error('fixture rollback'));
    try {
      await expect(payments.handleIpn(callback(order, '00'))).rejects.toThrow('fixture rollback');
      expect((await orders.findById(order._id))?.status).toBe('expired');
      expect(await connection.db!.collection('paymenttransactions').countDocuments({ orderId: order._id })).toBe(0);
    } finally {
      enqueue.mockRestore();
    }
    expect(await payments.handleIpn(callback(order, '00'))).toEqual(confirm);
    expect((await orders.findById(order._id))?.status).toBe('paid');
  });

  it('protects checkout across concurrent HTTP requests and projects expiry, ownership and mutations', async () => {
    const patient = jwt.sign({ sub: String(patientId), role: UserRole.PATIENT });
    const other = jwt.sign({ sub: String(otherId), role: UserRole.PATIENT });
    const admin = jwt.sign({ sub: String(adminId), role: UserRole.ADMIN });
    const path = '/api/v1/billing/payments/orders';
    const create = (key: string, plan = planId) => request(app.getHttpServer())
      .post(path).set('Authorization', `Bearer ${patient}`).set('Idempotency-Key', key).send({ planId: String(plan) });
    await request(app.getHttpServer()).get(path).expect(401);
    const keys = ['http-1', 'http-2'];
    const results = await Promise.all(keys.map((key) => create(key)));
    expect(results.map((result) => result.status).sort()).toEqual([201, 409]);
    const index = results.findIndex((result) => result.status === 201);
    const body = results[index].body;
    const orderId = body.order.id;
    expect(body.order).toMatchObject({ status: 'pending', plan: { code: 'PLUS' } });
    expect(body.order.idempotencyKey).toBeUndefined();
    expect(body.order.orderSnapshot).toBeUndefined();
    expect(results[1 - index].body).toMatchObject({ code: 'BILLING_ORDER_ALREADY_OPEN', details: { orderId } });
    expect((await create(keys[index])).body.order.id).toBe(orderId);
    expect((await create(keys[index], new Types.ObjectId())).body.code).toBe('BILLING_IDEMPOTENCY_CONFLICT');
    await request(app.getHttpServer()).get(`${path}/${orderId}`).set('Authorization', `Bearer ${other}`).expect(404);
    await request(app.getHttpServer()).get(`${path}/${orderId}`).set('Authorization', `Bearer ${admin}`).expect(403);

    await orders.updateOne({ _id: orderId }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    await request(app.getHttpServer()).get(`${path}/${orderId}`).set('Authorization', `Bearer ${patient}`).expect(200)
      .expect(({ body }) => expect(body.status).toBe('expired'));
    await request(app.getHttpServer()).get(path).set('Authorization', `Bearer ${patient}`).query({ status: 'pending' }).expect(200)
      .expect(({ body }) => expect(body.total).toBe(0));
    await request(app.getHttpServer()).get(path).set('Authorization', `Bearer ${patient}`).query({ status: 'expired' }).expect(200)
      .expect(({ body }) => expect(body.items[0].id).toBe(orderId));
    await request(app.getHttpServer()).post(`${path}/${orderId}/cancel`).set('Authorization', `Bearer ${patient}`).expect(404);
    expect((await create(keys[index])).body).toMatchObject({ order: { status: 'expired' }, paymentUrl: null, paymentQrDataUrl: null });

    const same = await Promise.all([create('http-after-expiry'), create('http-after-expiry')]);
    expect(same.map(result => result.status)).toEqual([201, 201]);
    expect(same[0].body.order.id).toBe(same[1].body.order.id);
    await request(app.getHttpServer()).post(`${path}/${same[0].body.order.id}/cancel`).set('Authorization', `Bearer ${patient}`).expect(201)
      .expect(({ body }) => {
        expect(body.status).toBe('cancelled');
        expect(body.cancelledBy).toBeUndefined();
      });
  });

  it('reconciles competing valid failure/success callbacks without replacing successful evidence', async () => {
    const order = await createOrder(new Types.ObjectId(), PaymentOrderStatus.PENDING, 'concurrent-ipn');
    const result = await Promise.all([
      payments.handleIpn(callback(order, '24')),
      payments.handleIpn(callback(order, '00')),
      payments.handleIpn(callback(order, '00')),
    ]);
    expect(result).toEqual([confirm, confirm, confirm]);
    expect((await orders.findById(order._id))?.status).toBe('paid');
    expect(await connection.db!.collection('paymenttransactions').countDocuments({ orderId: order._id, status: 'succeeded' })).toBe(1);
    expect(await connection.db!.collection('outboxevents').countDocuments({ 'payload.orderId': String(order._id) })).toBe(1);
  });

  it('preserves historical live checkouts when migration detects duplicate owners', async () => {
    const db = connection.getClient().db(`${connection.name}_migration`);
    try {
      const orders = db.collection('paymentorders');
      const userId = new ObjectId();
      const future = new Date(Date.now() + 60_000);
      const expired = new Date(Date.now() - 1000);
      const docs = await orders.insertMany([
        { userId, status: 'created', expiresAt: expired },
        { userId, status: 'created', expiresAt: future },
        { userId, status: 'pending', expiresAt: future },
      ]);
      await expect(PAYMENT_OPEN_ORDER_MIGRATION.up(db)).rejects.toThrow('BILLING_MULTIPLE_OPEN_ORDERS');
      expect(await orders.countDocuments({ userId, status: { $in: ['created', 'pending'] } })).toBe(2);
      expect((await orders.findOne({ _id: docs.insertedIds[0] }))?.status).toBe('expired');
      await orders.updateOne({ _id: docs.insertedIds[1] }, { $set: { expiresAt: expired } });
      await PAYMENT_OPEN_ORDER_MIGRATION.up(db);
      await PAYMENT_OPEN_ORDER_MIGRATION.up(db);
      await expect(orders.insertOne({ userId, status: 'pending', expiresAt: future })).rejects.toMatchObject({ code: 11000 });
      expect(await orders.countDocuments({ userId })).toBe(3);
    } finally {
      await db.dropDatabase();
    }
  });

  it('rejects a published plan before effectiveFrom', async () => {
    await plans.updateOne({ _id: planId }, { $set: { effectiveFrom: new Date(Date.now() + 60_000) } });
    try {
      await expect(payments.create(String(new Types.ObjectId()), String(planId), 'future', '127.0.0.1')).rejects.toMatchObject({ status: 400 });
    } finally {
      await plans.updateOne({ _id: planId }, { $unset: { effectiveFrom: '' } });
    }
  });

  async function queuedRenewal(patientId: Types.ObjectId, startsAt: Date) {
    const order = await createOrder(patientId, PaymentOrderStatus.PAID, 'due-renewal');
    const previous = await subscriptions.create({
      userId: patientId, planId, sourceOrderId: new Types.ObjectId(), status: SubscriptionStatus.ACTIVE,
      source: SubscriptionSource.PAYMENT, planSnapshot: planSnapshot(), cycleNumber: 1,
      currentPeriodStart: new Date(startsAt.getTime() - 86_400_000), currentPeriodEnd: startsAt,
      startedAt: new Date(startsAt.getTime() - 86_400_000), expiresAt: startsAt,
      nextPlanId: planId, nextPlanSnapshot: order.orderSnapshot,
      nextPlanOrderId: order._id, nextPlanStartsAt: startsAt,
    });
    return { order, previous };
  }

  it('activates exactly one grant at the boundary with concurrent reads and worker replay', async () => {
    const patientId = new Types.ObjectId();
    const startsAt = new Date(Date.now() - 86_400_000);
    const { order, previous } = await queuedRenewal(patientId, startsAt);
    await Promise.all([
      effective.getEffectiveSubscription(String(patientId), startsAt),
      effective.getEffectiveSubscription(String(patientId)),
      grants.grantForPaidOrder(String(order._id)),
    ]);
    expect(await subscriptions.countDocuments({ sourceOrderId: order._id })).toBe(1);
    expect(await effective.getEffectiveSubscription(String(patientId))).toMatchObject({
      sourceOrderId: order._id, startedAt: startsAt,
      expiresAt: new Date(startsAt.getTime() + 30 * 86_400_000),
    });
    const old = await subscriptions.findById(previous._id);
    expect(old?.status).toBe(SubscriptionStatus.EXPIRED);
    expect(old?.nextPlanOrderId).toBeUndefined();
    await expect(grants.reconcilePaidOrder(String(order._id))).resolves.toEqual({ repaired: false });
  });

  it('returns the same immediate grant when both workers receive the same paid order', async () => {
    const patientId = new Types.ObjectId();
    const order = await createOrder(patientId, PaymentOrderStatus.PAID, 'immediate-race');
    const results = await Promise.all([
      grants.grantForPaidOrder(String(order._id)),
      grants.grantForPaidOrder(String(order._id)),
    ]);
    expect(results[0]?._id).toEqual(results[1]?._id);
    expect(await subscriptions.countDocuments({ userId: patientId, sourceOrderId: order._id })).toBe(1);
  });

  it('preserves an elapsed purchased period as history before resolving FREE', async () => {
    const patientId = new Types.ObjectId();
    const startsAt = new Date(Date.now() - 31 * 86_400_000);
    const { order, previous } = await queuedRenewal(patientId, startsAt);
    await subscriptions.updateOne({ _id: previous._id }, { $set: { status: 'expired' } });
    expect((await effective.getEffectiveSubscription(String(patientId)))?.source).toBe('free_grant');
    expect(await subscriptions.findOne({ sourceOrderId: order._id })).toMatchObject({
      startedAt: startsAt, status: 'expired', expiresAt: new Date(startsAt.getTime() + 30 * 86_400_000),
    });
  });

  it('advances past existing grants, occupied slots and invalid schedules in small batches', async () => {
    const blockedPatient = new Types.ObjectId();
    const startsAt = new Date(Date.now() + 86_400_000);
    const { order: queued } = await queuedRenewal(blockedPatient, startsAt);
    const blocked = await createOrder(blockedPatient, PaymentOrderStatus.EXPIRED, 'slot-occupied');
    await payments.handleIpn(callback(blocked, '00'));
    await expect(grants.grantForPaidOrder(String(blocked._id))).rejects.toMatchObject({ status: 409 });
    const invalid = await queuedRenewal(new Types.ObjectId(), new Date(Date.now() - 1000));
    await subscriptions.updateOne({ _id: invalid.previous._id }, { $unset: { nextPlanStartsAt: 1 } });
    const recoverable = await createOrder(new Types.ObjectId(), PaymentOrderStatus.PAID, 'later-candidate');
    const result = await grants.reconcilePaidWithoutGrant(1);
    expect(result).toMatchObject({ repaired: expect.any(Number), deferred: 1, failed: 1 });
    expect(result.repaired).toBeGreaterThanOrEqual(1);
    expect(await subscriptions.exists({ sourceOrderId: recoverable._id })).toBeTruthy();
    expect(await subscriptions.exists({ sourceOrderId: blocked._id })).toBeNull();
    expect(await subscriptions.exists({ nextPlanOrderId: queued._id })).toBeTruthy();
    expect(await subscriptions.exists({ nextPlanOrderId: invalid.order._id })).toBeTruthy();
  });

  async function createOrder(userId: Types.ObjectId, status: PaymentOrderStatus, suffix: string) {
    return orders.create({
      userId, planId, orderCode: `PAY_CC7_${suffix}_${new Types.ObjectId().toHexString()}`,
      idempotencyKey: `cc7-${suffix}-${new Types.ObjectId().toHexString()}`,
      orderSnapshot: { ...planSnapshot(), price: 99_000, currency: 'VND' }, amount: 99_000, currency: 'VND', status,
      expiresAt: new Date(Date.now() + 15 * 60_000), ...(status === PaymentOrderStatus.PAID ? { paidAt: new Date() } : {}),
    });
  }

  function planSnapshot() {
    return {
      code: 'PLUS', version: 1, name: 'Plus', durationDays: 30, aiRequestLimit: 40, aiTokenLimit: 120_000,
      aiQuotaPeriod: 'day' as const, consultationLimitPerCycle: 3, activeCareProgramLimit: 2, benefits: {},
    };
  }
});
