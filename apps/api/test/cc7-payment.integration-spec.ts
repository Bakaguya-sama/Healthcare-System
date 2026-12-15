import { MOCK_REFUND_MIGRATION } from '../src/database/migrations/202612151000-mock-payment-refunds';
import { RefundStore } from '../src/modules/billing/infrastructure/mongoose/refund-store';
import { PaymentRefundService } from '../src/modules/billing/application/services/payment-refund.service';
import { MockRefundProvider } from '../src/modules/billing/infrastructure/mock/mock-refund.provider';
import { MOCK_REFUND_POLICY } from '../src/modules/billing/domain/policies/payment-refund';
import { AdminPaymentHistoryController } from '../src/modules/billing/presentation/controllers/admin-payment-history.controller';
import { AdminPaymentHistoryService } from '../src/modules/billing/application/services/admin-payment-history.service';
import { PAYMENT_RECEIPT_MIGRATION } from '../src/database/migrations/202612141100-payment-receipts';
import { RETIRE_BILLING_REFUND_MIGRATION } from '../src/database/migrations/202612141000-retire-billing-refund-runtime';
import { BILLING_REFUND_MIGRATION } from '../src/database/migrations/202612121000-billing-admin-refunds';
import { BillingCommands } from '../src/modules/billing/infrastructure/mongoose/billing-commands';
import { AdminBillingOrdersController } from '../src/modules/billing/presentation/controllers/admin-billing-orders.controller';
import { PlansController } from '../src/modules/billing/presentation/controllers/plans.controller';
import { PlanAdministrationService } from '../src/modules/billing/application/services/plan-administration.service';
import { AuditLog, AuditLogSchema } from '../src/modules/platform-audit/public-api';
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
import { AdminPaymentOrderReadService } from '../src/modules/billing/application/services/admin-payment-order-read.service';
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
  const managerId = new Types.ObjectId();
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
  let refunds: PaymentRefundService;
  let commands: BillingCommands;
  let scenario = 'success';

  beforeAll(async () => {
    const uri = new URL(baseMongoUri);
    uri.pathname = `/healthcare_cc7_${new ObjectId().toHexString()}`;
    connection = await createConnection(uri.toString(), { autoIndex: false, serverSelectionTimeoutMS: 5_000 }).asPromise();
    await applyRf9Outbox(connection.db!);
    await applyCc012BillingAccess(connection.db!);
    await applyCc7PaymentOrders(connection.db!);
    await PAYMENT_OPEN_ORDER_MIGRATION.up(connection.db!);
    await BILLING_REFUND_MIGRATION.up(connection.db!);
    await RETIRE_BILLING_REFUND_MIGRATION.up(connection.db!);
    await PAYMENT_RECEIPT_MIGRATION.up(connection.db!);
    await MOCK_REFUND_MIGRATION.up(connection.db!);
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
        providerPaidAt: query.providerPaidAt ? new Date(query.providerPaidAt) : undefined,
        sanitizedPayload: { callback: 'redacted' },
      })),
    };
    const audits = connection.model(AuditLog.name, AuditLogSchema) as never;
    commands = new BillingCommands(connection, audits);
    const refundStore = new RefundStore(connection);
    const config = new ConfigService({
      NODE_ENV: 'test', VNPAY_SANDBOX: true, BILLING_MOCK_REFUNDS_ENABLED: true,
    });
    jest.spyOn(config, 'get').mockImplementation((key: string) => ({
      NODE_ENV: 'test', VNPAY_SANDBOX: true, BILLING_MOCK_REFUNDS_ENABLED: true,
      BILLING_MOCK_REFUND_SCENARIO: scenario,
    })[key]);
    refunds = new PaymentRefundService(orders, transactions, subscriptions, refundStore,
      commands, outbox, config, new MockRefundProvider(config));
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
      commands,
    );
    grants = new SubscriptionPaymentGrantService(orders as never, subscriptions as never, connection);
    const createdBy = new Types.ObjectId();
    const plan = await plans.create({
      code: 'PLUS', version: 1, name: 'Plus', price: 99_000, currency: 'VND', durationDays: 30,
      aiRequestLimit: 40, aiTokenLimit: 120_000, aiQuotaPeriod: 'day', consultationLimitPerCycle: 3,
      activeCareProgramLimit: 2, benefits: {}, status: PlanStatus.PUBLISHED,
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
      { _id: adminId, role: UserRole.ADMIN, accountStatus: AccountStatus.ACTIVE, adminProfile: { adminRole: 'super_admin' } },
      { _id: managerId, role: UserRole.ADMIN, accountStatus: AccountStatus.ACTIVE, adminProfile: { adminRole: 'ai_manager' } },
    ]);
    const module = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt' })],
      controllers: [PaymentsController, AdminBillingOrdersController, AdminPaymentHistoryController, PlansController],
      providers: [
        RolesGuard,
        JwtStrategy,
        { provide: ConfigService, useValue: { getOrThrow: () => secret } },
        { provide: getModelToken(User.name), useValue: connection.model(User.name, UserSchema) },
        { provide: PaymentOrderService, useValue: payments },
        { provide: PaymentRefundService, useValue: refunds },
        { provide: AdminPaymentHistoryService, useValue: new AdminPaymentHistoryService(orders, transactions) },
        { provide: AdminPaymentOrderReadService, useValue: new AdminPaymentOrderReadService(orders, refundStore, refunds) },
        { provide: PlanAdministrationService, useValue: new PlanAdministrationService(plans, audits, commands) },
        { provide: PatientPaymentOrderReadService, useValue: new PatientPaymentOrderReadService(orders, refundStore, refunds) },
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
    await saveReceipt(renewal);
    await expect(grants.reconcilePaidOrder(String(renewal._id))).resolves.toEqual({ repaired: true });
    const active = await subscriptions.findOne({ userId: patientId, status: SubscriptionStatus.ACTIVE }).lean();
    expect(active).toMatchObject({ nextPlanOrderId: renewal._id, nextPlanStartsAt: currentPeriodEnd });
    expect(active?.currentPeriodEnd).toEqual(currentPeriodEnd);
    const admin = token(adminId, UserRole.ADMIN);
    await request(app.getHttpServer()).get(adminOrdersPath)
      .auth(admin, { type: 'bearer' }).query({ orderCode: renewal.orderCode, reconciliationStatus: 'verified' }).expect(200)
      .expect(({ body }) => expect(body.items).toEqual([expect.objectContaining({
        nextPlanStartsAt: currentPeriodEnd.toISOString(),
        reconciliationStatus: 'verified',
      })]));
    await request(app.getHttpServer()).get(adminOrdersPath + '/' + renewal._id.toHexString())
      .auth(admin, { type: 'bearer' }).expect(200)
      .expect(({ body }) => expect(body.order).toMatchObject({
        nextPlanStartsAt: currentPeriodEnd.toISOString(),
        reconciliationStatus: 'verified',
      }));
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
    await saveReceipt(order);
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
    await saveReceipt(order);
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
    await saveReceipt(recoverable);
    const result = await grants.reconcilePaidWithoutGrant(1);
    expect(result).toMatchObject({ repaired: expect.any(Number), deferred: 1, failed: 1 });
    expect(result.repaired).toBeGreaterThanOrEqual(1);
    expect(await subscriptions.exists({ sourceOrderId: recoverable._id })).toBeTruthy();
    expect(await subscriptions.exists({ sourceOrderId: blocked._id })).toBeNull();
    expect(await subscriptions.exists({ nextPlanOrderId: queued._id })).toBeTruthy();
    expect(await subscriptions.exists({ nextPlanOrderId: invalid.order._id })).toBeTruthy();
  });

  const ordersPath = '/api/v1/billing/payments/orders';
  const adminOrdersPath = '/api/v1/admin/billing/orders';
  const token = (user: Types.ObjectId, role: UserRole) => jwt.sign({ sub: String(user), role });

  it('protects new Admin routes, retires old routes, shares list filters and paginates plans', async () => {
    const patient = token(patientId, UserRole.PATIENT);
    const admin = token(adminId, UserRole.ADMIN);
    await request(app.getHttpServer()).get(adminOrdersPath).auth(token(managerId, UserRole.ADMIN), { type: 'bearer' }).expect(403);
    await request(app.getHttpServer()).get('/api/v1/billing/plans').auth(admin, { type: 'bearer' }).expect(404);
    await request(app.getHttpServer()).get(`${ordersPath}/${planId}/evidence`).auth(admin, { type: 'bearer' }).expect(404);
    await request(app.getHttpServer()).get('/api/v1/admin/billing/plans').query({ limit: 1 }).auth(admin, { type: 'bearer' }).expect(200)
      .expect(({ body }) => {
        expect(body.items).toHaveLength(1);
        expect(body.total).toBe(2);
      });
    await request(app.getHttpServer()).patch(`/api/v1/admin/billing/plans/${planId}`).auth(admin, { type: 'bearer' })
      .set('Idempotency-Key', 'patch-published').send({ name: 'Published is immutable' }).expect(409);
    await request(app.getHttpServer()).get(ordersPath).auth(patient, { type: 'bearer' }).query({ userId: String(otherId) }).expect(400);
    const foreign = await createOrder(otherId, PaymentOrderStatus.EXPIRED, 'admin-only');
    await request(app.getHttpServer()).get(ordersPath).auth(patient, { type: 'bearer' }).query({ orderCode: foreign.orderCode }).expect(200)
      .expect(({ body }) => expect(body.total).toBe(0));
    await request(app.getHttpServer()).get(adminOrdersPath).auth(admin, { type: 'bearer' }).query({ orderCode: foreign.orderCode }).expect(200)
      .expect(({ body }) => expect(body.items[0].reconciliationStatus).toBe('unconfirmed'));
  });

  it('removes the Admin reconcile route and leaves Return read-only', async () => {
    const order = await createOrder(new Types.ObjectId(), PaymentOrderStatus.EXPIRED, 'no-reconcile');
    const admin = token(adminId, UserRole.ADMIN);
    await request(app.getHttpServer()).post(`${adminOrdersPath}/${order._id}/reconcile`)
      .auth(admin, { type: 'bearer' }).set('Idempotency-Key', 'retired-action').expect(404);
    await request(app.getHttpServer()).get('/api/v1/billing/payments/vnpay/return')
      .query(callback(order, '00')).expect(200);
    expect(await orders.findById(order._id)).toMatchObject({ status: 'expired' });
    expect(await connection.db!.collection('paymenttransactions').countDocuments({ orderId: order._id })).toBe(0);
  });

  it('recovers historical QueryDr receipts and refuses paid orders without matching evidence', async () => {
    const order = await createOrder(new Types.ObjectId(), PaymentOrderStatus.PAID, 'historical-querydr');
    const missing = await createOrder(new Types.ObjectId(), PaymentOrderStatus.PAID, 'no-evidence');
    const mismatched = await createOrder(new Types.ObjectId(), PaymentOrderStatus.PAID, 'wrong-amount');
    await saveReceipt(order, 'querydr');
    await saveReceipt(mismatched, 'ipn', mismatched.amount - 1);
    for (const candidate of [missing, mismatched]) {
      await expect(grants.reconcilePaidOrder(String(candidate._id))).rejects.toMatchObject({
        response: { code: 'BILLING_PAYMENT_EVIDENCE_MISSING' },
      });
      expect(await subscriptions.countDocuments({ sourceOrderId: candidate._id })).toBe(0);
    }
    await Promise.all([
      grants.reconcilePaidOrder(String(order._id)),
      grants.reconcilePaidWithoutGrant(1),
    ]);
    expect(await subscriptions.countDocuments({ sourceOrderId: order._id })).toBe(1);
    await request(app.getHttpServer()).get('/api/v1/admin/billing/transactions')
      .auth(token(adminId, UserRole.ADMIN), { type: 'bearer' }).query({ orderCode: order.orderCode }).expect(200)
      .expect(({ body }) => expect(body).toMatchObject({ total: 1, totalAmount: order.amount }));
  });

  it('returns the same paid order after a retired refund action is requested', async () => {
    const order = await createOrder(patientId, PaymentOrderStatus.PAID, 'paid-no-refund');
    const patient = token(patientId, UserRole.PATIENT);
    const admin = token(adminId, UserRole.ADMIN);
    const id = String(order._id);
    await request(app.getHttpServer()).post(`${ordersPath}/${id}/refunds`)
      .auth(patient, { type: 'bearer' }).expect(400);
    await request(app.getHttpServer()).post(`${adminOrdersPath}/${id}/refund/approve`)
      .auth(admin, { type: 'bearer' }).set('Idempotency-Key', 'missing-refund').expect(404);
    await request(app.getHttpServer()).get(`${adminOrdersPath}/${id}`)
      .auth(admin, { type: 'bearer' }).expect(200)
      .expect(({ body }) => {
        expect(Object.keys(body)).toEqual(['order']);
        expect(body.order).toMatchObject({ id, status: 'paid' });
      });
  });
  it('keeps receipt history independent of order status and totals across all pages', async () => {
    const admin = token(adminId, UserRole.ADMIN);
    const path = '/api/v1/admin/billing/transactions';
    const day = '2026-12-14';
    const providerPaidAt = `${day}T16:59:59.000Z`;
    const transactionFrom = `${day}T00:00:00+07:00`;
    const transactionTo = '2026-12-15T00:00:00+07:00';
    const first = await createOrder(new Types.ObjectId(), PaymentOrderStatus.CREATED, 'receipt-1');
    const other = await createOrder(new Types.ObjectId(), PaymentOrderStatus.CREATED, 'receipt-2');
    const late = await createOrder(new Types.ObjectId(), PaymentOrderStatus.CREATED, 'receipt-3');
    const history = await createOrder(new Types.ObjectId(), PaymentOrderStatus.CREATED, 'receipt-no-date');
    for (const [index, order] of [first, other, late, history].entries()) {
      await expect(payments.handleIpn({
        ...callback(order, '00'),
        providerTransactionNo: String(7010 + index),
        providerPaidAt: index < 2 ? providerPaidAt : index === 2 ? '2026-12-14T17:00:00.000Z' : undefined,
      })).resolves.toMatchObject({ RspCode: '00' });
    }
    await orders.updateOne({ _id: first._id }, { $set: { status: PaymentOrderStatus.REFUNDED } });
    const page = (n: number) => request(app.getHttpServer()).get(path)
      .auth(admin, { type: 'bearer' }).query({ type: 'payment', transactionFrom, transactionTo, bankCode: 'NCB', limit: 1, page: n }).expect(200);
    const [one, two, empty] = await Promise.all([page(1), page(2), page(3)]);
    for (const reply of [one, two, empty])
      expect(reply.body).toMatchObject({ total: 2, totalAmount: 198_000, currency: 'VND', totalPages: 2 });
    expect([one.body.items[0].orderId, two.body.items[0].orderId].sort())
      .toEqual([String(first._id), String(other._id)].sort());
    expect(empty.body.items).toEqual([]);
    expect(one.body.items[0]).toMatchObject({ type: 'payment', providerPaidAt, amount: 99_000, plan: { code: 'PLUS' } });
    expect(one.body.items[0]).not.toHaveProperty('gatewayPayload');
    await request(app.getHttpServer()).get(path).auth(admin, { type: 'bearer' })
      .query({ orderCode: history.orderCode, providerTransactionNo: '7013' }).expect(200)
      .expect(({ body }) => expect(body.items).toEqual([expect.objectContaining({ providerPaidAt: null, providerTransactionNo: '7013' })]));
    await request(app.getHttpServer()).get(path).auth(admin, { type: 'bearer' })
      .query({ transactionFrom: transactionTo, transactionTo: transactionFrom }).expect(400);
    for (const removed of ['paidFrom', 'paidTo']) {
      await request(app.getHttpServer()).get(path).auth(admin, { type: 'bearer' })
        .query({ [removed]: transactionFrom }).expect(400);
    }
    await request(app.getHttpServer()).get(path).auth(admin, { type: 'bearer' })
      .query({ "status": 'failed' }).expect(400);
    await request(app.getHttpServer()).get(path).auth(token(patientId, UserRole.PATIENT), { type: 'bearer' }).expect(403);
    await request(app.getHttpServer()).get(path).auth(token(managerId, UserRole.ADMIN), { type: 'bearer' }).expect(403);
    await request(app.getHttpServer()).get(adminOrdersPath).auth(admin, { type: 'bearer' })
      .query({ orderCode: first.orderCode }).expect(200)
      .expect(({ body }) => expect(body.items[0].latestPayment).toMatchObject({ providerTransactionNo: '7010', providerPaidAt, amount: 99_000 }));
  });

  it('deduplicates review of a second capture and preserves one receipt and one grant', async () => {
    const order = await createOrder(new Types.ObjectId(), PaymentOrderStatus.CREATED, 'second-capture');
    const first = { ...callback(order, '00'), providerTransactionNo: '8111' };
    const additional = { ...first, providerTransactionNo: '8112' };
    await payments.handleIpn(first);
    const paidAt = (await orders.findById(order._id))?.paidAt;
    const replies = await Promise.all([payments.handleIpn(additional), payments.handleIpn(additional)]);
    expect(replies).toEqual(Array(2).fill(expect.objectContaining({ RspCode: '99' })));
    await expect(payments.handleIpn(additional)).resolves.toMatchObject({ RspCode: '99' });

    const foreign = await createOrder(new Types.ObjectId(), PaymentOrderStatus.CREATED, 'conflicting-capture');
    await expect(payments.handleIpn({ ...callback(foreign, '00'), providerTransactionNo: '8111' })).resolves.toMatchObject({ RspCode: '99' });
    expect(await orders.findById(foreign._id)).toMatchObject({ reconciliationStatus: 'review_required', status: 'created' });
    expect(await connection.db!.collection('paymenttransactions').countDocuments({ orderId: foreign._id })).toBe(0);
    expect(await orders.findById(order._id)).toMatchObject({ paidAt, status: 'paid', reconciliationStatus: 'review_required' });
    expect(await connection.db!.collection('paymenttransactions').countDocuments({ orderId: order._id })).toBe(1);
    const review = await connection.db!.collection('auditlogs').find({
      entityId: order._id, action: 'payment_ipn_review_required',
    }).toArray();
    expect(review).toHaveLength(1);
    expect(review[0].metadata).toEqual({ providerTransactionNo: '8112', amount: order.amount, receivedAt: expect.any(Date) });
    const admin = token(adminId, UserRole.ADMIN);
    await request(app.getHttpServer()).get('/api/v1/admin/billing/transactions')
      .auth(admin, { type: 'bearer' }).query({ orderCode: order.orderCode }).expect(200)
      .expect(({ body }) => expect(body).toMatchObject({ total: 1, totalAmount: order.amount }));
    await request(app.getHttpServer()).get(adminOrdersPath).auth(admin, { type: 'bearer' })
      .query({ orderCode: order.orderCode, reconciliationStatus: 'review_required' }).expect(200)
      .expect(({ body }) => expect(body.total).toBe(1));
    expect(await connection.db!.collection('outboxevents').countDocuments({ aggregateId: order._id, eventType: 'subscription.grant.requested' })).toBe(1);
    await grants.grantForPaidOrder(String(order._id));
    await grants.grantForPaidOrder(String(order._id));
    expect(await subscriptions.countDocuments({ sourceOrderId: order._id })).toBe(1);
  });

  it('keeps an unidentified historical receipt in review when a new provider number arrives', async () => {
    const order = await createOrder(new Types.ObjectId(), PaymentOrderStatus.PAID, 'legacy-capture');
    const captured = connection.db!.collection('paymenttransactions');
    const at = new Date();
    await captured.insertOne({
      orderId: order._id, provider: 'vnpay', transactionRef: order.orderCode,
      type: 'payment', status: 'succeeded', amount: order.amount, createdAt: at, updatedAt: at,
    });
    await expect(payments.handleIpn({ ...callback(order, '00'), providerTransactionNo: '9111' }))
      .resolves.toMatchObject({ RspCode: '99' });
    expect(await orders.findById(order._id)).toMatchObject({ status: 'paid', reconciliationStatus: 'review_required' });
    expect(await captured.countDocuments({ orderId: order._id })).toBe(1);
    expect(await captured.findOne({ orderId: order._id })).not.toHaveProperty('providerTransactionNo');
  });

  async function refundable(paidAt: Date) {
    const order = await createOrder(otherId, PaymentOrderStatus.PAID, 'mock-refund');
    await orders.updateOne({ _id: order._id }, { $set: {
      'orderSnapshot.refundPolicy': MOCK_REFUND_POLICY,
      'orderSnapshot.activeCareProgramLimit': 0,
      'orderSnapshot.familyLinkLimit': 0,
      'orderSnapshot.benefits': {},
    } });
    await connection.db!.collection('paymenttransactions').insertOne({
      orderId: order._id, provider: 'vnpay', transactionRef: order.orderCode,
      providerTransactionNo: String(Date.now()) + String(Math.floor(Math.random() * 100)).padStart(2, '0'),
      type: 'payment', status: 'succeeded', amount: order.amount, verificationSource: 'ipn',
      providerPaidAt: paidAt, createdAt: paidAt, updatedAt: paidAt, signatureVerifiedAt: paidAt,
    });
    return order;
  }

  it.each(['fail_then_success', 'timeout_then_success'])('runs mock %s then approves the same refund again', async value => {
    scenario = value;
    try {
      const order = await refundable(new Date());
      const id = String(order._id);
      const patient = token(otherId, UserRole.PATIENT);
      const admin = token(adminId, UserRole.ADMIN);
      const create = (jwtToken: string, key: string, reason = 'Synthetic refund') =>
        request(app.getHttpServer()).post(ordersPath + '/' + id + '/refunds')
          .auth(jwtToken, { type: 'bearer' }).set('Idempotency-Key', key).send({ reason });
      const approve = (jwtToken: string, key: string) =>
        request(app.getHttpServer()).post(adminOrdersPath + '/' + id + '/refund/approve')
          .auth(jwtToken, { type: 'bearer' }).set('Idempotency-Key', key);
      await create(token(patientId, UserRole.PATIENT), id).expect(404);
      const [first, replay] = await Promise.all([create(patient, id), create(patient, id)]);
      expect(first.status).toBe(201);
      expect(replay.body).toEqual(first.body);
      await create(patient, id, 'Different reason').expect(409);
      await create(patient, id + '-other').expect(409);
      const refundId = String(first.body.id);
      await approve(token(managerId, UserRole.ADMIN), id).expect(403);
      await request(app.getHttpServer()).get(adminOrdersPath).auth(admin, { type: 'bearer' })
        .query({ orderCode: order.orderCode, refundStatus: 'requested' }).expect(200)
        .expect(({ body }) => expect(body).toMatchObject({ total: 1, items: [expect.objectContaining({ refund: { ...first.body } })] }));
      await approve(admin, id + '-approve').expect(201);
      expect(await grants.grantForPaidOrder(id)).toBeNull();
      await refunds.dispatch(refundId, 1, scenario);
      const refund = () => connection.db!.collection('paymentrefunds').findOne({ orderId: order._id });
      expect(await refund()).toMatchObject({
        status: 'failed', failureReason: value === 'fail_then_success' ? 'provider_failed' : 'provider_timeout',
      });
      const result = await Promise.all([approve(admin, id + '-retry1'), approve(admin, id + '-retry2')]);
      expect(result.map(r => r.status).sort()).toEqual([201, 409]);
      await refunds.dispatch(refundId, 1, 'success');
      await Promise.all([refunds.dispatch(refundId, 2, scenario), refunds.dispatch(refundId, 2, scenario)]);
      expect(await refund()).toMatchObject({ status: 'succeeded', attempt: 2 });
      expect(await orders.findById(id)).toMatchObject({ status: 'paid', paidAt: order.paidAt });
      expect(await grants.reconcilePaidOrder(id)).toEqual({ repaired: false });
      await request(app.getHttpServer()).get('/api/v1/admin/billing/transactions')
        .auth(admin, { type: 'bearer' }).query({ orderCode: order.orderCode, limit: 1 }).expect(200)
        .expect(({ body }) => expect(body).toMatchObject({
          total: 2, incomingAmount: 99_000, outgoingAmount: 99_000, netAmount: 0,
          items: [expect.objectContaining({ provider: 'mock', type: 'refund' })],
        }));
      await request(app.getHttpServer()).get('/api/v1/admin/billing/transactions')
        .auth(admin, { type: 'bearer' }).query({ orderCode: order.orderCode, type: 'refund' }).expect(200)
        .expect(({ body }) => expect(body).toMatchObject({ total: 1, incomingAmount: 0, outgoingAmount: 99_000, netAmount: -99_000 }));
    } finally { scenario = 'success'; }
  });

  it('pauses an active grant, restores it after timeout, and cancels it after a successful retry', async () => {
    scenario = 'timeout_then_success';
    try {
      const order = await refundable(new Date());
      const id = order._id.toHexString();
      const active = await grants.grantForPaidOrder(id);
      expect(active?.sourceOrderId?.equals(order._id)).toBe(true);
      const refund = await refunds.request(String(otherId), id, id + '-request', 'Synthetic refund');
      await refunds.decide(String(adminId), id, id + '-approve', 'approve');
      expect(await subscriptions.findById(active!._id)).toMatchObject({ status: 'refund_paused' });
      expect((await effective.getEffectiveSubscription(String(otherId)))?.source).toBe('free_grant');
      await refunds.dispatch(refund.id, 1, scenario);
      expect(await subscriptions.findById(active!._id)).toMatchObject({ status: 'active' });
      await refunds.decide(String(adminId), id, id + '-retry', 'approve');
      await refunds.dispatch(refund.id, 2, scenario);
      expect(await subscriptions.findById(active!._id)).toMatchObject({ status: 'cancelled' });
      expect((await effective.getEffectiveSubscription(String(otherId)))?.source).toBe('free_grant');
    } finally { scenario = 'success'; }
  });

  it('serializes approve/reject and rolls back a rejected enqueue', async () => {
    const order = await refundable(new Date());
    const id = order._id.toHexString();
    await refunds.request(String(otherId), id, id + '-request', 'Synthetic refund');
    const failure = jest.spyOn(outbox, 'enqueue').mockRejectedValueOnce(new Error('outbox failure'));
    try {
      await expect(refunds.decide(String(adminId), id, id + '-approve', 'approve')).rejects.toThrow('outbox failure');
    } finally { failure.mockRestore(); }
    expect((await orders.findById(id).lean())?.refundGrantState).toBeUndefined();
    expect(await connection.db!.collection('paymentrefunds').findOne({ orderId: order._id })).toMatchObject({ status: 'requested' });
    const actions = await Promise.allSettled([
      refunds.decide(String(adminId), id, id + '-approve', 'approve'),
      refunds.decide(String(adminId), id, id + '-reject', 'reject', 'Synthetic rejection'),
    ]);
    expect(actions.filter(action => action.status === 'fulfilled')).toHaveLength(1);
  });

  it('keeps a legacy request readable and prevents approval without provider date and policy', async () => {
    const order = await refundable(new Date());
    const id = order._id.toHexString();
    await orders.updateOne({ _id: order._id }, { $unset: { 'orderSnapshot.refundPolicy': '' } });
    await connection.db!.collection('paymenttransactions').updateOne(
      { orderId: order._id },
      { $unset: { providerPaidAt: '' } },
    );
    await refunds.request(String(otherId), id, id + '-request', 'Synthetic historical refund');
    await request(app.getHttpServer()).get(adminOrdersPath + '/' + id)
      .auth(token(adminId, UserRole.ADMIN), { type: 'bearer' }).expect(200)
      .expect(({ body }) => expect(body.order.refund).toMatchObject({
        status: 'requested', reviewReasons: ['provider_date_missing', 'policy_missing'],
        allowedActions: ['reject'], originalPayment: { amount: order.amount, providerPaidAt: null },
      }));
    await expect(refunds.decide(String(adminId), id, id + '-approve', 'approve')).rejects.toMatchObject({ status: 409 });
  });

  it('rejects approval while the paid grant has a pending consultation reservation', async () => {
    const order = await refundable(new Date());
    const id = order._id.toHexString();
    const grant = await grants.grantForPaidOrder(id);
    await refunds.request(String(otherId), id, id + '-request', 'Synthetic refund');
    await subscriptions.updateOne({ _id: grant!._id }, { $inc: { consultationUsageReserved: 1 } });
    await expect(refunds.decide(String(adminId), id, id + '-approve', 'approve')).rejects.toMatchObject({
      response: { code: 'BILLING_REFUND_USAGE_EXISTS' },
    });
    expect(await subscriptions.findById(grant!._id)).toMatchObject({ status: 'active' });
  });

  it('prevents rollover for a held renewal and removes only its own schedule on success', async () => {
    const order = await refundable(new Date());
    const id = order._id.toHexString();
    const startsAt = new Date(Date.now() - 60_000);
    const sourceOrderId = new Types.ObjectId();
    const previous = await subscriptions.create({
      userId: otherId, planId, sourceOrderId, status: SubscriptionStatus.EXPIRED,
      source: SubscriptionSource.PAYMENT, planSnapshot: planSnapshot(), cycleNumber: 1,
      currentPeriodStart: new Date(startsAt.getTime() - 86_400_000), currentPeriodEnd: startsAt,
      startedAt: new Date(startsAt.getTime() - 86_400_000), expiresAt: startsAt,
      nextPlanId: planId, nextPlanSnapshot: order.orderSnapshot,
      nextPlanOrderId: order._id, nextPlanStartsAt: startsAt,
    });
    const refund = await refunds.request(String(otherId), id, id + '-request', 'Synthetic renewal refund');
    await refunds.decide(String(adminId), id, id + '-approve', 'approve');
    await expect(grants.reconcilePaidOrder(id)).resolves.toEqual({ repaired: false });
    expect(await subscriptions.findById(previous._id)).toMatchObject({ nextPlanOrderId: order._id });
    await refunds.dispatch(refund.id, 1, 'success');
    expect((await subscriptions.findById(previous._id).lean())?.nextPlanOrderId).toBeUndefined();
    expect(await subscriptions.findById(previous._id)).toMatchObject({ sourceOrderId, status: SubscriptionStatus.EXPIRED });
    expect(await subscriptions.findOne({ sourceOrderId: order._id })).toBeNull();
  });

  it('retries the same attempt after an audit write failure and filters the refund by recorded time', async () => {
    const order = await refundable(new Date(Date.now() - 60_000));
    const id = order._id.toHexString();
    const refund = await refunds.request(String(otherId), id, id + '-request', 'Synthetic refund');
    await refunds.decide(String(adminId), id, id + '-approve', 'approve');
    const audit = jest.spyOn(commands, 'audit').mockRejectedValueOnce(new Error('audit unavailable'));
    const collection = connection.db!.collection('paymenttransactions');
    try {
      await expect(refunds.dispatch(refund.id, 1, 'success')).rejects.toThrow('audit unavailable');
    } finally {
      audit.mockRestore();
    }
    expect(await collection.countDocuments({ orderId: order._id, type: 'refund' })).toBe(0);
    expect(await orders.findById(id)).toMatchObject({ refundGrantState: 'held' });
    await refunds.dispatch(refund.id, 1, 'success');
    const recorded = await collection.findOne({ orderId: order._id, type: 'refund' });
    expect(recorded?.refundedAt).toBeInstanceOf(Date);
    const admin = token(adminId, UserRole.ADMIN);
    const history = (params: object) => request(app.getHttpServer()).get('/api/v1/admin/billing/transactions')
      .auth(admin, { type: 'bearer' }).query({ orderCode: order.orderCode, ...params });
    const date = recorded!.refundedAt.toISOString();
    await history({ type: 'refund', transactionFrom: date }).expect(200)
      .expect(({ body }) => expect(body).toMatchObject({ total: 1, outgoingAmount: order.amount }));
    await history({ type: 'refund', transactionTo: date }).expect(200)
      .expect(({ body }) => expect(body).toMatchObject({ total: 0, items: [] }));
    await history({ transactionTo: date }).expect(200)
      .expect(({ body }) => expect(body).toMatchObject({
        total: 1, incomingAmount: order.amount, outgoingAmount: 0,
        items: [expect.objectContaining({ type: 'payment' })],
      }));
    await history({ transactionFrom: date }).expect(200)
      .expect(({ body }) => expect(body).toMatchObject({
        total: 1, incomingAmount: 0, outgoingAmount: order.amount,
        items: [expect.objectContaining({ type: 'refund', transactionAt: date })],
      }));
    await history({ page: 2, limit: 1 }).expect(200)
      .expect(({ body }) => expect(body).toMatchObject({ total: 2, items: [expect.objectContaining({ type: 'payment' })] }));
  });

  it('rejects an out-of-window refund request using the provider payment date', async () => {
    const order = await refundable(new Date(Date.now() - 8 * 86400_000));
    await request(app.getHttpServer()).post(ordersPath + '/' + order._id.toHexString() + '/refunds')
      .auth(token(otherId, UserRole.PATIENT), { type: 'bearer' })
      .set('Idempotency-Key', 'expired-refund').send({ reason: 'Synthetic refund' }).expect(409);
  });

  async function saveReceipt(order: PaymentOrderDocument, source = 'ipn', amount = order.amount) {
    const now = new Date();
    await connection.db!.collection('paymenttransactions').insertOne({
      orderId: order._id, provider: 'vnpay', transactionRef: order.orderCode,
      type: 'payment', status: 'succeeded', amount, verificationSource: source,
      createdAt: now, updatedAt: now, signatureVerifiedAt: now,
    });
  }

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
