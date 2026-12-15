import { HttpException, HttpStatus } from '@nestjs/common';
import { Types } from 'mongoose';
import {
  PaymentOrderStatus,
  paymentOrderStatusAt,
} from '../../domain/policies/payment-order';

type PaymentOrderProjectionInput = { _id: Types.ObjectId } & Partial<
  Record<
    | 'orderCode'
    | 'orderSnapshot'
    | 'status'
    | 'amount'
    | 'currency'
    | 'expiresAt'
    | 'createdAt'
    | 'updatedAt'
    | 'paidAt'
    | 'cancelledAt',
    unknown
  >
>;

export function projectPaymentOrder(
  order: PaymentOrderProjectionInput,
  now = new Date(),
) {
  const snapshot = record(order.orderSnapshot);
  const status = order.status;
  const amount = order.amount;
  const version = snapshot?.version;
  if (
    !Types.ObjectId.isValid(String(order._id)) ||
    typeof order.orderCode !== 'string' ||
    !Object.values(PaymentOrderStatus).includes(status as PaymentOrderStatus) ||
    typeof amount !== 'number' ||
    !Number.isFinite(amount) ||
    amount < 1 ||
    typeof order.currency !== 'string' ||
    !snapshot ||
    typeof snapshot.code !== 'string' ||
    typeof snapshot.name !== 'string' ||
    !Number.isSafeInteger(version) ||
    Number(version) < 1
  )
    unavailable();

  const expiresAt = requiredIso(order.expiresAt);
  return {
    id: String(order._id),
    orderCode: order.orderCode,
    status: paymentOrderStatusAt(
      status as PaymentOrderStatus,
      new Date(expiresAt),
      now,
    ),
    amount,
    currency: order.currency,
    plan: {
      code: snapshot.code,
      name: snapshot.name,
      version: Number(version),
    },
    expiresAt,
    createdAt: requiredIso(order.createdAt),
    updatedAt: requiredIso(order.updatedAt),
    ...(iso(order.paidAt) ? { paidAt: iso(order.paidAt) } : {}),
    ...(iso(order.cancelledAt) ? { cancelledAt: iso(order.cancelledAt) } : {}),
  };
}

function requiredIso(value: unknown): string {
  const result = iso(value);
  if (!result) unavailable();
  return result;
}

function iso(value: unknown): string | undefined {
  if (value instanceof Date && !Number.isNaN(value.getTime()))
    return value.toISOString();
  if (typeof value === 'string') {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) return date.toISOString();
  }
  return undefined;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function unavailable(): never {
  throw new HttpException(
    {
      code: 'BILLING_PROJECTION_UNAVAILABLE',
      message: 'Payment order projection is unavailable',
    },
    HttpStatus.SERVICE_UNAVAILABLE,
  );
}
