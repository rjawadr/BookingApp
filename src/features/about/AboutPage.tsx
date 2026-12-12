import { useQuery } from '@tanstack/react-query';
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { Bell, BellOff, HardDrive, LogOut, Send, Smartphone, Trash2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { apiFetch, ApiError } from '../../lib/api.ts';
import { db } from '../../lib/db.ts';
import { hapticSuccess, hapticTap } from '../../lib/haptics.ts';
import { usePwaStore } from '../../lib/pwa.ts';
import { AppShell } from '../../ui/AppShell.tsx';
import { useToastStore } from '../../ui/Toast.tsx';
import { useAuthStore } from '../auth/auth.store.ts';
import {
  disablePush,
  enablePush,
  getPushSupportState,
  isPushSubscribed,
  sendTestPush,
  type PushSupportState,
} from '../push/push.ts';

interface DeviceSession {
  id: string;
  userAgent: string | null;
  createdAt: string;
  expiresAt: string;
}

function deviceName(userAgent: string | null): string {
  if (!userAgent) return 'Phone or computer';
  const ua = userAgent.toLowerCase();
  if (ua.includes('iphone')) return 'iPhone';
  if (ua.includes('ipad')) return 'iPad';
  if (ua.includes('android')) return 'Android phone';
  if (ua.includes('windows')) return 'Windows computer';
  if (ua.includes('mac os') || ua.includes('macintosh')) return 'Mac computer';
  if (ua.includes('linux')) return 'Linux computer';
  return 'Phone or computer';
}

export function AboutPage() {
  const { user, logout } = useAuthStore();
  const { storagePersisted } = usePwaStore();
  const outboxCount = useLiveQuery(() => db.outbox.count(), [], 0);
  const itemsCount = useLiveQuery(() => db.items.count(), [], 0);
  const ordersCount = useLiveQuery(() => db.orders.count(), [], 0);
  const pushToast = useToastStore((s) => s.push);
  const navigate = useNavigate();

  const [pushState, setPushState] = useState<PushSupportState>(() => getPushSupportState());
  const [subscribed, setSubscribed] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    void isPushSubscribed().then(setSubscribed);
  }, []);

  const { data: meData, refetch } = useQuery({
    queryKey: ['auth-me'],
    enabled: typeof navigator !== 'undefined' && navigator.onLine,
    queryFn: () => apiFetch<{ devices: DeviceSession[] }>('/auth/me'),
  });

  const handleEnablePush = async () => {
    hapticTap();
    setPushBusy(true);
    try {
      const res = await enablePush();
      setPushState(getPushSupportState());
      if (res === 'granted') {
        hapticSuccess();
        setSubscribed(true);
        pushToast('Order alerts are on for this phone', 'success');
      } else if (res === 'denied') {
        pushToast('Notifications are blocked in your phone settings. Allow them for InstaBook and try again.', 'error');
      } else {
        pushToast('Alerts cannot be turned on here. Open InstaBook from its saved icon or a secure connection and try again.', 'info');
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not turn on alerts. Please try again.', 'error');
    } finally {
      setPushBusy(false);
    }
  };

  const handleDisablePush = async () => {
    hapticTap();
    setPushBusy(true);
    try {
      await disablePush();
      setSubscribed(false);
      pushToast('Order alerts are off for this phone', 'info');
    } finally {
      setPushBusy(false);
    }
  };

  const handleTestPush = async () => {
    hapticTap();
    try {
      const res = await sendTestPush();
      if (res.sent > 0) pushToast('Test alert sent', 'success');
      else pushToast('No phone is set up to receive alerts yet', 'info');
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Could not send the test alert', 'error');
    }
  };

  const handleRevoke = async (tokenId: string) => {
    hapticTap();
    await apiFetch(`/auth/devices/${tokenId}`, { method: 'DELETE' });
    pushToast('That phone has been signed out', 'success');
    void refetch();
  };

  const handleLogout = async () => {
    hapticTap();
    if (outboxCount > 0) {
      const ok = window.confirm(
        `You still have ${outboxCount} order(s) waiting to send. Signing out will remove them from this phone. Continue anyway?`,
      );
      if (!ok) return;
    }
    setSigningOut(true);
    try {
      await logout();
      navigate('/login', { replace: true });
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <AppShell title="Phone & Alerts">
      <div className="space-y-4">
        <section className="card-surface animate-spring-in rounded-[24px] p-5">
          {/* <img src="/brand/instabook-logo.png" alt="InstaBook" className="mb-3 h-8 w-auto object-contain" /> */}
          <h1 className="type-heading text-base font-extrabold text-[var(--gf-ink)]">InstaBook </h1>
          <p className="mt-1 text-xs text-[var(--gf-ink-muted)]">
            Signed in as <strong className="text-[var(--gf-ink)]">{user?.name}</strong> ({user?.username}) · Role:{' '}
            <span>{user?.role === 'admin' ? 'Admin' : user?.role === 'dispatcher' ? 'Dispatcher' : 'Booker'}</span>
          </p>

          <div className="mt-4 grid grid-cols-3 gap-2 text-center">
            <div className="rounded-2xl bg-[var(--gf-canvas)] p-3">
              <p className="text-[11px] text-[var(--gf-ink-muted)]">Items on Phone</p>
              <p className="type-display text-lg font-extrabold tabular-nums">{itemsCount}</p>
            </div>
            <div className="rounded-2xl bg-[var(--gf-canvas)] p-3">
              <p className="text-[11px] text-[var(--gf-ink-muted)]">Saved Orders</p>
              <p className="type-display text-lg font-extrabold tabular-nums">{ordersCount}</p>
            </div>
            <div className="rounded-2xl bg-[var(--gf-canvas)] p-3">
              <p className="text-[11px] text-[var(--gf-ink-muted)]">Waiting to Send</p>
              <p className="type-display text-lg font-extrabold tabular-nums">{outboxCount}</p>
            </div>
          </div>

          <div className="mt-3 flex items-center gap-2 rounded-2xl bg-[var(--gf-canvas)] px-3.5 py-2.5 text-xs text-[var(--gf-ink-muted)]">
            <HardDrive className="h-4 w-4 shrink-0 text-[var(--gf-brand)]" />
            <span>
              Saved orders on this phone:{' '}
              <strong className="text-[var(--gf-ink)]">
                {storagePersisted === true ? 'Protected' : storagePersisted === false ? 'Not guaranteed' : 'Checking'}
              </strong>
            </span>
          </div>
        </section>

        {/* Push Notifications & Fallbacks */}
        <section className="card-surface rounded-[24px] p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="type-heading text-sm font-extrabold text-[var(--gf-ink)]">Order Alerts</h2>
              <p className="mt-0.5 text-xs text-[var(--gf-ink-muted)]">
                Get a message when an order is confirmed, on its way, or delivered.
              </p>
            </div>
            <span
              className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${subscribed
                ? 'bg-[var(--gf-success-soft)] text-[var(--gf-success)]'
                : 'bg-[var(--gf-canvas)] text-[var(--gf-ink-muted)]'
                }`}
            >
              {subscribed ? 'Active' : pushState === 'denied' ? 'Blocked' : 'Off'}
            </span>
          </div>

          {pushState === 'ios-install-required' ? (
            <div className="mt-3 rounded-2xl border border-sky-300 bg-sky-50 p-3.5 text-xs text-sky-950">
              <p className="font-extrabold">Add InstaBook to your Home Screen</p>
              <p className="mt-1">
                Tap the Share icon in Safari and choose <strong>Add to Home Screen</strong>, then open InstaBook from
                your Home Screen to turn on alerts.
              </p>
            </div>
          ) : pushState === 'unsupported' ? (
            <p className="mt-3 text-xs text-[var(--gf-ink-muted)]">
              Alerts cannot be turned on here. You can still see order updates inside the app.
            </p>
          ) : pushState === 'denied' ? (
            <p className="mt-3 text-xs text-red-700">
              Notifications are blocked on this phone. Allow them in your phone settings, or check order updates inside
              the app.
            </p>
          ) : (
            <div className="mt-3 flex flex-wrap gap-2">
              {subscribed ? (
                <>
                  <button
                    type="button"
                    disabled={pushBusy}
                    onClick={() => void handleTestPush()}
                    className="tap-press inline-flex min-h-10 items-center gap-1.5 rounded-full bg-[var(--gf-brand)] px-4 text-xs font-extrabold text-white"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Send Test Alert
                  </button>
                  <button
                    type="button"
                    disabled={pushBusy}
                    onClick={() => void handleDisablePush()}
                    className="tap-press inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[var(--gf-border)] px-4 text-xs font-bold text-[var(--gf-ink)]"
                  >
                    <BellOff className="h-3.5 w-3.5" />
                    Turn Off
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={pushBusy}
                  onClick={() => void handleEnablePush()}
                  className="tap-press inline-flex min-h-10 items-center gap-1.5 rounded-full bg-[var(--gf-brand)] px-4 text-xs font-extrabold text-white"
                >
                  <Bell className="h-3.5 w-3.5" />
                  Enable Alerts
                </button>
              )}
            </div>
          )}
        </section>

        {meData?.devices && (
          <section className="card-surface rounded-[24px] p-5">
            <h2 className="type-heading text-sm font-extrabold text-[var(--gf-ink)]">
              Phones Signed In ({meData.devices.length})
            </h2>
            <p className="mt-0.5 text-xs text-[var(--gf-ink-muted)]">
              If a phone is lost or shared, sign it out right away.
            </p>
            <div className="mt-3 divide-y divide-[var(--gf-surface-muted)]">
              {meData.devices.map((d) => (
                <div key={d.id} className="flex items-center justify-between gap-2 py-2.5">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Smartphone className="h-4 w-4 shrink-0 text-[var(--gf-ink-muted)]" />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-[var(--gf-ink)]">
                        {deviceName(d.userAgent)}
                      </p>
                      <p className="text-[11px] text-[var(--gf-ink-muted)]">
                        Signed in {new Date(d.createdAt).toLocaleDateString()}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRevoke(d.id)}
                    className="tap-press inline-flex min-h-10 items-center gap-1 rounded-full border border-red-200 px-3 text-xs font-bold text-red-700 hover:bg-red-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Sign Out
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        <button
          type="button"
          disabled={signingOut}
          onClick={() => void handleLogout()}
          className="card-surface tap-press flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl !border-red-200 px-4 text-sm font-extrabold text-red-700 hover:bg-red-50 disabled:opacity-60"
        >
          <LogOut className="h-4 w-4" />
          {signingOut ? 'Signing Out…' : 'Sign Out'}
        </button>
      </div>
    </AppShell>
  );
}
