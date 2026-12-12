import { useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  Bell,
  ClipboardList,
  Info,
  PlusCircle,
  RotateCcw,
  ShieldCheck,
  ShoppingBag,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { formatPKR, roundMoney } from '../../../shared/contracts.ts';
import { ApiError } from '../../lib/api.ts';
import { hapticSuccess, hapticTap } from '../../lib/haptics.ts';
import { AppShell } from '../../ui/AppShell.tsx';
import { useToastStore } from '../../ui/Toast.tsx';
import { useAuthStore } from '../auth/auth.store.ts';
import { useCatalog } from '../catalog/useCatalog.ts';
import { repeatLastOrder, useLocalOrders, useOrdersSync } from '../orders/useOrders.ts';
import { enablePush, getPushSupportState } from '../push/push.ts';
import { useCartStore } from './cart.store.ts';

function isToday(iso: string): boolean {
  const d = new Date(iso);
  const now = new Date();
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
}

export function DashboardPage() {
  const user = useAuthStore((s) => s.user)!;
  const cartLines = useCartStore((s) => s.lines);
  const pushToast = useToastStore((s) => s.push);
  const navigate = useNavigate();
  const [pushState, setPushState] = useState(() => getPushSupportState());
  const [hidePushBanner, setHidePushBanner] = useState(false);
  const [enablingAlerts, setEnablingAlerts] = useState(false);

  const handleEnableAlerts = async () => {
    hapticTap();
    setEnablingAlerts(true);
    try {
      const res = await enablePush();
      setPushState(getPushSupportState());
      if (res === 'granted') {
        hapticSuccess();
        pushToast('Order alerts are on', 'success');
      } else if (res === 'denied') {
        pushToast('Notifications are blocked in your phone settings', 'error');
      } else {
        pushToast('Alerts cannot be turned on here. Open InstaBook from its saved icon or a secure connection and try again.', 'info');
      }
    } catch (err) {
      pushToast(err instanceof ApiError || err instanceof Error ? err.message : 'Could not turn on alerts. Please try again.', 'error');
    } finally {
      setEnablingAlerts(false);
    }
  };

  useCatalog();
  const { refetch: refetchOrders } = useOrdersSync(true);
  const orders = useLocalOrders(user.role === 'booker' ? user.id : undefined);

  const todayOrders = orders.filter((o) => o.status !== 'cancelled' && isToday(o.clientCreatedAt));
  const todayTotal = roundMoney(todayOrders.reduce((s, o) => s + (o.grandTotal ?? 0), 0));
  const queuedCount = orders.filter((o) => o.status === 'queued').length;
  const cartUnits = cartLines.reduce((s, l) => s + l.qty, 0);

  const handleRepeatLast = async () => {
    hapticTap();
    const res = await repeatLastOrder(user.id);
    if (res.added === 0) {
      pushToast('No items from your last order are available to repeat', 'info');
      return;
    }
    hapticSuccess();
    const msg =
      res.skipped > 0
        ? `${res.added} items added to cart, ${res.skipped} unavailable`
        : `${res.added} items copied into cart`;
    pushToast(msg, 'success');
    navigate('/book/cart');
  };

  return (
    <AppShell title="InstaBook" onSynced={() => void refetchOrders()}>
      <div className="space-y-5">
        {/* Hero Today Summary */}
        <section className="animate-spring-in relative overflow-hidden rounded-[28px] bg-gradient-to-br from-[#061A40] via-[#0039A6] to-[#0052EB] p-5 text-white shadow-lg ring-1 ring-white/15">
          <div className="pointer-events-none absolute -end-10 -top-10 h-40 w-40 rounded-full bg-[#00A3FF]/25 blur-2xl" />
          <p className="type-micro text-[11px] font-bold uppercase text-sky-200/95">
            Today&apos;s Summary
          </p>
          <h1 className="type-display mt-1 text-2xl font-extrabold">Salam, {user.name}</h1>

          <div className="mt-4 grid grid-cols-3 gap-2.5">
            <div className="rounded-2xl bg-white/12 p-3 ring-1 ring-white/15 backdrop-blur-sm">
              <p className="text-[11px] font-medium text-sky-100">Orders</p>
              <p className="type-display mt-0.5 text-xl font-extrabold tabular-nums">{todayOrders.length}</p>
            </div>
            <div className="rounded-2xl bg-white/12 p-3 ring-1 ring-white/15 backdrop-blur-sm">
              <p className="text-[11px] font-medium text-sky-100">Booked</p>
              <p className="mt-0.5 truncate text-base font-extrabold tabular-nums">
                {formatPKR(todayTotal)}
              </p>
            </div>
            <div className="rounded-2xl bg-white/12 p-3 ring-1 ring-white/15 backdrop-blur-sm">
              <p className="text-[11px] font-medium text-sky-100">Waiting to Send</p>
              <p className="type-display mt-0.5 text-xl font-extrabold tabular-nums">{queuedCount}</p>
            </div>
          </div>
        </section>

        {/* Resume draft callout */}
        {cartUnits > 0 && (
          <Link
            to="/book/cart"
            onClick={hapticTap}
            className="tap-press animate-spring-in flex min-h-15 items-center justify-between gap-3 rounded-2xl border-2 border-[var(--gf-brand)] bg-[var(--gf-brand-soft)] px-4 py-3 text-[var(--gf-brand-dark)] shadow-sm"
          >
            <div className="flex items-center gap-3">
              <ShoppingBag className="h-5 w-5 shrink-0" />
              <div>
                <p className="text-sm font-extrabold">Resume booking draft</p>
                <p className="text-xs font-medium">
                  {cartLines.length} item(s) · {cartUnits} units saved on phone
                </p>
              </div>
            </div>
            <ArrowRight className="h-5 w-5 shrink-0" />
          </Link>
        )}

        {/* Primary Action Tiles */}
        <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Link
            to="/book/items"
            onClick={hapticTap}
            style={{ animationDelay: '40ms' }}
            className="tap-press animate-spring-in col-span-2 flex min-h-18 items-center justify-between rounded-[24px] bg-[var(--gf-brand)] p-4 text-white shadow-md hover:bg-[var(--gf-brand-dark)] sm:col-span-4"
          >
            <div className="flex items-center gap-3.5">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/15 ring-1 ring-white/20">
                <PlusCircle className="h-6 w-6" />
              </div>
              <div>
                <p className="type-heading text-base font-extrabold">New Booking</p>
                <p className="text-xs text-sky-100">Browse items and send an order</p>
              </div>
            </div>
            <ArrowRight className="h-5 w-5" />
          </Link>

          <Link
            to="/orders"
            onClick={hapticTap}
            style={{ animationDelay: '75ms' }}
            className="card-surface tap-press animate-spring-in flex min-h-26 flex-col justify-between rounded-[24px] p-4 hover:border-[var(--gf-brand)]"
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--gf-brand-soft)] text-[var(--gf-brand-dark)]">
              <ClipboardList className="h-5 w-5" />
            </span>
            <div>
              <p className="type-heading text-sm font-extrabold text-[var(--gf-ink)]">My Orders</p>
              <p className="text-xs text-[var(--gf-ink-muted)]">{orders.length} saved</p>
            </div>
          </Link>

          <button
            type="button"
            onClick={() => void handleRepeatLast()}
            style={{ animationDelay: '105ms' }}
            className="card-surface tap-press animate-spring-in flex min-h-26 flex-col justify-between rounded-[24px] p-4 text-start hover:border-[var(--gf-brand)]"
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--gf-brand-soft)] text-[var(--gf-brand-dark)]">
              <RotateCcw className="h-5 w-5" />
            </span>
            <div>
              <p className="type-heading text-sm font-extrabold text-[var(--gf-ink)]">Repeat Last</p>
              <p className="text-xs text-[var(--gf-ink-muted)]">Order the same items again</p>
            </div>
          </button>

          <Link
            to="/reports"
            onClick={hapticTap}
            style={{ animationDelay: '135ms' }}
            className="card-surface tap-press animate-spring-in flex min-h-26 flex-col justify-between rounded-[24px] p-4 hover:border-[var(--gf-brand)]"
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--gf-brand-soft)] text-[var(--gf-brand-dark)]">
              <BarChart3 className="h-5 w-5" />
            </span>
            <div>
              <p className="type-heading text-sm font-extrabold text-[var(--gf-ink)]">My Reports</p>
              <p className="text-xs text-[var(--gf-ink-muted)]">Daily sales summary</p>
            </div>
          </Link>

          <Link
            to="/about"
            onClick={hapticTap}
            style={{ animationDelay: '165ms' }}
            className="card-surface tap-press animate-spring-in flex min-h-26 flex-col justify-between rounded-[24px] p-4 hover:border-[var(--gf-brand)]"
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--gf-brand-soft)] text-[var(--gf-brand-dark)]">
              <Info className="h-5 w-5" />
            </span>
            <div>
              <p className="type-heading text-sm font-extrabold text-[var(--gf-ink)]">Phone &amp; Alerts</p>
              <p className="text-xs text-[var(--gf-ink-muted)]">Saved data &amp; alerts</p>
            </div>
          </Link>

          {user.role === 'admin' && (
            <Link
              to="/admin"
              onClick={hapticTap}
              className="tap-press col-span-2 flex min-h-14 items-center justify-between rounded-2xl border border-[var(--gf-brand-border)] bg-[var(--gf-brand-soft)] px-4 py-3 text-[var(--gf-brand-dark)] sm:col-span-4"
            >
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="h-5 w-5" />
                <span className="text-sm font-extrabold">Open Admin Console</span>
              </div>
              <ArrowRight className="h-5 w-5" />
            </Link>
          )}
        </section>

        {pushState === 'default' && !hidePushBanner && (
          <section className="card-surface flex items-center justify-between gap-3 rounded-2xl p-4">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--gf-brand-soft)] text-[var(--gf-brand-dark)]">
                <Bell className="h-5 w-5" />
              </span>
              <div>
                <p className="text-xs font-extrabold text-[var(--gf-ink)]">Enable order alerts</p>
                <p className="text-[11px] text-[var(--gf-ink-muted)]">Get a message when an order is confirmed, on its way, or delivered</p>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setHidePushBanner(true)}
                className="tap-press min-h-10 rounded-full px-2.5 text-xs font-semibold text-[var(--gf-ink-muted)]"
              >
                Later
              </button>
              <button
                type="button"
                disabled={enablingAlerts}
                onClick={() => void handleEnableAlerts()}
                className="tap-press min-h-10 rounded-full bg-[var(--gf-brand)] px-3.5 text-xs font-extrabold text-white disabled:opacity-60"
              >
                {enablingAlerts ? 'Enabling…' : 'Enable'}
              </button>
            </div>
          </section>
        )}
      </div>
    </AppShell>
  );
}
