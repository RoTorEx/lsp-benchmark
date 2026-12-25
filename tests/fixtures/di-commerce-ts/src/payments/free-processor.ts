import { ok } from '@shop/core';
import type { PaymentProcessor } from './payment-processor.ts';

// An object literal is an implementation too, and has no `implements` to search for.
export const freeProcessor: PaymentProcessor = {
  name: 'free',
  process: (amount) => ok({ id: 'free-1', amount }),
};
