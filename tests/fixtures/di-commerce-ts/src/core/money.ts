/** An amount in the smallest currency unit. */
export class Money {
  readonly cents: number;
  readonly currency: string;

  constructor(cents: number, currency = 'EUR') {
    this.cents = cents;
    this.currency = currency;
  }

  add(other: Money): Money {
    return new Money(this.cents + other.cents, this.currency);
  }

  map(change: (cents: number) => number): Money {
    return new Money(change(this.cents), this.currency);
  }
}
