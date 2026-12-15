/** Cash received when an order is delivered. Prepaid orders never add cash. */
export function cashAtDelivery(order: { paymentMethod: string; codAmount: number | null }): number {
  return order.paymentMethod === 'cash_on_delivery' ? (order.codAmount ?? 0) : 0;
}

/**
 * Cash collected on a delivered order. Orders delivered before the amount was
 * recorded have `collectedAmount = null`, so fall back to the order total.
 */
export function collectedCash(order: {
  paymentMethod: string;
  collectedAmount: number | null;
  grandTotal: number;
}): number {
  if (order.paymentMethod !== 'cash_on_delivery') return 0;
  return order.collectedAmount ?? order.grandTotal;
}

export interface CollectionDTO {
  orderId: string;
  orderNo: string | null;
  customerName: string | null;
  deliveryAddress: string | null;
  amount: number;
  collectedAt: string;
}

export interface DispatcherCollectionsDTO {
  collections: CollectionDTO[];
  /** Cash still to collect on orders that are out for delivery. */
  outstanding: { orders: number; amount: number };
}
