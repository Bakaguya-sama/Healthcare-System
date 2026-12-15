import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  RefundOutcome,
  RefundProvider,
} from '../../application/ports/refund-provider.port';
import { mockRefundEnabled } from '../../domain/policies/payment-refund';

@Injectable()
export class MockRefundProvider implements RefundProvider {
  constructor(private readonly config: ConfigService) {}

  execute({
    attempt,
    scenario,
  }: Parameters<RefundProvider['execute']>[0]): Promise<RefundOutcome> {
    if (!mockRefundEnabled(this.config))
      throw new Error('Mock refund is disabled');
    // An attempt always has the same result, including after a worker restart.
    if (attempt === 1 && scenario === 'fail_then_success')
      return Promise.resolve('provider_failed');
    if (attempt === 1 && scenario === 'timeout_then_success')
      return Promise.resolve('provider_timeout');
    return Promise.resolve('succeeded');
  }
}
