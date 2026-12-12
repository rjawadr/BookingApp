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

function patchStatus(id: string, token: string, status: string, note?: string) {
  return fetch(`${baseUrl}/api/orders/${id}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ status, note }),
  });
}

describe('Green Food Booking MVP', () => {
  beforeAll(async () => {
    if (existsSync(TEST_DB_PATH)) unlinkSync(TEST_DB_PATH);
    process.env.DATABASE_URL = 'file:./test.db';

    const prismaCli = join(process.cwd(), 'node_modules', 'prisma', 'build', 'index.js');
    execFileSync(process.execPath, [prismaCli, 'db', 'push', '--schema', 'server/prisma/schema.prisma', '--skip-generate'], {
      stdio: 'pipe',
      env: { ...process.env, DATABASE_URL: 'file:./test.db' },
    });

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

  it('enforces RBAC, rate bounds, idempotency, ownership, and status transitions', async () => {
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

    // Booker cannot access admin routes
    const forbiddenUsers = await fetch(`${baseUrl}/api/users`, {
      headers: { Authorization: `Bearer ${aliToken}` },
    });
    expect(forbiddenUsers.status).toBe(403);

    // Dispatcher cannot access admin user management either
    const forbiddenUsersForDispatcher = await fetch(`${baseUrl}/api/users`, {
      headers: { Authorization: `Bearer ${dispatcherToken}` },
    });
    expect(forbiddenUsersForDispatcher.status).toBe(403);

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

    // Valid order creation + server recomputes total + idempotent retry
    const orderId = '33333333-3333-4333-8333-333333333333';
    const orderPayload = {
      id: orderId,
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
    const created1 = (await createRes1.json()) as { orderNo: string; grandTotal: number };
    expect(created1.orderNo).toMatch(/^GF-\d{8}-\d{3}$/);
    expect(created1.grandTotal).toBe(roundMoney(4 * (item.listPrice - 10)));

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

    // Ownership: Bilal cannot read Ali's order
    const crossRead = await fetch(`${baseUrl}/api/orders/${orderId}`, {
      headers: { Authorization: `Bearer ${bilalToken}` },
    });
    expect(crossRead.status).toBe(403);

    // Booker can edit their own order only while it is still submitted
    const bilalEdit = await fetch(`${baseUrl}/api/orders/${orderId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bilalToken}` },
      body: JSON.stringify({ deliveryAddress: 'Someone else’s street' }),
    });
    expect(bilalEdit.status).toBe(403);
    const aliEdit = await fetch(`${baseUrl}/api/orders/${orderId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${aliToken}` },
      body: JSON.stringify({ deliveryAddress: 'Test Street 1' }),
    });
    expect(aliEdit.status).toBe(200);

    // Dispatchers cannot create orders
    const dispatcherCreate = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${dispatcherToken}` },
      body: JSON.stringify({ ...orderPayload, id: '44444444-4444-4444-8444-444444444444' }),
    });
    expect(dispatcherCreate.status).toBe(403);

    // Dispatcher cannot confirm - the office checks stock, price and credit first
    expect((await patchStatus(orderId, dispatcherToken, 'confirmed')).status).toBe(403);

    // Admin confirms, and the booker can no longer edit
    expect((await patchStatus(orderId, adminToken, 'confirmed')).status).toBe(200);
    const aliEditAfterConfirm = await fetch(`${baseUrl}/api/orders/${orderId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${aliToken}` },
      body: JSON.stringify({ deliveryAddress: 'Changed too late' }),
    });
    expect(aliEditAfterConfirm.status).toBe(403);

    // Dispatcher cannot see or move an unassigned order
    const dispatcherReadUnassigned = await fetch(`${baseUrl}/api/orders/${orderId}`, {
      headers: { Authorization: `Bearer ${dispatcherToken}` },
    });
    expect(dispatcherReadUnassigned.status).toBe(403);
    expect((await patchStatus(orderId, dispatcherToken, 'dispatched')).status).toBe(403);

    // Admin assigns the delivery to the dispatcher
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
    expect(dispatchList.orders.every((order) => order.dispatcherId === dispatcherId)).toBe(true);

    // Dispatcher cannot cancel - only admin decides that
    expect((await patchStatus(orderId, dispatcherToken, 'cancelled')).status).toBe(403);

    // Dispatcher dispatches, then a failed delivery needs a reason
    expect((await patchStatus(orderId, dispatcherToken, 'dispatched')).status).toBe(200);
    expect((await patchStatus(orderId, dispatcherToken, 'failed_delivery')).status).toBe(400);
    expect((await patchStatus(orderId, dispatcherToken, 'failed_delivery', 'Customer not home')).status).toBe(200);

    // Admin reschedules, then the dispatcher dispatches and delivers
    expect((await patchStatus(orderId, adminToken, 'confirmed')).status).toBe(200);
    expect((await patchStatus(orderId, dispatcherToken, 'dispatched')).status).toBe(200);
    expect((await patchStatus(orderId, dispatcherToken, 'delivered')).status).toBe(200);

    // Delivered orders cannot be cancelled
    expect((await patchStatus(orderId, adminToken, 'cancelled')).status).toBe(400);
  });

  it('queues orders in IndexedDB outbox and flushes/handles failures cleanly', async () => {
    const { db, writeSessionToIdb } = await import('../src/lib/db.ts');
    const { enqueueOrder } = await import('../src/lib/queue.ts');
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
    expect(bookerSearch.orders.length).toBeGreaterThanOrEqual(3);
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
    expect(statusSearch.counts.submitted).toBe(1);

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
    expect(audit.total).toBe(6);
    expect(audit.logs).toHaveLength(6);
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
    expect(limited.total).toBe(6);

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
