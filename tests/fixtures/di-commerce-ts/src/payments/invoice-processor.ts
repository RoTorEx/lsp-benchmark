import { fail, ok, type Money, type Result } from '@shop/core';
import type { PaymentProcessor, Receipt } from './payment-processor.ts';

export class InvoiceProcessor implements PaymentProcessor {
  readonly name = 'invoice';

  process(amount: Money): Result<Receipt> {
    return amount.cents > 0 ? ok({ id: 'invoice-1', amount }) : fail(new Error('nothing to invoice'));
  }
}
