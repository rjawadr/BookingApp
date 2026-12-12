import { roundMoney, type ItemDTO, type OrderDTO, type OrderLineDTO, type UserDTO } from '../../shared/contracts.ts';
import { db, type DraftLine, type OutboxItem } from './db.ts';
import { flushOutbox, type FlushResult } from './flush.ts';
import { uuid } from './uuid.ts';

export async function requestBackgroundSync(): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    if ('sync' in reg) {
      await (reg as ServiceWorkerRegistration & { sync: { register: (tag: string) => Promise<void> } }).sync.register(
        'flush-outbox',
      );
    }
  } catch {
    // Background Sync unsupported or denied; foreground sync handles it
  }
}

export async function enqueueOrder(params: {
  user: UserDTO;
  lines: DraftLine[];
  catalogMap: Map<string, ItemDTO>;
  remarks: string;
  deliveryAddress?: string;
  contactPhone?: string;
  deliveryNotes?: string;
}): Promise<string> {
  const id = uuid();
  const nowIso = new Date().toISOString();

  const orderLines: OrderLineDTO[] = params.lines.map((line) => {
    const item = params.catalogMap.get(line.itemId);
    const rate = roundMoney(line.rate);
    const lineTotal = roundMoney(line.qty * rate);
    return {
      itemId: line.itemId,
      itemName: item?.name ?? 'Catalog Item',
      packLabel: item?.packLabel ?? '',
      qty: line.qty,
      listPrice: item?.listPrice ?? rate,
      rate,
      lineTotal,
    };
  });

  const subtotal = roundMoney(orderLines.reduce((sum, l) => sum + l.lineTotal, 0));

  const outboxItem: OutboxItem = {
    id,
    type: 'CREATE_ORDER',
    payload: {
      id,
      remarks: params.remarks.trim() ? params.remarks.trim() : null,
      deliveryAddress: params.deliveryAddress?.trim() ? params.deliveryAddress.trim() : null,
      contactPhone: params.contactPhone?.trim() ? params.contactPhone.trim() : null,
      deliveryNotes: params.deliveryNotes?.trim() ? params.deliveryNotes.trim() : null,
      clientCreatedAt: nowIso,
      lines: orderLines.map((l) => ({ itemId: l.itemId, qty: l.qty, rate: l.rate })),
    },
    status: 'pending',
    attempts: 0,
    createdAt: Date.now(),
  };

  const localOrder: OrderDTO = {
    id,
    orderNo: null,
    bookerId: params.user.id,
    bookerName: params.user.name,
    status: 'queued',
    subtotal,
    grandTotal: subtotal,
    remarks: outboxItem.payload.remarks,
    deliveryAddress: outboxItem.payload.deliveryAddress,
    contactPhone: outboxItem.payload.contactPhone,
    deliveryNotes: outboxItem.payload.deliveryNotes,
    clientCreatedAt: nowIso,
    syncedAt: null,
    lines: orderLines,
  };

  await db.transaction('rw', db.outbox, db.orders, db.drafts, async () => {
    await db.outbox.add(outboxItem);
    await db.orders.put(localOrder);
    await db.drafts.delete('current');
  });

  void requestBackgroundSync();
  if (typeof navigator === 'undefined' || navigator.onLine) {
    void flushOutbox();
  }
  return id;
}

export async function retryOutboxItem(id: string): Promise<FlushResult> {
  await db.outbox.update(id, { status: 'pending', lastError: undefined });
  void requestBackgroundSync();
  return flushOutbox();
}

export async function removeFailedOutboxOrder(id: string): Promise<void> {
  await db.transaction('rw', db.outbox, db.orders, async () => {
    await db.outbox.delete(id);
    await db.orders.delete(id);
  });
}
