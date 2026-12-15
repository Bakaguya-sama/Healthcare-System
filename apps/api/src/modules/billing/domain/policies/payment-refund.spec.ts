import { mockRefundEnabled, refundWindow } from './payment-refund';

describe('mock refund policy', () => {
  const enabled = {
    VNPAY_SANDBOX: true,
    BILLING_MOCK_REFUNDS_ENABLED: true,
  };

  it('requires explicit enablement and Sandbox in every runtime mode', () => {
    const evaluate = (settings: Record<string, unknown>) =>
      mockRefundEnabled({ get: (key) => settings[key] });

    expect(evaluate(enabled)).toBe(true);
    for (const NODE_ENV of ['development', 'test', 'staging', 'production']) {
      expect(evaluate({ ...enabled, NODE_ENV })).toBe(true);
    }
    expect(evaluate({ ...enabled, VNPAY_SANDBOX: false })).toBe(false);
    expect(evaluate({ ...enabled, BILLING_MOCK_REFUNDS_ENABLED: false })).toBe(
      false,
    );
  });

  it('includes exactly 168 hours and requires a verified provider date', () => {
    const paidAt = new Date('2026-12-01T00:00:00Z');
    const windowEnd = paidAt.getTime() + 168 * 3_600_000;
    expect(refundWindow(paidAt, new Date(windowEnd))).toBeUndefined();
    expect(refundWindow(paidAt, new Date(windowEnd + 1))).toBe(
      'window_expired',
    );
    expect(refundWindow(undefined, paidAt)).toBe('provider_date_missing');
    expect(refundWindow(paidAt, new Date(paidAt.getTime() - 1))).toBe(
      'provider_date_invalid',
    );
  });
});
