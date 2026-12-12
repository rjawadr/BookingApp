import { execFileSync } from 'node:child_process';
import { existsSync, unlinkSync } from 'node:fs';
import type { Server } from 'node:http';
import { join } from 'node:path';
import 'fake-indexeddb/auto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { isRateWithinLimit, roundMoney } from '../shared/contracts.ts';

const TEST_DB_PATH = join(process.cwd(), 'server', 'prisma', 'test.db');

let server: Server | undefined;
let baseUrl = '';
let prismaRef: typeof import('../server/lib/prisma.ts')['prisma'] | undefined;

async function loginAs(username: string, password: string) {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  return {
    status: res.status,
    cookie: res.headers.get('set-cookie'),
    body: (await res.json()) as {
      accessToken: string;
      user: { id: string; username: string; name: string; role: 'admin' | 'booker' | 'dispatcher'; active: boolean };
      error?: string;
    },
  };
}

function patchStatus(
  id: string,
  token: string,
  status: string,
  note?: string,
  extra?: { deliveryPhoto?: string; expectedVersion?: number },
) {
  return fetch(`${baseUrl}/api/orders/${id}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ status, note, ...extra }),
  });
}

function assertDispatcherHasNoPrices(order: Record<string, unknown>) {
  expect('subtotal' in order).toBe(false);
  expect('grandTotal' in order).toBe(false);
  const lines = (order.lines as Array<Record<string, unknown>>) ?? [];
  expect(lines.length).toBeGreaterThan(0);
  for (const line of lines) {
    expect('listPrice' in line).toBe(false);
    expect('rate' in line).toBe(false);
    expect('lineTotal' in line).toBe(false);
  }
}

describe('Green Food Booking MVP', () => {
  beforeAll(async () => {
    if (existsSync(TEST_DB_PATH)) unlinkSync(TEST_DB_PATH);
    process.env.DATABASE_URL = 'file:./test.db';

    const prismaCli = join(process.cwd(), 'node_modules', 'prisma', 'build', 'index.js');
    execFileSync(
      process.execPath,
      [prismaCli, 'db', 'push', '--schema', 'server/prisma/schema.prisma', '--skip-generate'],
      {
        stdio: 'pipe',
        env: { ...process.env, DATABASE_URL: 'file:./test.db' },
      },
    );

    await import('../server/prisma/seed.ts');
    const [{ createApp }, { prisma }] = await Promise.all([
      import('../server/app.ts'),
      import('../server/lib/prisma.ts'),
    ]);
    prismaRef = prisma;
    const app = createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const addr = server?.address();
        const port = typeof addr === 'object' && addr ? addr.port : 3099;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await prismaRef?.$disconnect();
    if (server) {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    if (existsSync(TEST_DB_PATH)) unlinkSync(TEST_DB_PATH);
  });

  it('validates rate delta and money rounding accurately', () => {
    expect(roundMoney(10.125)).toBe(10.13);
    expect(isRateWithinLimit(360, 340, 20)).toBe(true);
    expect(isRateWithinLimit(320, 340, 20)).toBe(true);
    expect(isRateWithinLimit(361, 340, 20)).toBe(false);
    expect(isRateWithinLimit(0, 10, 20)).toBe(false);
  });

  it('enforces RBAC, price stripping, notifications, login audit, concurrency, and workflow transitions', async () => {
    const aliLogin = await loginAs('ali.raza', 'booker123');
    expect(aliLogin.status).toBe(200);
    const aliToken = aliLogin.body.accessToken;

    const bilalLogin = await loginAs('bilal.khan', 'booker123');
    expect(bilalLogin.status).toBe(200);
    const bilalToken = bilalLogin.body.accessToken;

    const adminLogin = await loginAs('admin', 'admin123');
    expect(adminLogin.status).toBe(200);
    const adminToken = adminLogin.body.accessToken;

    const dispatcherLogin = await loginAs('usman.dispatch', 'dispatch123');
    expect(dispatcherLogin.status).toBe(200);
    const dispatcherToken = dispatcherLogin.body.accessToken;
    const dispatcherId = dispatcherLogin.body.user.id;

    // Login events are recorded in AuditLog
    const loginAuditRes = await fetch(`${baseUrl}/api/audit?action=USER_LOGIN&entity=User`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(loginAuditRes.status).toBe(200);
    const loginAudit = (await loginAuditRes.json()) as { logs: Array<{ action: string; summary: string }> };
    expect(loginAudit.logs.length).toBeGreaterThanOrEqual(4);
    expect(loginAudit.logs.some((l) => l.summary.includes('ali.raza'))).toBe(true);

    // Booker and Dispatcher cannot access admin routes or admin reports
    expect((await fetch(`${baseUrl}/api/users`, { headers: { Authorization: `Bearer ${aliToken}` } })).status).toBe(403);
    expect(
      (await fetch(`${baseUrl}/api/users`, { headers: { Authorization: `Bearer ${dispatcherToken}` } })).status,
    ).toBe(403);
    expect(
      (await fetch(`${baseUrl}/api/reports/admin`, { headers: { Authorization: `Bearer ${dispatcherToken}` } })).status,
    ).toBe(403);
    expect(
      (await fetch(`${baseUrl}/api/reports/booker`, { headers: { Authorization: `Bearer ${dispatcherToken}` } })).status,
    ).toBe(403);

    // Fetch catalog
    const catRes = await fetch(`${baseUrl}/api/catalog`, {
      headers: { Authorization: `Bearer ${aliToken}` },
    });
    expect(catRes.status).toBe(200);
    const cat = (await catRes.json()) as { items: Array<{ id: string; listPrice: number }> };
    const item = cat.items[0];

    // Reject out-of-range rate (> +20)
    const badOrderId = '22222222-2222-4222-8222-222222222222';
    const badRateRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliToken}`,
        'Idempotency-Key': badOrderId,
      },
      body: JSON.stringify({
        id: badOrderId,
        clientCreatedAt: new Date().toISOString(),
        lines: [{ itemId: item.id, qty: 2, rate: item.listPrice + 50 }],
      }),
    });
    expect(badRateRes.status).toBe(400);

    // Valid order creation with customerName, deliveryDate, paymentMethod + idempotent retry
    const orderId = '33333333-3333-4333-8333-333333333333';
    const orderPayload = {
      id: orderId,
      customerName: 'Test Mart',
      deliveryDate: new Date(Date.now() + 86_400_000).toISOString(),
      paymentMethod: 'cash_on_delivery',
      remarks: 'Test Mart',
      clientCreatedAt: new Date().toISOString(),
      lines: [{ itemId: item.id, qty: 4, rate: item.listPrice - 10 }],
    };

    const createRes1 = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliToken}`,
        'Idempotency-Key': orderId,
      },
      body: JSON.stringify(orderPayload),
    });
    expect(createRes1.status).toBe(201);
    const created1 = (await createRes1.json()) as {
      orderNo: string;
      grandTotal: number;
      customerName: string;
      codAmount: number;
      version: number;
    };
    expect(created1.orderNo).toMatch(/^GF-\d{8}-\d{3}$/);
    expect(created1.grandTotal).toBe(roundMoney(4 * (item.listPrice - 10)));
    expect(created1.customerName).toBe('Test Mart');
    expect(created1.codAmount).toBe(created1.grandTotal);
    expect(created1.version).toBe(1);

    // Retry with same Idempotency-Key returns 200 and same orderNo
    const createRes2 = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliToken}`,
        'Idempotency-Key': orderId,
      },
      body: JSON.stringify(orderPayload),
    });
    expect(createRes2.status).toBe(200);
    const created2 = (await createRes2.json()) as { orderNo: string };
    expect(created2.orderNo).toBe(created1.orderNo);

    // Booker can cancel their own submitted order (reason required), and cannot cancel someone else's
    const cancelSelfOrderId = '55555555-5555-4555-8555-555555555555';
    await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliToken}`,
        'Idempotency-Key': cancelSelfOrderId,
      },
      body: JSON.stringify({
        ...orderPayload,
        id: cancelSelfOrderId,
        customerName: 'Cancelable Mart',
        remarks: 'Cancelable Mart',
      }),
    });
    expect((await patchStatus(cancelSelfOrderId, bilalToken, 'cancelled', 'Not mine')).status).toBe(403);
    expect((await patchStatus(cancelSelfOrderId, aliToken, 'cancelled', '')).status).toBe(400);
    expect((await patchStatus(cancelSelfOrderId, aliToken, 'cancelled', 'Customer requested cancel')).status).toBe(200);

    // Ownership: Bilal cannot read or edit Ali's order
    expect(
      (await fetch(`${baseUrl}/api/orders/${orderId}`, { headers: { Authorization: `Bearer ${bilalToken}` } })).status,
    ).toBe(403);
    expect(
      (
        await fetch(`${baseUrl}/api/orders/${orderId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bilalToken}` },
          body: JSON.stringify({ deliveryAddress: 'Someone else’s street' }),
        })
      ).status,
    ).toBe(403);

    // Optimistic concurrency 409 check: Ali edits at version 1 -> succeeds (version 2); stale version 1 -> 409
    const aliEdit = await fetch(`${baseUrl}/api/orders/${orderId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${aliToken}` },
      body: JSON.stringify({ deliveryAddress: 'Test Street 1', expectedVersion: 1 }),
    });
    expect(aliEdit.status).toBe(200);
    const editedBody = (await aliEdit.json()) as { order: { version: number } };
    expect(editedBody.order.version).toBe(2);

    const staleEdit = await fetch(`${baseUrl}/api/orders/${orderId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ deliveryAddress: 'Stale Street', expectedVersion: 1 }),
    });
    expect(staleEdit.status).toBe(409);

    // Dispatchers cannot create orders or confirm
    expect(
      (
        await fetch(`${baseUrl}/api/orders`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${dispatcherToken}` },
          body: JSON.stringify({ ...orderPayload, id: '44444444-4444-4444-8444-444444444444' }),
        })
      ).status,
    ).toBe(403);
    expect((await patchStatus(orderId, dispatcherToken, 'confirmed')).status).toBe(403);

    // Cannot assign before confirmed (409)
    const assignBeforeConfirm = await fetch(`${baseUrl}/api/orders/${orderId}/assign`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ dispatcherId }),
    });
    expect(assignBeforeConfirm.status).toBe(409);

    // Admin confirms; booker can no longer edit or cancel
    expect((await patchStatus(orderId, adminToken, 'confirmed')).status).toBe(200);
    expect(
      (
        await fetch(`${baseUrl}/api/orders/${orderId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${aliToken}` },
          body: JSON.stringify({ deliveryAddress: 'Changed too late' }),
        })
      ).status,
    ).toBe(403);
    expect((await patchStatus(orderId, aliToken, 'cancelled', 'Too late')).status).toBe(403);

    // Dispatcher cannot read or move an unassigned order
    expect(
      (await fetch(`${baseUrl}/api/orders/${orderId}`, { headers: { Authorization: `Bearer ${dispatcherToken}` } }))
        .status,
    ).toBe(403);

    // Admin assigns dispatcher -> automatically transitions confirmed -> dispatched
    const assignRes = await fetch(`${baseUrl}/api/orders/${orderId}/assign`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ dispatcherId }),
    });
    expect(assignRes.status).toBe(200);

    // The dispatcher can see the delivery amount, but not per-item prices
    const dispatcherOrder = (await (
      await fetch(`${baseUrl}/api/orders/${orderId}`, {
        headers: { Authorization: `Bearer ${dispatcherToken}` },
      })
    ).json()) as {
      order: {
        subtotal: number;
        grandTotal: number;
        lines: Array<{ rate: number; lineTotal: number }>;
      };
    };
    expect(dispatcherOrder.order.grandTotal).toBe(created1.grandTotal);
    expect(dispatcherOrder.order.subtotal).toBe(0);
    expect(
      dispatcherOrder.order.lines.every((line) => line.rate === 0 && line.lineTotal === 0),
    ).toBe(true);

    // The dispatcher's list contains only their own assigned orders
    const dispatchList = (await (
      await fetch(`${baseUrl}/api/orders`, { headers: { Authorization: `Bearer ${dispatcherToken}` } })
    ).json()) as { orders: Array<{ dispatcherId: string | null }> };
    expect(dispatchList.orders.length).toBeGreaterThan(0);
    for (const row of dispatchList.orders) {
      expect(row.dispatcherId).toBe(dispatcherId);
      assertDispatcherHasNoPrices(row);
    }

    const dispatchDetailRes = await fetch(`${baseUrl}/api/orders/${orderId}`, {
      headers: { Authorization: `Bearer ${dispatcherToken}` },
    });
    expect(dispatchDetailRes.status).toBe(200);
    const dispatchDetail = (await dispatchDetailRes.json()) as { order: Record<string, unknown> };
    assertDispatcherHasNoPrices(dispatchDetail.order);
    expect(dispatchDetail.order.codAmount).toBe(created1.grandTotal);

    // Dispatcher cannot cancel
    expect((await patchStatus(orderId, dispatcherToken, 'cancelled', 'Nope')).status).toBe(403);

    // Dispatcher fails delivery -> requires reason; invalid transition returns 409
    expect((await patchStatus(orderId, dispatcherToken, 'failed_delivery')).status).toBe(400);
    const failRes = await patchStatus(orderId, dispatcherToken, 'failed_delivery', 'Customer not home');
    expect(failRes.status).toBe(200);
    const failedBody = (await failRes.json()) as { order: Record<string, unknown> };
    assertDispatcherHasNoPrices(failedBody.order);

    // Both Admin AND Booker receive in-app notification for failed_delivery
    await new Promise((r) => setTimeout(r, 80));
    const [aliInboxRes, adminInboxRes] = await Promise.all([
      fetch(`${baseUrl}/api/notifications`, { headers: { Authorization: `Bearer ${aliToken}` } }),
      fetch(`${baseUrl}/api/notifications`, { headers: { Authorization: `Bearer ${adminToken}` } }),
    ]);
    const aliInbox = (await aliInboxRes.json()) as {
      notifications: Array<{ id: string; title: string; orderId: string | null; readAt: string | null }>;
      unreadCount: number;
    };
    const adminInbox = (await adminInboxRes.json()) as typeof aliInbox;
    expect(aliInbox.notifications.some((n) => n.orderId === orderId && n.title === 'Delivery Failed')).toBe(true);
    expect(adminInbox.notifications.some((n) => n.orderId === orderId && n.title === 'Delivery Failed')).toBe(true);
    expect(aliInbox.unreadCount).toBeGreaterThan(0);

    // Mark notification read-all works
    const readAllRes = await fetch(`${baseUrl}/api/notifications/read-all`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliToken}` },
    });
    expect(readAllRes.status).toBe(200);

    // Admin cannot skip failed_delivery directly to delivered (409)
    expect((await patchStatus(orderId, adminToken, 'delivered')).status).toBe(409);

    // Admin reschedules failed_delivery -> dispatched, then dispatcher delivers with note
    expect((await patchStatus(orderId, adminToken, 'dispatched', 'Rescheduled for evening')).status).toBe(200);
    const deliverRes = await patchStatus(orderId, dispatcherToken, 'delivered', 'Handed to shopkeeper');
    expect(deliverRes.status).toBe(200);
    assertDispatcherHasNoPrices(((await deliverRes.json()) as { order: Record<string, unknown> }).order);

    // Delivered orders are locked (cannot cancel -> 409)
    expect((await patchStatus(orderId, adminToken, 'cancelled', 'Late cancel')).status).toBe(409);

    // Per-order audit trail endpoint records lifecycle events
    const orderAuditRes = await fetch(`${baseUrl}/api/orders/${orderId}/audit`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(orderAuditRes.status).toBe(200);
    const orderAudit = (await orderAuditRes.json()) as { logs: Array<{ action: string }> };
    expect(orderAudit.logs.some((l) => l.action === 'ORDER_CREATED')).toBe(true);
    expect(orderAudit.logs.some((l) => l.action === 'ORDER_UPDATED')).toBe(true);
    expect(orderAudit.logs.some((l) => l.action === 'ORDER_DISPATCHER_ASSIGNED')).toBe(true);
    expect(orderAudit.logs.some((l) => l.action === 'ORDER_STATUS_CHANGED')).toBe(true);
  });

  it('queues orders in IndexedDB outbox and flushes/handles failures cleanly', async () => {
    const { db, writeSessionToIdb } = await import('../src/lib/db.ts');
    const { enqueueOrder, enqueueStatusUpdate } = await import('../src/lib/queue.ts');
    const { flushOutbox } = await import('../src/lib/flush.ts');

    const aliLogin = await loginAs('ali.raza', 'booker123');
    const aliToken = aliLogin.body.accessToken;
    const catRes = await fetch(`${baseUrl}/api/catalog`, {
      headers: { Authorization: `Bearer ${aliToken}` },
    });
    const cat = (await catRes.json()) as {
      items: Array<{
        id: string;
        name: string;
        packLabel: string;
        listPrice: number;
        active: boolean;
        sku: string;
        barcode: string | null;
        updatedAt: string;
      }>;
    };
    const firstItem = cat.items[0];

    await writeSessionToIdb({
      accessToken: aliToken,
      expiresAt: Date.now() + 600_000,
      lastLoginAt: Date.now(),
      user: aliLogin.body.user,
    });

    const origFetch = globalThis.fetch;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      if (typeof input === 'string' && input.startsWith('/api')) {
        return origFetch(`${baseUrl}${input}`, init);
      }
      return origFetch(input, init);
    });

    let online = false;
    vi.stubGlobal('navigator', {
      get onLine() {
        return online;
      },
    });

    try {
      const catalogMap = new Map(cat.items.map((i) => [i.id, i]));
      const queuedId = await enqueueOrder({
        user: aliLogin.body.user,
        lines: [{ itemId: firstItem.id, qty: 2, rate: firstItem.listPrice }],
        catalogMap,
        customerName: 'Offline Shop',
        paymentMethod: 'prepaid',
        remarks: 'Offline shop',
      });

      const localOrder = await db.orders.get(queuedId);
      expect(localOrder?.status).toBe('queued');
      expect(localOrder?.orderNo).toBeNull();
      expect(await db.outbox.count()).toBe(1);

      online = true;
      const result = await flushOutbox();
      expect(result.sent).toBe(1);
      expect(await db.outbox.count()).toBe(0);

      const syncedOrder = await db.orders.get(queuedId);
      expect(syncedOrder?.status).toBe('submitted');
      expect(syncedOrder?.orderNo).toMatch(/^GF-\d{8}-\d{3}$/);

      // Offline status update (booker cancel own submitted order while offline) flushes cleanly
      online = false;
      await enqueueStatusUpdate({
        orderId: queuedId,
        status: 'cancelled',
        note: 'Cancelled offline',
        actor: aliLogin.body.user,
      });
      expect(await db.outbox.count()).toBe(1);
      online = true;
      const statusFlush = await flushOutbox();
      expect(statusFlush.sent).toBe(1);
      expect((await db.orders.get(queuedId))?.status).toBe('cancelled');

      // Validation 400 moves outbox item to failed instead of infinite retry
      const badQueuedId = await enqueueOrder({
        user: aliLogin.body.user,
        lines: [{ itemId: firstItem.id, qty: 1, rate: firstItem.listPrice + 500 }],
        catalogMap,
        remarks: 'Bad rate offline',
      });
      await new Promise((r) => setTimeout(r, 250));
      const failedEntry = await db.outbox.get(badQueuedId);
      expect(failedEntry?.status).toBe('failed');
      expect(failedEntry?.lastError).toBeTruthy();
    } finally {
      vi.unstubAllGlobals();
      fetchSpy.mockRestore();
    }
  });

  it('registers/revokes push subscriptions and tolerates catalog search typos', async () => {
    const Fuse = (await import('fuse.js')).default;
    const aliLogin = await loginAs('ali.raza', 'booker123');
    const adminLogin = await loginAs('admin', 'admin123');

    const catRes = await fetch(`${baseUrl}/api/catalog`, {
      headers: { Authorization: `Bearer ${aliLogin.body.accessToken}` },
    });
    const cat = (await catRes.json()) as {
      items: Array<{ name: string; packLabel: string; sku: string; barcode: string | null }>;
    };

    const fuse = new Fuse(cat.items, {
      keys: [
        { name: 'name', weight: 0.65 },
        { name: 'packLabel', weight: 0.2 },
        { name: 'sku', weight: 0.1 },
        { name: 'barcode', weight: 0.05 },
      ],
      threshold: 0.35,
      ignoreLocation: true,
      minMatchCharLength: 2,
    });
    const hits = fuse.search('Basmti');
    expect(hits[0]?.item.name).toContain('Basmati');

    // Subscribe push endpoint
    const endpoint = 'https://push.example.test/sub/12345';
    const subRes = await fetch(`${baseUrl}/api/push/subscribe`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliLogin.body.accessToken}`,
      },
      body: JSON.stringify({
        endpoint,
        keys: { p256dh: 'BOr8testKeyLongEnough12345', auth: 'authSecret12' },
      }),
    });
    expect(subRes.status).toBe(201);

    // Admin revoking user devices deletes push subscriptions too
    const revokeRes = await fetch(`${baseUrl}/api/users/${aliLogin.body.user.id}/revoke-devices`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminLogin.body.accessToken}` },
    });
    expect(revokeRes.status).toBe(200);
    const remainingSubs = await prismaRef!.pushSubscription.count({
      where: { userId: aliLogin.body.user.id },
    });
    expect(remainingSubs).toBe(0);
  });

  it('searches orders with status counts and filters audit activity', async () => {
    const adminLogin = await loginAs('admin', 'admin123');
    expect(adminLogin.status).toBe(200);
    const auth = { Authorization: `Bearer ${adminLogin.body.accessToken}` };

    interface OrderRow {
      id: string;
      orderNo: string | null;
      bookerName?: string;
      status: string;
      remarks: string | null;
      lines: Array<{ itemName: string }>;
    }
    interface OrdersResponse {
      orders: OrderRow[];
      counts: Record<string, number>;
    }

    // Free-text search matches remarks and returns status counts for the same scope
    const searchRes = await fetch(`${baseUrl}/api/orders?q=${encodeURIComponent('Test Mart')}`, { headers: auth });
    expect(searchRes.status).toBe(200);
    const search = (await searchRes.json()) as OrdersResponse;
    expect(search.orders).toHaveLength(1);
    expect(search.orders[0]?.remarks).toBe('Test Mart');
    expect(search.counts).toEqual({ delivered: 1 });

    // Booker name and item name are both searchable
    const bookerSearch = (await (
      await fetch(`${baseUrl}/api/orders?q=${encodeURIComponent('Ali Raza')}`, { headers: auth })
    ).json()) as OrdersResponse;
    expect(bookerSearch.orders.length).toBeGreaterThanOrEqual(4);
    expect(bookerSearch.orders.every((order) => order.bookerName === 'Ali Raza')).toBe(true);

    const itemSearchName = search.orders[0]?.lines[0]?.itemName ?? '';
    expect(itemSearchName.length).toBeGreaterThan(0);
    const itemSearch = (await (
      await fetch(`${baseUrl}/api/orders?q=${encodeURIComponent(itemSearchName)}`, { headers: auth })
    ).json()) as OrdersResponse;
    expect(itemSearch.orders.some((order) => order.remarks === 'Test Mart')).toBe(true);
    expect(itemSearch.orders.every((order) => order.lines.some((line) => line.itemName.includes(itemSearchName)))).toBe(
      true,
    );

    // Unmatched search returns no rows or counts
    const emptySearch = (await (
      await fetch(`${baseUrl}/api/orders?q=${encodeURIComponent('no-such-order')}`, { headers: auth })
    ).json()) as OrdersResponse;
    expect(emptySearch.orders).toEqual([]);
    expect(emptySearch.counts).toEqual({});

    // Status filter narrows rows but counts stay scoped to search/date/booker filters only
    const statusSearch = (await (
      await fetch(`${baseUrl}/api/orders?status=delivered`, { headers: auth })
    ).json()) as OrdersResponse;
    expect(statusSearch.orders.every((order) => order.status === 'delivered')).toBe(true);
    expect(statusSearch.counts.delivered).toBe(1);
    expect(statusSearch.counts.confirmed).toBe(1);
    expect(statusSearch.counts.cancelled).toBe(2);

    // Audit action/entity filters with server-side summaries and facets
    const auditRes = await fetch(`${baseUrl}/api/audit?action=ORDER_STATUS_CHANGED&entity=Order`, { headers: auth });
    expect(auditRes.status).toBe(200);
    const audit = (await auditRes.json()) as {
      logs: Array<{
        action: string;
        entity: string;
        actorName: string;
        actorUsername: string;
        summary: string;
      }>;
      total: number;
      facets: {
        actions: string[];
        entities: string[];
        actors: Array<{ id: string; name: string; username: string }>;
      };
    };
    expect(audit.total).toBe(7);
    expect(audit.logs).toHaveLength(7);
    expect(audit.logs.every((log) => log.action === 'ORDER_STATUS_CHANGED' && log.entity === 'Order')).toBe(true);
    expect(audit.logs.every((log) => log.summary.includes('→'))).toBe(true);
    expect(audit.facets.actions).toContain('ORDER_STATUS_CHANGED');
    expect(audit.facets.entities).toContain('Order');
    expect(audit.facets.actors.some((actor) => actor.username === 'admin')).toBe(true);

    // Free-text audit search spans actor names
    const actorSearch = (await (
      await fetch(`${baseUrl}/api/audit?q=${encodeURIComponent('Mahmood')}`, { headers: auth })
    ).json()) as typeof audit;
    expect(actorSearch.logs.length).toBeGreaterThanOrEqual(2);
    expect(actorSearch.logs.every((log) => log.actorName === 'Tariq Mahmood')).toBe(true);

    // Limit caps rows but total reports the full match count
    const limited = (await (
      await fetch(`${baseUrl}/api/audit?action=ORDER_STATUS_CHANGED&limit=1`, { headers: auth })
    ).json()) as typeof audit;
    expect(limited.logs).toHaveLength(1);
    expect(limited.total).toBe(7);

    // Unknown actor yields an empty page while facets remain available for the filter UI
    const unknownActor = (await (
      await fetch(`${baseUrl}/api/audit?actorId=missing-actor`, { headers: auth })
    ).json()) as typeof audit;
    expect(unknownActor.logs).toEqual([]);
    expect(unknownActor.total).toBe(0);
    expect(unknownActor.facets.actors.length).toBeGreaterThan(0);

    // Bookers cannot read the audit trail
    const aliLogin = await loginAs('ali.raza', 'booker123');
    const forbiddenAudit = await fetch(`${baseUrl}/api/audit`, {
      headers: { Authorization: `Bearer ${aliLogin.body.accessToken}` },
    });
    expect(forbiddenAudit.status).toBe(403);
  });
});
