# Green Food Booking PWA: Plan

Nov 19, 2026 · @Raptor

Offline-first React + TypeScript PWA for Bookers and Admins. Orders queue in IndexedDB, sync in the background, and push alerts report dispatch and delivery. Catalog search tolerates typos, takes voice and barcode input, and repeats the last order in one tap.

## Architecture

&#91;embedded content: system architecture · 7 components\]

The UI reads and writes IndexedDB only. The service worker drains the outbox to the REST API, whether the app is open or not. A status change in PostgreSQL makes the push sender notify the browser push service, which wakes the worker on the device.

## Roles and screens

Two roles share one codebase. The server enforces every permission; the client only hides what a role cannot use. Screens map one to one from your mockups.

| Capability | Booker | Admin |
| --- | --- | --- |
| Create and submit orders | Yes | Yes |
| Edit rate per line (±Rs.10 or ±Rs.20 of list price) | Yes, server-validated | Yes |
| View own orders and status | Yes | All orders |
| Own analytics (Today's Summary, My Reports) | Yes | All bookers |
| Manage catalog and prices | No | Yes |
| Manage users and roles | No | Yes |
| Sales, item-wise, booker-wise reports | No | Yes |
| System settings (rate-change limit, order prefix) | No | Yes |

| Mockup screen | Route | Role | Offline behavior |
| --- | --- | --- | --- |
| Splash, Login | `/login` | Public | Login needs network once; session then works offline |
| Dashboard: New Booking, My Orders, Reports, About | `/` | Booker | Summary reads local cache |
| Select Items | `/book/items` | Booker | Catalog from IndexedDB |
| New Booking, Order Summary | `/book/cart`, `/book/review` | Booker | Draft saved locally on every change |
| Order Submitted (GF-YYYYMMDD-NNN) | `/book/done/:id` | Booker | Shows a temporary local number until sync |
| My Orders | `/orders` | Booker | Queued orders show a "Waiting to sync" badge |
| Admin Panel: Sales Report, Bookers, Items | `/admin/*` | Admin | Cached last report; refresh needs network |

Order numbers need care offline. The device assigns a client UUID plus a temporary label; the server returns the official `GF-YYYYMMDD-NNN` number on sync and the UI swaps it in.

## Data model

Server (PostgreSQL) holds the source of truth. The device mirrors a subset in IndexedDB and adds sync metadata. Every order and line carries a client-generated UUID, so retries never duplicate.

| Entity | Key fields | Relations |
| --- | --- | --- |
| User | id, username, password\_hash, name, role (`admin` or `booker`), active, created\_at | Has many Orders, Devices |
| Item | id, name, sku, barcode, pack\_label (e.g. 18 Pack), list\_price, active, updated\_at | Has many OrderLines |
| Order | id (UUID), order\_no (server), booker\_id, status, subtotal, grand\_total, remarks, client\_created\_at, synced\_at | Belongs to User; has many OrderLines, StatusEvents |
| OrderLine | id, order\_id, item\_id, qty, list\_price, rate, line\_total | Rate stays within list\_price ±10 or ±20 |
| StatusEvent | id, order\_id, status, actor\_id, at | Drives push alerts and the status timeline |
| PushSubscription | id, user\_id, endpoint, p256dh, auth, user\_agent, created\_at | Belongs to User; one per device |
| Setting | key, value | Rate-change limits, order prefix, cutoff time |
| AuditLog | id, actor\_id, action, entity, entity\_id, diff, at | Written on price, role and catalog changes |

Order status flow: `queued` (device only) → `submitted` → `confirmed` → `dispatched` → `delivered`, with `cancelled` allowed before dispatch.

**IndexedDB stores (Dexie)**

| Store | Key | Indexes | Purpose |
| --- | --- | --- | --- |
| `items` | id | name, barcode, sku | Offline catalog and search |
| `orders` | id | status, booker\_id, client\_created\_at | Submitted orders cache |
| `outbox` | id (UUID) | status, createdAt | Queued writes awaiting sync |
| `drafts` | id | updatedAt | Cart in progress |
| `meta` | key | none | Last sync cursor, user, token expiry |

```ts
// db.ts
import Dexie, { Table } from 'dexie';

export type OutboxStatus = 'pending' | 'sending' | 'failed';

export interface OutboxItem {
  id: string;              // client UUID, also the idempotency key
  type: 'CREATE_ORDER';
  payload: OrderPayload;
  status: OutboxStatus;
  attempts: number;
  lastError?: string;
  createdAt: number;
}

class AppDB extends Dexie {
  items!: Table<Item, string>;
  orders!: Table<Order, string>;
  outbox!: Table<OutboxItem, string>;
  drafts!: Table<Draft, string>;
  meta!: Table<{ key: string; value: unknown }, string>;

  constructor() {
    super('greenfood');
    this.version(1).stores({
      items: 'id, name, barcode, sku',
      orders: 'id, status, booker_id, client_created_at',
      outbox: 'id, status, createdAt',
      drafts: 'id, updatedAt',
      meta: 'key',
    });
  }
}
export const db = new AppDB();
```

## Offline queue and background sync

Every submit writes to the `outbox` first, then tries to send. The UI never waits on the network. Three layers drain the queue, so nothing depends on one API.

1. **Immediate attempt** when the user taps Submit and the device is online.
2. **Background Sync** (`sync` event) where supported: the browser wakes the service worker when connectivity returns, even with the app closed.
3. **Foreground fallback**: `online` event, `visibilitychange`, app start, and a 30 s timer while the app is open.

Server side, `POST /orders` takes an `Idempotency-Key` header equal to the order UUID. A retry returns the original order, so double sends cannot create duplicates. Failures with 5xx or network errors retry with exponential backoff; 4xx validation errors move the item to `failed` and show it in My Orders for the Booker to fix.

**Enqueue an order**

```ts
// queue.ts
import { db, OutboxItem } from './db';
import { v4 as uuid } from 'uuid';

export async function enqueueOrder(payload: OrderPayload): Promise<string> {
  const id = uuid();
  const item: OutboxItem = {
    id, type: 'CREATE_ORDER', payload,
    status: 'pending', attempts: 0, createdAt: Date.now(),
  };
  await db.outbox.add(item);
  await db.orders.put({ ...payload, id, status: 'queued', order_no: null });

  await requestSync();          // layer 2, falls back to layer 3
  void flushOutbox();          // layer 1, fire and forget
  return id;
}

export async function requestSync() {
  const reg = await navigator.serviceWorker.ready;
  if ('sync' in reg) {
    try { await (reg as any).sync.register('flush-outbox'); return; } catch {}
  }
  // no Background Sync: foreground listeners below take over
}
```

**Flush logic (shared by page and service worker)**

```ts
// flush.ts
import { db } from './db';

let flushing = false;

export async function flushOutbox(getToken: () => Promise<string>) {
  if (flushing) return;
  flushing = true;
  try {
    const items = await db.outbox.where('status').anyOf('pending', 'failed').sortBy('createdAt');
    for (const item of items) {
      if (item.status === 'failed' && item.attempts >= 5) continue;
      await db.outbox.update(item.id, { status: 'sending' });
      try {
        const res = await fetch('/api/orders', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${await getToken()}`,
            'Idempotency-Key': item.id,
          },
          body: JSON.stringify(item.payload),
        });
        if (res.ok) {
          const order = await res.json();
          await db.transaction('rw', db.outbox, db.orders, async () => {
            await db.orders.put({ ...order, status: 'submitted' });
            await db.outbox.delete(item.id);
          });
        } else if (res.status >= 400 && res.status < 500 && res.status !== 401 && res.status !== 429) {
          await db.outbox.update(item.id, {
            status: 'failed', attempts: item.attempts + 1,
            lastError: await res.text(),
          });
        } else {
          throw new Error(`retryable ${res.status}`);
        }
      } catch (e) {
        await db.outbox.update(item.id, {
          status: 'pending', attempts: item.attempts + 1, lastError: String(e),
        });
        break;                   // stop on network failure, keep order
      }
    }
  } finally {
    flushing = false;
  }
}
```

**Background Sync trigger in the service worker**

```ts
// sw.ts (Workbox, injectManifest)
self.addEventListener('sync', (event: any) => {
  if (event.tag === 'flush-outbox') {
    event.waitUntil(flushOutbox(readTokenFromIdb));
  }
});
```

**Foreground fallback**

```ts
// sync-fallback.ts
export function startForegroundSync(flush: () => Promise<void>) {
  window.addEventListener('online', flush);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') flush();
  });
  setInterval(() => navigator.onLine && flush(), 30_000);
  flush();
}
```

The service worker cannot read in-memory state, so the access token is also kept in IndexedDB (`meta`). If it expired, the worker refreshes with the refresh token, or leaves items pending until the user opens the app.

## Service worker strategy

Use Workbox through `vite-plugin-pwa` in `injectManifest` mode, since a custom worker is needed for push and sync. Business data lives in IndexedDB, not the HTTP cache, so the worker caches only the shell, assets and a few safe GETs.

| Resource | Strategy | Notes |
| --- | --- | --- |
| App shell (HTML, JS, CSS, fonts) | Precache | Hashed filenames; versioned by build |
| Icons, product images | CacheFirst, 60 days, max 200 entries | Cap storage on low-end phones |
| `GET /api/catalog` | StaleWhileRevalidate | Also written to IndexedDB by the app |
| `GET /api/orders`, reports | NetworkFirst, 3 s timeout | Falls back to last cached copy |
| `POST /api/*` | Never cached | Handled by outbox, never by the worker's cache |
| `/api/auth/*` | NetworkOnly | Never cache tokens or session responses |
| Navigation requests | Shell fallback (`index.html`) | SPA routing works offline |

Updates: use `registerType: 'prompt'`. Show a small "Update available" bar; on accept, call `skipWaiting` and reload. Never auto-reload mid-booking, because it can drop an unsaved cart.

```ts
// sw.ts
import { precacheAndRoute, cleanupOutdatedCaches, createHandlerBoundToURL } from 'workbox-precaching';
import { registerRoute, NavigationRoute } from 'workbox-routing';
import { StaleWhileRevalidate, NetworkFirst, CacheFirst } from 'workbox-strategies';
import { ExpirationPlugin } from 'workbox-expiration';

declare const self: ServiceWorkerGlobalScope;

precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html'), {
  denylist: [/^\/api\//],
}));

registerRoute(({ url }) => url.pathname === '/api/catalog',
  new StaleWhileRevalidate({ cacheName: 'catalog' }));

registerRoute(({ url, request }) =>
  request.method === 'GET' && /^\/api\/(orders|reports)/.test(url.pathname),
  new NetworkFirst({ cacheName: 'api-reads', networkTimeoutSeconds: 3 }));

registerRoute(({ request }) => request.destination === 'image',
  new CacheFirst({
    cacheName: 'images',
    plugins: [new ExpirationPlugin({ maxEntries: 200, maxAgeSeconds: 60 * 24 * 3600 })],
  }));

self.addEventListener('message', (e) => {
  if (e.data?.type === 'SKIP_WAITING') self.skipWaiting();
});
```

**Manifest essentials**

```json
{
  "name": "Green Food Booking",
  "short_name": "Green Food",
  "start_url": "/?source=pwa",
  "scope": "/",
  "display": "standalone",
  "orientation": "portrait",
  "theme_color": "#1B7F1B",
  "background_color": "#FFFFFF",
  "icons": [
    { "src": "/icons/192.png", "sizes": "192x192", "type": "image/png" },
    { "src": "/icons/512.png", "sizes": "512x512", "type": "image/png" },
    { "src": "/icons/maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable" }
  ]
}
```

Call `navigator.storage.persist()` after login so the browser does not evict IndexedDB under storage pressure.

## Push notifications

Use the Web Push API with VAPID keys and the `web-push` library on the Node server. One subscription per device, stored in `PushSubscription`. Events come from `StatusEvent` rows, so a push and the in-app status timeline always agree.

| Event | Recipient | Message |
| --- | --- | --- |
| Order confirmed | Booker | "GF-20261119-014 confirmed" |
| Order dispatched | Booker | "Your order is on the way" |
| Order delivered | Booker | "GF-20261119-014 delivered" |
| Offline order synced | Booker | "3 queued orders sent" |
| New order or sync failure | Admin | "Ali Raza submitted Rs. 1,740" |

Flow: the user taps "Enable alerts" (a user gesture, never on page load) → browser permission prompt → `pushManager.subscribe` with the public VAPID key → subscription POSTed to `/api/push/subscribe` → server sends on each status change → worker shows the notification → a tap opens the order screen.

**Client: subscribe**

```ts
// push.ts
const VAPID_PUBLIC = import.meta.env.VITE_VAPID_PUBLIC_KEY;

function urlBase64ToUint8Array(b64: string) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

export async function enablePush(): Promise<'granted' | 'denied' | 'unsupported'> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return 'unsupported';
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return 'denied';

  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC),
    }));

  await api.post('/push/subscribe', sub.toJSON());
  return 'granted';
}
```

**Server: send**

```ts
// push.service.ts
import webpush from 'web-push';

webpush.setVapidDetails(
  'mailto:admin@greenfood.example',
  process.env.VAPID_PUBLIC!,
  process.env.VAPID_PRIVATE!,
);

export async function notifyUser(userId: string, payload: PushPayload) {
  const subs = await prisma.pushSubscription.findMany({ where: { userId } });
  await Promise.all(subs.map(async (s) => {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify(payload),
        { TTL: 60 * 60 * 24, urgency: 'high' },
      );
    } catch (err: any) {
      if (err.statusCode === 404 || err.statusCode === 410) {
        await prisma.pushSubscription.delete({ where: { id: s.id } }); // expired
      }
    }
  }));
}
```

**Worker: show and open**

```ts
// sw.ts
self.addEventListener('push', (event) => {
  const data = event.data?.json() ?? { title: 'Green Food', body: 'Update' };
  event.waitUntil(self.registration.showNotification(data.title, {
    body: data.body,
    icon: '/icons/192.png',
    badge: '/icons/badge.png',
    tag: data.orderId,            // replaces older alerts for the same order
    data: { url: `/orders/${data.orderId}` },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const url = event.notification.data.url;
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = all.find((c) => 'focus' in c);
    if (open) { await open.navigate(url); return open.focus(); }
    return self.clients.openWindow(url);
  })());
});
```

Platform notes: on iOS and iPadOS (16.4 and later) push works only after the user adds the app to the Home Screen, and permission must come from a tap. Show an "Add to Home Screen" hint on iOS Safari before offering alerts. Where push is unsupported or denied, fall back to in-app status polling (30 s while open) plus a notification badge on the bell icon.

## Smart catalog and quick reorder

The catalog is small (tens to a few hundred SKUs), so search runs fully on the device against IndexedDB. That keeps it instant and offline. All input methods (typing, voice, scan) feed one `search(query)` function.

**Typo-tolerant, debounced search**

Use Fuse.js for fuzzy matching over name, pack label and SKU. Rebuild the index only when the catalog version changes.

```ts
// useCatalogSearch.ts
import Fuse from 'fuse.js';
import { useEffect, useMemo, useState } from 'react';
import { useDebouncedValue } from './useDebouncedValue';

export function useCatalogSearch(items: Item[]) {
  const [query, setQuery] = useState('');
  const q = useDebouncedValue(query, 200);

  const fuse = useMemo(() => new Fuse(items, {
    keys: [
      { name: 'name', weight: 0.7 },
      { name: 'pack_label', weight: 0.2 },
      { name: 'sku', weight: 0.1 },
    ],
    threshold: 0.35,          // lower = stricter
    ignoreLocation: true,
    minMatchCharLength: 2,
  }), [items]);

  const results = useMemo(
    () => (q.trim() ? fuse.search(q).map((r) => r.item) : items),
    [q, fuse, items],
  );
  return { query, setQuery, results };
}
```

**Voice search (Web Speech API)**

Support is uneven (Chromium and Safari yes, Firefox no), and Chrome sends audio to a cloud service, so it needs network. Show the mic button only when supported.

```ts
// useVoiceSearch.ts
export function useVoiceSearch(onResult: (text: string) => void) {
  const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
  const supported = !!SR && navigator.onLine;

  const start = () => {
    const rec = new SR();
    rec.lang = 'en-PK';            // also try 'ur-PK'; let the user switch
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (e: any) => onResult(e.results[0][0].transcript);
    rec.onerror = () => {/* show toast, keep typing available */};
    rec.start();
  };
  return { supported, start };
}
```

**Barcode and QR scan**

Use the native `BarcodeDetector` where present (Chrome on Android), otherwise the `@zxing/browser` library. Camera needs HTTPS and a user gesture.

```ts
// useBarcodeScan.ts
import { BrowserMultiFormatReader } from '@zxing/browser';

