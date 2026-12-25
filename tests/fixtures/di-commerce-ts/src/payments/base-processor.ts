import { ok, type Money, type Result } from '@shop/core';
import type { PaymentProcessor, Receipt } from './payment-processor.ts';

export abstract class BaseProcessor implements PaymentProcessor {
  abstract readonly name: string;
  protected abstract fee(amount: Money): Money;

  process(amount: Money): Result<Receipt> {
    return ok({ id: `${this.name}-1`, amount: amount.add(this.fee(amount)) });
  }
}
