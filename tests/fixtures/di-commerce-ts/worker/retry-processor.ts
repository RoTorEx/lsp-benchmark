import type { Money, Result } from '@shop/core';
import type { PaymentProcessor, Receipt } from '@shop/payments';

// Lives in another tsconfig project: found only when that project is loaded.
export class RetryProcessor implements PaymentProcessor {
  readonly name = 'retry';

  constructor(private inner: PaymentProcessor) {}

  process(amount: Money): Result<Receipt> {
    const first = this.inner.process(amount);
    return first.ok ? first : this.inner.process(amount);
  }
}
