export const REFUND_STATUSES = [
  'requested',
  'approved',
  'processing',
  'succeeded',
  'failed',
  'rejected',
  'manual_review',
] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];
export const REFUND_EVENT = 'billing.mock-refund.requested.v1';

export const MOCK_REFUND_POLICY = {
  version: 'mock-full-v1',
  hours: 168,
  maxUsage: 0,
} as const;

export function refundWindow(paidAt: Date | undefined, requestedAt: Date) {
  if (!paidAt || !Number.isFinite(paidAt.getTime()))
    return 'provider_date_missing';
  const age = requestedAt.getTime() - paidAt.getTime();
  if (age < 0) return 'provider_date_invalid';
  return age > MOCK_REFUND_POLICY.hours * 3_600_000
    ? 'window_expired'
    : undefined;
}

export function canDecideRefund(
  status: RefundStatus,
  action: 'approve' | 'reject',
) {
  return (
    status === 'requested' || (action === 'approve' && status === 'failed')
  );
}

export function mockRefundEnabled(config: { get(key: string): unknown }) {
  return (
    config.get('VNPAY_SANDBOX') === true &&
    config.get('BILLING_MOCK_REFUNDS_ENABLED') === true
  );
}
