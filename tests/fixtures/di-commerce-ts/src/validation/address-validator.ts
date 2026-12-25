import { fail, ok, type Result } from '@shop/core';
import type { Address } from '@shop/shipping';
import type { Validator } from './validator.ts';

export class AddressValidator implements Validator<Address> {
  validate(address: Address): Result<Address, string[]> {
    return address.city ? ok(address) : fail(['city is required']);
  }
}
