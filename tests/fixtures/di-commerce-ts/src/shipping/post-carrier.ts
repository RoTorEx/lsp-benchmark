import { Money } from '@shop/core';
import type { Address } from './address.ts';
import { Carrier } from './carrier.ts';

export class PostCarrier extends Carrier {
  quote(address: Address): Money {
    return new Money(address.country === 'PL' ? 500 : 1500);
  }
}
