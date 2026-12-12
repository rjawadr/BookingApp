import { useLiveQuery } from 'dexie-react-hooks';
import { AlertTriangle, CheckCircle2, Clock, PlusCircle, RefreshCw } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { formatPKR } from '../../../shared/contracts.ts';
import { db } from '../../lib/db.ts';
import { flushOutbox } from '../../lib/flush.ts';
import { hapticTap } from '../../lib/haptics.ts';
import { AppShell } from '../../ui/AppShell.tsx';

export function OrderSubmittedPage() {
  const { id } = useParams<{ id: string }>();

  const state = useLiveQuery(async () => {
    if (!id) return null;
    const [order, outbox] = await Promise.all([db.orders.get(id), db.outbox.get(id)]);
    return { order, outbox };
  }, [id]);

  if (!state) {
    return (
      <AppShell title="Order Status">
        <div className="card-surface rounded-2xl p-6 text-center text-sm text-[var(--gf-ink-muted)]">
          Loading order status…
        </div>
      </AppShell>
    );
  }

  if (!state.order) {
    return (
      <AppShell title="Order Not Found">
        <div className="card-surface rounded-2xl p-6 text-center">
          <p className="text-sm font-bold text-[var(--gf-ink)]">Order not found on this device.</p>
          <Link
            to="/orders"
            className="tap-press mt-4 inline-flex min-h-11 items-center rounded-full bg-[var(--gf-brand)] px-5 text-xs font-extrabold text-white"
          >
            Go to Orders
          </Link>
        </div>
      </AppShell>
    );
  }

  const { order, outbox } = state;
  const isFailed = outbox?.status === 'failed';
  const isQueued = order.status === 'queued' && !isFailed;
  const localRef = `LOCAL-${order.id.slice(0, 8).toUpperCase()}`;

  return (
    <AppShell title={isQueued ? 'Saved on Phone' : 'Order Submitted'}>
      <div className="space-y-4">
        {isFailed ? (
          <section className="animate-spring-in rounded-[28px] border-2 border-red-400 bg-red-50 p-6 text-red-950 shadow-sm">
            <AlertTriangle className="h-9 w-9 text-red-700" />
            <h1 className="type-display mt-3 text-2xl font-extrabold">Order Not Sent — Action Needed</h1>
            <p className="mt-1.5 text-sm">
              {outbox?.lastError || 'The office did not accept this order. Check the items and prices, then try again.'}
            </p>
            <p className="mt-2 font-mono-code text-xs font-semibold">Reference on this phone: {localRef}</p>
          </section>
        ) : isQueued ? (
          <section className="animate-spring-in rounded-[28px] border-2 border-amber-400 bg-amber-50 p-6 text-amber-950 shadow-sm">
            <Clock className="h-9 w-9 text-amber-700" />
            <h1 className="type-display mt-3 text-2xl font-extrabold">Saved on this phone</h1>
            <p className="mt-1.5 text-sm leading-relaxed">
              This order is saved safely on this phone, but it has not reached the office yet. It will be sent
              automatically as soon as the internet returns.
            </p>
            <div className="mt-4 inline-flex rounded-xl border border-amber-300 bg-white px-3.5 py-2 font-mono-code text-sm font-bold text-amber-900">
              {localRef}
            </div>
            {typeof navigator !== 'undefined' && navigator.onLine && (
              <div className="mt-4">
                <button
                  type="button"
                  onClick={() => {
                    hapticTap();
                    void flushOutbox();
                  }}
                  className="tap-press inline-flex min-h-11 items-center gap-2 rounded-full bg-amber-700 px-5 text-xs font-extrabold text-white"
                >
                  <RefreshCw className="h-4 w-4" />
                  Send Now
                </button>
              </div>
            )}
          </section>
        ) : (
          <section className="animate-spring-in rounded-[28px] bg-gradient-to-br from-[#079458] to-[#04643B] p-6 text-white shadow-lg ring-1 ring-white/20">
            <CheckCircle2 className="h-10 w-10 text-emerald-200" />
            <h1 className="type-display mt-3 text-2xl font-extrabold">Order Sent to the Office</h1>
            <p className="mt-1.5 text-sm text-emerald-100">
              The office has received your order and given it an official InstaBook number.
            </p>
            <div className="mt-4 inline-flex rounded-2xl bg-white/15 px-4 py-2 font-mono-code text-lg font-extrabold tracking-wide ring-1 ring-white/20">
              {order.orderNo}
            </div>
          </section>
        )}

        <div className="card-surface rounded-2xl p-4">
          <div className="flex items-center justify-between text-sm">
            <span className="font-semibold text-[var(--gf-ink-muted)]">Items</span>
            <span className="font-bold text-[var(--gf-ink)]">{order.lines.length}</span>
          </div>
          <div className="mt-2 flex items-center justify-between text-sm">
            <span className="font-semibold text-[var(--gf-ink-muted)]">Grand Total</span>
            <span className="text-base font-extrabold text-[var(--gf-ink)] tabular-nums">
              {formatPKR(order.grandTotal ?? 0)}
            </span>
          </div>
          {order.remarks && (
            <p className="mt-2 border-t border-[var(--gf-surface-muted)] pt-2 text-xs text-[var(--gf-ink-muted)]">
              Remarks: {order.remarks}
            </p>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Link
            to="/orders"
            onClick={hapticTap}
            className="card-surface tap-press flex min-h-12 items-center justify-center rounded-2xl px-4 text-sm font-extrabold text-[var(--gf-ink)]"
          >
            My Orders
          </Link>
          <Link
            to="/book/items"
            onClick={hapticTap}
            className="tap-press flex min-h-12 items-center justify-center gap-1.5 rounded-2xl bg-[var(--gf-brand)] px-4 text-sm font-extrabold text-white"
          >
            <PlusCircle className="h-4 w-4" />
            New Booking
          </Link>
        </div>
      </div>
    </AppShell>
  );
}
