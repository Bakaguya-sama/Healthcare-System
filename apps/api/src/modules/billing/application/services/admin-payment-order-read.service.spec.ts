import { Types } from 'mongoose';
import { PaymentOrderStatus } from '../../domain/policies/payment-order';
import { AdminPaymentOrderReadService } from './admin-payment-order-read.service';

describe('AdminPaymentOrderReadService', () => {
  const orderId = new Types.ObjectId();
  const userId = new Types.ObjectId();
  const date = new Date('2026-12-14T00:00:00Z');
  const order = {
    _id: orderId,
    userId,
    orderCode: 'SYNTHETIC_ORDER',
    amount: 100_000,
    currency: 'VND',
    status: PaymentOrderStatus.PAID,
    orderSnapshot: { code: 'PLUS', name: 'Plus', version: 1, internal: true },
    createdAt: date,
    updatedAt: date,
    expiresAt: date,
    paidAt: date,
    idempotencyKey: 'internal',
    reconciliationStatus: 'verified',
  };

  function setup(row: object | null) {
    const aggregate = jest.fn(() => ({ exec: async () => (row ? [row] : []) }));
    return {
      service: new AdminPaymentOrderReadService({ aggregate } as never),
      aggregate,
    };
  }

  it('returns only safe order fields, including for historical refund states', async () => {
    const { service } = setup({
      ...order,
      status: PaymentOrderStatus.REFUNDED,
      refundStatus: 'succeeded',
    });
    expect(await service.get(String(orderId))).toEqual({
      order: {
        id: String(orderId),
        userId: String(userId),
        orderCode: order.orderCode,
        status: PaymentOrderStatus.REFUNDED,
        amount: order.amount,
        currency: order.currency,
        plan: { code: 'PLUS', name: 'Plus', version: 1 },
        expiresAt: date.toISOString(),
        createdAt: date.toISOString(),
        updatedAt: date.toISOString(),
        paidAt: date.toISOString(),
        reconciliationStatus: 'verified',
      },
    });
  });

  it('returns 404 for an invalid or missing order', async () => {
    const { service, aggregate } = setup(null);
    await expect(service.get('invalid')).rejects.toMatchObject({ status: 404 });
    expect(aggregate).not.toHaveBeenCalled();
    await expect(service.get(String(orderId))).rejects.toMatchObject({
      status: 404,
    });
  });
});
