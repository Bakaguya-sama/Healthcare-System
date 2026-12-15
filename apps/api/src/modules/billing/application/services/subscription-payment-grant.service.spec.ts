import { SubscriptionPaymentGrantService } from './subscription-payment-grant.service';
import { NotFoundException } from '@nestjs/common';

describe('SubscriptionPaymentGrantService', () => {
  it('rejects a grant command without a paid order', async () => {
    const orders = { findOne: jest.fn(() => ({ session: jest.fn().mockResolvedValue(null) })) };
    const connection = { transaction: async (operation: (session: object) => Promise<unknown>) => operation({}) };
    const service = new SubscriptionPaymentGrantService(orders as never, {} as never, connection as never);

    await expect(service.grantForPaidOrder('missing')).rejects.toBeInstanceOf(NotFoundException);
    expect(orders.findOne).toHaveBeenCalledWith({ _id: 'missing', status: 'paid' });
  });
});
