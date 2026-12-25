import type { Validator } from './validator.ts';

export function firstProblem<T>(value: T, validators: Validator<T>[]): string | undefined {
  for (const validator of validators) {
    const result = validator.validate(value);
    if (!result.ok) return result.error[0];
  }
  return undefined;
}
