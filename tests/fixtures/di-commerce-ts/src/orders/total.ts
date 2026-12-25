import { Money } from '@shop/core';
import type { Order } from './order.ts';

export function orderTotal(order: Order): Money {
  return order.lines
    .map((line) => line.price.map((cents) => cents * line.quantity))
    .reduce((sum, price) => sum.add(price), new Money(0));
}
