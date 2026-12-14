import { VnpayPaymentGatewayAdapter } from './vnpay-payment-gateway.adapter';

describe('VnpayPaymentGatewayAdapter', () => {
  const config = {
    get: jest.fn(
      (key: string) =>
        ({
          VNPAY_ENABLED: true,
          VNPAY_RETURN_URL: 'https://app.example/payment-result',
        })[key],
    ),
    getOrThrow: jest.fn(() => 'https://app.example/payment-result'),
  };
  it('converts server-side VND to VNPAY minor units', () => {
    const vnpay = { buildPaymentUrl: jest.fn(() => 'https://sandbox/payment') };
    const adapter = new VnpayPaymentGatewayAdapter(
      config as never,
      vnpay as never,
    );
    expect(
      adapter.createPaymentUrl({
        orderCode: 'PAY1',
        amount: 10_000,
        ipAddress: '127.0.0.1',
        expiresAt: new Date('2026-10-22T00:15:00Z'),
      }),
    ).toBe('https://sandbox/payment');
    expect(vnpay.buildPaymentUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        vnp_TxnRef: 'PAY1',
        vnp_Amount: 10_000,
        vnp_IpAddr: '127.0.0.1',
        vnp_ExpireDate: 20261022071500,
      }),
    );
  });
  it('accepts only the configured merchant and converts signed GMT+7 payment dates', async () => {
    const settings = new Map([['VNPAY_TMN_CODE', 'TESTSHOP']]);
    const adapter = new VnpayPaymentGatewayAdapter(
      settings as never,
      {
        verifyIpnCall: jest
          .fn()
          .mockReturnValue({ isVerified: true, isSuccess: true }),
      } as never,
    );
    const ipn = {
      vnp_TmnCode: 'TESTSHOP',
      vnp_ResponseCode: '00',
      vnp_TransactionStatus: '00',
      vnp_TransactionNo: '1234',
      vnp_PayDate: '20261215000000',
    };
    await expect(adapter.verifyNotification(ipn)).resolves.toMatchObject({
      verified: true,
      successful: true,
      providerPaidAt: new Date('2026-12-14T17:00:00.000Z'),
    });
    await expect(
      adapter.verifyNotification({ ...ipn, vnp_TmnCode: 'OTHER' }),
    ).resolves.toMatchObject({ verified: false });
    await expect(
      adapter.verifyNotification({ ...ipn, vnp_TransactionStatus: '01' }),
    ).resolves.toMatchObject({ successful: false });
    await expect(
      adapter.verifyNotification({ ...ipn, vnp_PayDate: '20260229000000' }),
    ).resolves.not.toHaveProperty('providerPaidAt');
  });
  it('does not treat an unverified callback as successful', async () => {
    const vnpay = {
      verifyIpnCall: jest
        .fn()
        .mockResolvedValue({ isVerified: false, isSuccess: true }),
    };
    const adapter = new VnpayPaymentGatewayAdapter(
      config as never,
      vnpay as never,
    );
    await expect(
      adapter.verifyNotification({
        vnp_TxnRef: 'PAY1',
        vnp_Amount: '1000000',
        vnp_SecureHash: 'forged',
      }),
    ).resolves.toMatchObject({
      verified: false,
      successful: false,
      orderCode: 'PAY1',
      amount: 1_000_000,
    });
  });
});
