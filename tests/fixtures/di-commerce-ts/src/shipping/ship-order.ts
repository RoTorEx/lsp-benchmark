import type { Command, Money } from '@shop/core';
import type { AddressValidator } from '@shop/validation';
import type { Address } from './address.ts';
import type { Carrier } from './carrier.ts';

export class ShipOrder implements Command<Address, Money | undefined> {
  constructor(
    private validator: AddressValidator,
    private carrier: Carrier,
  ) {}

  execute(address: Address): Money | undefined {
    return this.validator.validate(address).ok ? this.carrier.quote(address) : undefined;
  }
}
