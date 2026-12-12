/// <reference lib="webworker" />
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst, NetworkFirst, StaleWhileRevalidate } from 'workbox-strategies';
import { ExpirationPlugin } from 'workbox-expiration';
import { flushOutbox, readTokenFromIdb } from '../lib/flush.ts';

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
};

const manifest = self.__WB_MANIFEST;
precacheAndRoute(manifest);
cleanupOutdatedCaches();

if (manifest.length > 0) {
  registerRoute(
    new NavigationRoute(createHandlerBoundToURL('/index.html'), {
      denylist: [/^\/api\//],
    }),
  );
}

registerRoute(
  ({ url }) => url.pathname === '/api/catalog',
  new StaleWhileRevalidate({ cacheName: 'catalog' }),
);

registerRoute(
  ({ url, request }) => request.method === 'GET' && /^\/api\/(orders|reports)/.test(url.pathname),
  new NetworkFirst({ cacheName: 'api-reads', networkTimeoutSeconds: 3 }),
);

registerRoute(
  ({ request }) => request.destination === 'image',
  new CacheFirst({
    cacheName: 'images',
    plugins: [new ExpirationPlugin({ maxEntries: 200, maxAgeSeconds: 60 * 24 * 3600 })],
  }),
);

interface SyncEvent extends ExtendableEvent {
  tag: string;
}

self.addEventListener('sync', (event) => {
  const syncEvent = event as SyncEvent;
  if (syncEvent.tag === 'flush-outbox') {
    syncEvent.waitUntil(
      (async () => {
        const result = await flushOutbox(readTokenFromIdb);
        if (result.sent > 0 && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          await self.registration.showNotification('Orders Sent', {
            body: `${result.sent} waiting order${result.sent > 1 ? 's' : ''} sent to the office`,
            icon: '/icons/192.png',
            badge: '/icons/badge.png',
            tag: 'instabook-sync',
            data: { url: '/orders' },
          });
        }
      })(),
    );
  }
});

self.addEventListener('push', (event) => {
  let data: { title?: string; body?: string; orderId?: string; url?: string } = {};
  try {
    data = event.data?.json() ?? {};
  } catch {
    data = { body: event.data?.text() };
  }

  const title = data.title || 'InstaBook';
  const body = data.body || 'Order update';
  const targetUrl = data.url || (data.orderId ? `/orders/${data.orderId}` : '/orders');

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: '/icons/192.png',
      badge: '/icons/badge.png',
      tag: data.orderId || 'instabook-alert',
      data: { url: targetUrl },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data as { url?: string } | undefined)?.url || '/orders';

  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const open = all.find((c) => 'focus' in c) as WindowClient | undefined;
      if (open) {
        if ('navigate' in open) await open.navigate(targetUrl).catch(() => undefined);
        return open.focus();
      }
      return self.clients.openWindow(targetUrl);
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    void self.skipWaiting();
  }
});
