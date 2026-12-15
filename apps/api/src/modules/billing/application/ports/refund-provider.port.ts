export const REFUND_PROVIDER = Symbol('REFUND_PROVIDER');
export type RefundOutcome =
  | 'succeeded'
  | 'provider_failed'
  | 'provider_timeout';

export interface RefundProvider {
  execute(input: {
    refundId: string;
    attempt: number;
    scenario: string;
    paymentTransactionId: string;
    amount: number;
    currency: 'VND';
  }): Promise<RefundOutcome>;
}
