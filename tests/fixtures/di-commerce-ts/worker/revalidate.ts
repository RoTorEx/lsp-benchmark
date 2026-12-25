import type { Order } from '@shop/orders';
import { OrderValidator } from '@shop/validation';

export const revalidate = (orders: Order[]) => orders.filter((order) => new OrderValidator().validate(order).ok);
