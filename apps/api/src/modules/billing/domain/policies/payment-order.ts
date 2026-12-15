export enum PaymentOrderStatus {
  CREATED = 'created',
  PENDING = 'pending',
  PROCESSING = 'processing',
  PAID = 'paid',
  EXPIRED = 'expired',
  CANCELLED = 'cancelled',
  FAILED = 'failed',
  // Historical statuses remain readable without reopening a settled order.
  REFUND_PENDING = 'refund_pending',
  REFUNDED = 'refunded',
}
export enum PaymentTransactionStatus {
  PENDING = 'pending',
  SUCCEEDED = 'succeeded',
  FAILED = 'failed',
}

export const OPEN_PAYMENT_STATUSES = [
  PaymentOrderStatus.CREATED,
  PaymentOrderStatus.PENDING,
];

export const PAID_IPN_SOURCE_STATUSES = [
  ...OPEN_PAYMENT_STATUSES,
  PaymentOrderStatus.PROCESSING,
  PaymentOrderStatus.CANCELLED,
  PaymentOrderStatus.EXPIRED,
  PaymentOrderStatus.FAILED,
];

export function paymentOrderStatusAt(
  status: PaymentOrderStatus,
  expiresAt: Date,
  now: Date,
): PaymentOrderStatus {
  return OPEN_PAYMENT_STATUSES.includes(status) && expiresAt <= now
    ? PaymentOrderStatus.EXPIRED
    : status;
}

export const RECONCILIATION_STATES = [
  'verified',
  'unconfirmed',
  'review_required',
  'grant_missing',
] as const;

export type ReconciliationState = (typeof RECONCILIATION_STATES)[number];
