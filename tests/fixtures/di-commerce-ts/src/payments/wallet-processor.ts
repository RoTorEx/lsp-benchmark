import type { Money } from '@shop/core';
import { BaseProcessor } from './base-processor.ts';

export class WalletProcessor extends BaseProcessor {
  readonly name = 'wallet';

  protected fee(amount: Money): Money {
    return amount.map((cents) => Math.round(cents * 0.01));
  }
}