export async function startScan(video: HTMLVideoElement, onCode: (code: string) => void) {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: 'environment' } },
  });
  video.srcObject = stream;
  await video.play();

  const stop = () => stream.getTracks().forEach((t) => t.stop());

  if ('BarcodeDetector' in window) {
    const detector = new (window as any).BarcodeDetector({
      formats: ['ean_13', 'ean_8', 'code_128', 'qr_code'],
    });
    let active = true;
    const loop = async () => {
      if (!active) return;
      const codes = await detector.detect(video).catch(() => []);
      if (codes[0]) { active = false; stop(); onCode(codes[0].rawValue); return; }
      requestAnimationFrame(loop);
    };
    loop();
    return () => { active = false; stop(); };
  }

  const reader = new BrowserMultiFormatReader();
  const controls = await reader.decodeFromVideoElement(video, (result) => {
    if (result) { controls.stop(); stop(); onCode(result.getText()); }
  });
  return () => { controls.stop(); stop(); };
}

// lookup by barcode, then add to cart
export async function addByBarcode(code: string) {
  const item = await db.items.where('barcode').equals(code).first();
  if (!item) throw new Error('Item not found');
  cart.add(item.id, 1);
}
```

**One-tap repeat last order**

A "Repeat last order" button on the dashboard and on My Orders copies the Booker's latest order into the draft cart, using current catalog prices and dropping inactive items. The Booker reviews it on the cart screen before submitting; nothing is sent without a final confirm.

```ts
// repeatOrder.ts
export async function repeatLastOrder(bookerId: string) {
  const last = await db.orders
    .where('booker_id').equals(bookerId)
    .reverse().sortBy('client_created_at')
    .then((rows) => rows[0]);
  if (!last) return { added: 0, skipped: 0 };

  const catalog = new Map((await db.items.toArray()).map((i) => [i.id, i]));
  let added = 0, skipped = 0;
  const lines: DraftLine[] = [];

  for (const l of last.lines) {
    const item = catalog.get(l.item_id);
    if (!item || !item.active) { skipped++; continue; }
    lines.push({ item_id: item.id, qty: l.qty, rate: item.list_price });
    added++;
  }
  await db.drafts.put({ id: 'current', lines, updatedAt: Date.now() });
  return { added, skipped };      // toast: "5 items added, 1 unavailable"
}
```

Barcode field note: add `barcode` to the Item form in the Admin Panel, with a scan button, so Admins can fill it from the pack itself.

## State, structure and security

**Stack**

| Layer | Choice | Why |
| --- | --- | --- |
| UI | React 18, TypeScript, Vite, Tailwind CSS | Fast builds, small bundle, matches the green design system |
| Routing | React Router, lazy routes per role | Admin code never loads for Bookers |
| Server state | TanStack Query | Caching, retries, background refetch |
| Client state | Zustand | Cart, session, UI flags; small and simple |
| Offline data | Dexie over IndexedDB | Typed queries, transactions |
| PWA | `vite-plugin-pwa` + Workbox | Precache, sync, push in one custom worker |
| API | Node.js (NestJS or Express), REST, Zod validation | Matches your skills; shared types with the client |
| Database | PostgreSQL with Prisma (Supabase is fine as host) | Relational orders and reports |
| Push | `web-push`, VAPID | No third-party lock-in |
| Tests | Vitest, Testing Library, Playwright (offline mode) | Covers the sync paths |

REST is enough here. GraphQL adds weight without a clear gain for a small, fixed set of screens.

**State rule:** server data goes through TanStack Query, whose `queryFn` reads IndexedDB first and refreshes from the network. The cart lives in Zustand and persists to the `drafts` store on every change. Sync status (online, pending count) is one small store shared by the header and My Orders.

**Folder layout**

```text
src/
  app/            router, providers, role guards
  features/
    auth/  catalog/  booking/  orders/  reports/  admin/  push/
  lib/            db.ts, queue.ts, flush.ts, api.ts, search.ts
  sw/             sw.ts (Workbox, sync, push)
  ui/             Button, Table, Toast, SyncBadge, InstallPrompt
  styles/         tokens (green palette, spacing)
