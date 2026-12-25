import type { Money } from '@shop/core';
import type { Address } from './address.ts';

export abstract class Carrier {
  abstract quote(address: Address): Money;

  describe(address: Address): string {
    return `${address.city}: ${this.quote(address).cents}`;
  }
}
