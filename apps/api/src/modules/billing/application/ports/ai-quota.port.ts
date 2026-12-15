import type { ClientSession } from 'mongoose';

export const AI_QUOTA_PORT = Symbol('AI_QUOTA_PORT');
export type AiQuotaReservationResult = {
  reservationId: string;
  estimatedInputTokens: number;
  maxOutputTokens: number;
  replayed?: boolean;
  status:
    | 'reserved'
    | 'committed'
    | 'released'
    | 'usage_reconciliation_required';
};
export interface AiQuotaPort {
  reserve(input: {
    userId: string;
    idempotencyKey: string;
    estimatedInputTokens: number;
    maxOutputTokens: number;
  }): Promise<AiQuotaReservationResult>;
  commit(
    input: {
      reservationId: string;
      inputTokens: number;
      outputTokens: number;
    },
    session?: ClientSession,
  ): Promise<void>;
  release(reservationId: string): Promise<void>;
  markUsageReconciliationRequired(
    reservationId: string,
    reason: string,
  ): Promise<void>;
}
