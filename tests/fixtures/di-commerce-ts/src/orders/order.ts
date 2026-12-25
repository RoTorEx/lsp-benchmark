import type { Money } from '@shop/core';
import type { Address } from '@shop/shipping';

export type OrderLine = { sku: string; quantity: number; price: Money };
export type Order = { id: string; lines: OrderLine[]; address: Address };
