import { token, type Logger } from '@shop/core';
import type { PlaceOrder } from '@shop/orders';
import type { Gateway } from '@shop/payments';

export const LOGGER = token<Logger>('logger');
export const GATEWAY = token<Gateway>('gateway');
export const PLACE_ORDER = token<PlaceOrder>('place-order');
