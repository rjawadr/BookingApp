import type { OrderDTO } from '../../shared/contracts.ts';
import { db, readSessionFromIdb, writeSessionToIdb, type OutboxItem } from './db.ts';

let flushingPromise: Promise<FlushResult> | null = null;

export interface FlushResult {
  sent: number;
  failed: number;
  pending: number;
  authRequired: boolean;
}

export async function refreshSessionToken(): Promise<string | null> {
  const res = await fetch('/api/auth/refresh', {
    method: 'POST',
    credentials: 'include',
  });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    accessToken: string;
    expiresAt: number;
    user: NonNullable<Awaited<ReturnType<typeof readSessionFromIdb>>>['user'];
  };
  const prev = await readSessionFromIdb();
  await writeSessionToIdb({
    accessToken: data.accessToken,
    expiresAt: data.expiresAt,
    lastLoginAt: prev?.lastLoginAt ?? Date.now(),
    user: data.user,
  });
  return data.accessToken;
}

export async function readTokenFromIdb(forceRefresh = false): Promise<string | null> {
  const session = await readSessionFromIdb();
  if (!session) return null;
  if (!forceRefresh && Date.now() < session.expiresAt - 10_000) {
    return session.accessToken;
  }
  try {
    return await refreshSessionToken();
  } catch {
    return null;
  }
}

async function parseErrorText(res: Response): Promise<string> {
  const text = await res.text();
  try {
    const json = JSON.parse(text) as { error?: string };
    return json.error || text || `HTTP ${res.status}`;
  } catch {
    return text || `HTTP ${res.status}`;
  }
}

function notifySyncChannel(result: FlushResult) {
  if (typeof BroadcastChannel !== 'undefined') {
    const ch = new BroadcastChannel('gf-sync');
    ch.postMessage({ type: 'OUTBOX_FLUSHED', result });
    ch.close();
  }
}

function sendOutboxItem(item: OutboxItem, token: string): Promise<Response> {
  if (item.type === 'UPDATE_STATUS') {
    return fetch(`/api/orders/${item.payload.orderId}/status`, {
      method: 'PATCH',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        status: item.payload.status,
        note: item.payload.note,
        deliveryPhoto: item.payload.deliveryPhoto,
        expectedVersion: item.payload.expectedVersion,
      }),
    });
  }

  return fetch('/api/orders', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'Idempotency-Key': item.id,
    },
    body: JSON.stringify(item.payload),
  });
}

export async function flushOutbox(
  getToken: (forceRefresh?: boolean) => Promise<string | null> = readTokenFromIdb,
): Promise<FlushResult> {
  if (flushingPromise) return flushingPromise;

  flushingPromise = (async () => {
    let sent = 0;
    let failed = 0;
    let authRequired = false;

    const items = await db.outbox.where('status').anyOf('pending', 'sending').sortBy('createdAt');
    for (const item of items) {
      let token = await getToken(false);
      if (!token) {
        authRequired = true;
        break;
      }

      await db.outbox.update(item.id, { status: 'sending' });
      try {
        let res = await sendOutboxItem(item, token);

        if (res.status === 401) {
          const fresh = await getToken(true);
          if (!fresh) {
            await db.outbox.update(item.id, { status: 'pending', lastError: 'Session expired' });
            authRequired = true;
            break;
          }
          token = fresh;
          res = await sendOutboxItem(item, token);
        }

        if (res.ok) {
          const body = (await res.json()) as OrderDTO | { order: OrderDTO };
          const order = 'order' in body ? body.order : body;
          await db.transaction('rw', db.outbox, db.orders, async () => {
            await db.orders.put(order);
            await db.outbox.delete(item.id);
          });
          sent += 1;
        } else if (res.status >= 400 && res.status < 500 && res.status !== 401 && res.status !== 429) {
          const message = await parseErrorText(res);
          await db.outbox.update(item.id, {
            status: 'failed',
            attempts: item.attempts + 1,
            lastError: message,
          });
          failed += 1;
        } else {
          throw new Error(await parseErrorText(res));
        }
      } catch (err) {
        await db.outbox.update(item.id, {
          status: 'pending',
          attempts: item.attempts + 1,
          lastError: err instanceof Error ? err.message : String(err),
        });
        break;
      }
    }

    const pending = await db.outbox.where('status').anyOf('pending', 'sending').count();
    const result = { sent, failed, pending, authRequired };
    if (sent > 0 || failed > 0) notifySyncChannel(result);
    return result;
  })();

  try {
    return await flushingPromise;
  } finally {
    flushingPromise = null;
  }
}
