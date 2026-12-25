import { fail, type Command, type Logger, type Result } from '@shop/core';
import type { PaymentProcessor, Receipt } from '@shop/payments';
import type { OrderValidator } from '@shop/validation';
import type { OrderRepository } from './order-repository.ts';
import type { Order } from './order.ts';
import { orderTotal } from './total.ts';

export class PlaceOrder implements Command<Order, Result<Receipt>> {
  constructor(
    private validator: OrderValidator,
    private payments: PaymentProcessor,
    private orders: OrderRepository,
    private logger: Logger,
  ) {}

  execute(order: Order): Result<Receipt> {
    // Decoy: OrderValidator.validate(order) in a comment is not a call.
    const checked = this.validator.validate(order);
    if (!checked.ok) return fail(new Error(checked.error.join(', ')));
    this.orders.save(order);
    this.logger.log('called OrderValidator.validate and this.validator.validate(order)');
    return this.payments.process(orderTotal(order));
  }
}
