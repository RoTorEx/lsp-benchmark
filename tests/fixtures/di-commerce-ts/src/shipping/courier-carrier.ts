import { Money } from '@shop/core';
import type { Address } from './address.ts';
import { Carrier } from './carrier.ts';

export class CourierCarrier extends Carrier {
  quote(address: Address): Money {
    return new Money(address.country === 'PL' ? 1200 : 3600);
  }
}
