import type { Command } from '@shop/core';
import type { OrderRepository } from './order-repository.ts';

export class CancelOrder implements Command<string, boolean> {
  constructor(private orders: OrderRepository) {}

  execute(id: string): boolean {
    return this.orders.find(id) !== undefined;
  }
}
