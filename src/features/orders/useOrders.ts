import { useQuery } from '@tanstack/react-query';
import { useLiveQuery } from 'dexie-react-hooks';
import type { OrderDTO } from '../../../shared/contracts.ts';
import { apiFetch } from '../../lib/api.ts';
import { db, type DraftLine, type OutboxItem } from '../../lib/db.ts';
import { useCartStore } from '../booking/cart.store.ts';

export interface OrderWithOutbox extends OrderDTO {
  outbox?: OutboxItem;
}

export function useOrdersSync(enabled = true) {
  return useQuery({
    queryKey: ['orders'],
    enabled,
    staleTime: 30_000,
    refetchInterval: 30_000,
    queryFn: async () => {
      const localOrders = await db.orders.toArray();
      if (!navigator.onLine) return localOrders;

      try {
        const res = await apiFetch<{ orders: OrderDTO[] }>('/orders');
        const outboxIds = new Set((await db.outbox.toArray()).map((o) => o.id));

        await db.transaction('rw', db.orders, async () => {
          const toDelete = (await db.orders.toArray())
            .filter((o) => !outboxIds.has(o.id))
            .map((o) => o.id);
          if (toDelete.length > 0) await db.orders.bulkDelete(toDelete);
          if (res.orders.length > 0) await db.orders.bulkPut(res.orders);
        });
        return res.orders;
      } catch (err) {
        if (localOrders.length > 0) return localOrders;
        throw err;
      }
    },
  });
}

export function useLocalOrders(bookerId?: string): OrderWithOutbox[] {
  return useLiveQuery(async () => {
    const [orders, outboxRows] = await Promise.all([
      bookerId
        ? db.orders.where('bookerId').equals(bookerId).toArray()
        : db.orders.toArray(),
      db.outbox.toArray(),
    ]);
    const outboxMap = new Map(outboxRows.map((o) => [o.id, o]));
    return orders
      .map((order) => ({ ...order, outbox: outboxMap.get(order.id) }))
      .sort((a, b) => b.clientCreatedAt.localeCompare(a.clientCreatedAt));
  }, [bookerId], []);
}

export async function repeatOrderToCart(
  sourceOrder: OrderDTO,
): Promise<{ added: number; skipped: number }> {
  const catalog = new Map((await db.items.toArray()).map((i) => [i.id, i]));
  const lines: DraftLine[] = [];
  let added = 0;
  let skipped = 0;

  for (const line of sourceOrder.lines) {
    const item = catalog.get(line.itemId);
    if (!item || !item.active) {
      skipped += 1;
      continue;
    }
    lines.push({ itemId: item.id, qty: line.qty, rate: item.listPrice });
    added += 1;
  }

  if (added > 0) {
    useCartStore.getState().replaceDraft(lines, sourceOrder.remarks ?? '');
  }
  return { added, skipped };
}

export async function repeatLastOrder(bookerId: string): Promise<{ added: number; skipped: number }> {
  const rows = await db.orders.where('bookerId').equals(bookerId).toArray();
  rows.sort((a, b) => b.clientCreatedAt.localeCompare(a.clientCreatedAt));
  const last = rows[0];
  if (!last) return { added: 0, skipped: 0 };
  return repeatOrderToCart(last);
}
