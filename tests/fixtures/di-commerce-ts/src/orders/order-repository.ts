import type { Repository } from '@shop/storage';
import type { Order } from './order.ts';

export class OrderRepository implements Repository<Order> {
  private orders = new Map<string, Order>();

  save(order: Order): void {
    this.orders.set(order.id, order);
  }

  find(id: string): Order | undefined {
    return this.orders.get(id);
  }
}
