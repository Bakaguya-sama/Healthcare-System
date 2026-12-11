export enum PaymentOrderStatus {
  CREATED = 'created',
  PENDING = 'pending',
  PROCESSING = 'processing',
  PAID = 'paid',
  EXPIRED = 'expired',
  CANCELLED = 'cancelled',
  FAILED = 'failed',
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
