import { describe, expect, it } from 'vitest';
import { cashAtDelivery, collectedCash } from '../shared/collections.ts';

describe('dispatcher cash', () => {
  it('records cash only for cash on delivery', () => {
    expect(cashAtDelivery({ paymentMethod: 'cash_on_delivery', codAmount: 500 })).toBe(500);
    expect(cashAtDelivery({ paymentMethod: 'cash_on_delivery', codAmount: null })).toBe(0);
    expect(cashAtDelivery({ paymentMethod: 'prepaid', codAmount: 500 })).toBe(0);
  });

  it('uses the recorded amount, else the total for older orders', () => {
    const order = { paymentMethod: 'cash_on_delivery', grandTotal: 900 };
    expect(collectedCash({ ...order, collectedAmount: 700 })).toBe(700);
    expect(collectedCash({ ...order, collectedAmount: 0 })).toBe(0);
    expect(collectedCash({ ...order, collectedAmount: null })).toBe(900);
    expect(collectedCash({ ...order, paymentMethod: 'prepaid', collectedAmount: null })).toBe(0);
  });
});
