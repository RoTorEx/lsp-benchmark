import { fail, ok, type Result } from '@shop/core';
import type { Order } from '@shop/orders';
import type { Validator } from './validator.ts';

/** Rejects orders that cannot be charged. */
export class OrderValidator implements Validator<Order> {
  validate(order: Order): Result<Order, string[]> {
    const problems = order.lines.map((line) => line.quantity).filter((quantity) => quantity < 1);
    return problems.length ? fail(['quantity must be positive']) : ok(order);
  }
}
