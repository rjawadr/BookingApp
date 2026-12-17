import { apiFetch } from '../../lib/api.ts';

export type PushSupportState =
  | 'unsupported'
  | 'ios-install-required'
  | 'default'
  | 'granted'
  | 'denied';

function urlBase64ToUint8Array(b64: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const buffer = new ArrayBuffer(raw.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

export function isIosBrowserTab(): boolean {
  if (typeof navigator === 'undefined') return false;
  const isIos = /iPad|iPhone|iPod/.test(navigator.userAgent);
  const isStandalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return isIos && !isStandalone;
}

export function getPushSupportState(): PushSupportState {
  if (isIosBrowserTab()) return 'ios-install-required';
  if (
    typeof window === 'undefined' ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window) ||
    !('Notification' in window)
  ) {
    return 'unsupported';
  }
  return Notification.permission as PushSupportState;
}

async function getActiveRegistration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration();
  if (existing?.active) return existing;
  const reg = await Promise.race([
    navigator.serviceWorker.ready,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 4000)),
  ]);
  if (!reg) {
    throw new Error('Service Worker is not active. Reload the page on HTTPS or localhost.');
  }
  return reg;
}

export async function isPushSubscribed(): Promise<boolean> {
  if (getPushSupportState() !== 'granted') return false;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return false;
    const sub = await reg.pushManager.getSubscription();
    return Boolean(sub);
  } catch {
    return false;
  }
}

export async function enablePush(): Promise<'granted' | 'denied' | 'unsupported'> {
  const state = getPushSupportState();
  if (state === 'unsupported' || state === 'ios-install-required') return 'unsupported';

  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return 'denied';

  let publicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined;
  if (!publicKey) {
    const res = await apiFetch<{ publicKey: string | null }>('/push/vapid-public-key');
    publicKey = res.publicKey ?? undefined;
  }
  if (!publicKey) throw new Error('Server VAPID public key is not configured');

  const reg = await getActiveRegistration();
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    }));

  await apiFetch('/push/subscribe', {
    method: 'POST',
    body: JSON.stringify(sub.toJSON()),
  });

  return 'granted';
}

export async function disablePush(accessToken?: string): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const reg = await Promise.race([
      navigator.serviceWorker.getRegistration(),
      new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 1000)),
    ]);
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      const endpoint = sub.endpoint;
      await sub.unsubscribe().catch(() => undefined);
      if (navigator.onLine) {
        if (accessToken) {
          await fetch('/api/push/subscribe', {
            method: 'DELETE',
            credentials: 'include',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${accessToken}`,
            },
            body: JSON.stringify({ endpoint }),
          }).catch(() => undefined);
        } else {
          await apiFetch('/push/subscribe', {
            method: 'DELETE',
            body: JSON.stringify({ endpoint }),
          }).catch(() => undefined);
        }
      }
    }
  } catch {
    // ignore
  }
}

export async function sendTestPush(): Promise<{ sent: number }> {
  return apiFetch<{ sent: number }>('/push/test', { method: 'POST' });
}
