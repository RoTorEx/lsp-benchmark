import type { Result } from '@shop/core';
import type { OrderValidator } from './order-validator.ts';

/** See {@link OrderValidator.validate} for an example. */
export interface Validator<T> {
  validate(value: T): Result<T, string[]>;
}
