import { fail, ok, type Result } from '@shop/core';

/** Same method name as {@link OrderValidator.validate}, no shared interface. */
export class CouponValidator {
  validate(code: string): Result<string, string[]> {
    return /^[A-Z]{4}\d{2}$/.test(code) ? ok(code) : fail(['unknown coupon']);
  }
}
