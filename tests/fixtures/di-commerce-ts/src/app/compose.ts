import { Container, MemoryLogger } from '@shop/core';
import { OrderRepository, PlaceOrder } from '@shop/orders';
import { CardProcessor } from '@shop/payments';
import { OrderValidator } from '@shop/validation';
import { GATEWAY, LOGGER, PLACE_ORDER } from './tokens.ts';

export function compose(): Container {
  const container = new Container();
  return container
    .bind(LOGGER, () => new MemoryLogger())
    .bind(GATEWAY, () => new CardProcessor())
    .bind(
      PLACE_ORDER,
      () =>
        new PlaceOrder(new OrderValidator(), container.resolve(GATEWAY), new OrderRepository(), container.resolve(LOGGER)),
    );
}