server/
  modules/        auth, users, items, orders, reports, push
  prisma/         schema.prisma, migrations
```

**Authentication and authorization**

- **Tokens:** short-lived access JWT (15 min) plus a rotating refresh token (30 days) in an `HttpOnly`, `Secure`, `SameSite=Strict` cookie. The worker needs the access token for sync, so keep only the access token in IndexedDB; never the refresh token.
- **Offline sessions:** a Booker who logged in before keeps working offline after the access token expires. Orders stay queued; sync resumes after the next refresh. Force re-login after 14 days without contact.
- **Passwords:** Argon2id hashing, login rate limit (5 tries per 15 min per user and IP), generic error text.
- **RBAC:** a `role` claim in the JWT, checked by a server guard on every route (`@Roles('admin')`). The client route guard only improves UX.
- **Ownership:** Bookers read and write only rows where `booker_id` equals their id. Enforce in the query, and in Postgres row-level security if on Supabase.
- **Business rules on the server:** recompute totals, reject any rate outside list price ±10 or ±20 (value from `Setting`), reject inactive items. Never trust client totals.
- **Transport and headers:** HTTPS only, HSTS, strict CSP, CORS limited to the app origin.
- **Input safety:** Zod schemas on every endpoint, parameterized queries through Prisma.
- **Device data:** IndexedDB is readable on a rooted or shared phone. Store only what the Booker already sees, clear all stores on logout, and offer a remote "revoke device" action that deletes that device's push subscription and refresh token.
- **Audit:** log price, catalog, user and role changes with actor and time.
- **Push:** keep the VAPID private key in a secret manager; send no sensitive data in payloads, only order number and status.
- **Dependencies:** lockfile, `npm audit` in CI, Renovate or Dependabot.

## Browser support and fallbacks

Detect each feature at runtime, never by user agent. Every feature has a plain path, so a missing API reduces convenience, not function. Support levels are approximate; confirm on MDN or caniuse before release.

| Feature | Works on | Missing on | Fallback |
| --- | --- | --- | --- |
| Service worker, IndexedDB | All current browsers | Very old browsers | Online-only mode with a clear banner |
| Background Sync | Chromium (Android, desktop) | Safari, Firefox | Foreground sync: `online`, `visibilitychange`, app start, 30 s timer; "Sync now" button; pending badge |
| Web Push | Chromium, Firefox, Safari 16+ desktop; iOS 16.4+ only as installed Home Screen app | iOS in a browser tab, denied permission | In-app status polling, bell badge, optional SMS or WhatsApp from the server later |
| Install prompt (`beforeinstallprompt`) | Chromium | Safari, Firefox | Manual "Add to Home Screen" instructions card |
| Web Speech (voice search) | Chromium, Safari | Firefox; offline use | Hide the mic; typing search stays |
| `BarcodeDetector` | Chrome on Android | Most others | `@zxing/browser` library |
| Camera (`getUserMedia`) | All on HTTPS | Denied permission | Manual SKU or barcode entry field |
| Persistent storage | Most | Some | Warn when the outbox holds data and storage is not persisted |

Two more rules apply everywhere. Show a visible sync state (Synced, Waiting to sync N, Failed N) so Bookers never guess whether an order reached the server. Treat "Order Submitted" on a queued order as "Saved on this phone" until the server confirms, with different wording and color from the final success screen.

Accessibility and responsive baseline:

- Touch targets at least 44 px; quantity steppers reachable with one thumb.
- Contrast of at least 4.5:1 (check white text on the mid green).
- Labels on every field, visible focus, `aria-live` for sync and toast messages.
- Respect `prefers-reduced-motion` and system font size.
- Mobile first; admin tables collapse to cards under 640 px.
- Urdu and RTL support planned in the token system from day one, even if shipped later.

## Roadmap

&#91;embedded content: roadmap · 4 phases, 3 gates\]

Durations are rough and assume two to three developers; revise once staffing is known. The MVP covers everything in your mockups except push, search extras and scanning: login, dashboard, item selection, cart with the rate-change rule, order summary, offline outbox, My Orders, and the Admin Panel with item, booker and sales reports. Gate 2 is the one to guard: ship Phase 2 only after Bookers book offline in the field without losing an order.

**Open questions**

- Is there a delivery or dispatch role beyond Admin and Booker, who would update order status?
- Should an Admin be able to edit orders after submit, and until which status?
- Which languages ship first: English only, or English and Urdu?
- Who hosts the API and database, and is a push provider account (for example Firebase) acceptable on Android?
