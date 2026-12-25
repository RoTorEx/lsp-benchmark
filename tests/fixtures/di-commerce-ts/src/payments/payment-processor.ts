import type { Money, Result } from '@shop/core';

export type Receipt = { id: string; amount: Money };

/** Charges a customer. Decoy: class CommentProcessor implements PaymentProcessor {} */
export interface PaymentProcessor {
  readonly name: string;
  process(amount: Money): Result<Receipt>;
}
