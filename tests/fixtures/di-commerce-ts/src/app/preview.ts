import type { Order } from '@shop/orders';
import { CouponValidator, firstProblem, OrderValidator } from '@shop/validation';

const validator = new OrderValidator();

export function preview(order: Order, coupon: string): string {
  const { validate } = new CouponValidator();
  if (!validate(coupon).ok) return 'bad coupon';
  return validator.validate(order).ok ? 'ready' : (firstProblem(order, [validator]) ?? 'invalid');
}
