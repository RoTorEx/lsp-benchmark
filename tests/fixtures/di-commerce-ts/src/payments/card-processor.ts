import type { Money } from '@shop/core';
import { BaseProcessor } from './base-processor.ts';

export class CardProcessor extends BaseProcessor {
  readonly name = 'card';

  protected fee(amount: Money): Money {
    return amount.map((cents) => Math.round(cents * 0.02));
  }
}
