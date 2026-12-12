import { useMemo, useState } from 'react';
import { ChevronRight, Edit3, RefreshCw, RotateCcw, Search, Trash2, X } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { formatPKR } from '../../../shared/contracts.ts';
import { localDayStartIso } from '../../lib/dates.ts';
import { hapticSuccess, hapticTap } from '../../lib/haptics.ts';
import { removeFailedOutboxOrder, retryOutboxItem } from '../../lib/queue.ts';
import { AppShell } from '../../ui/AppShell.tsx';
import { StatusPill } from '../../ui/StatusPill.tsx';
import { useToastStore } from '../../ui/Toast.tsx';
import { useAuthStore } from '../auth/auth.store.ts';
import { repeatOrderToCart, useLocalOrders, useOrdersSync, type OrderWithOutbox } from './useOrders.ts';

type FilterTab =
  | 'all'
  | 'queued'
  | 'submitted'
  | 'confirmed'
  | 'dispatched'
  | 'delivered'
  | 'failed_delivery'
  | 'cancelled';

type DateRange = 'all' | 'today' | '7d' | '30d';

export function OrdersPage() {
  const user = useAuthStore((s) => s.user)!;
  const { refetch, isFetching } = useOrdersSync(true);
  const orders = useLocalOrders(user.role === 'booker' ? user.id : undefined);
  const [filter, setFilter] = useState<FilterTab>('all');
  const [search, setSearch] = useState('');
  const [dateRange, setDateRange] = useState<DateRange>('all');
  const pushToast = useToastStore((s) => s.push);
  const navigate = useNavigate();

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const minTs =
      dateRange === 'all'
        ? null
        : Date.parse(localDayStartIso(dateRange === 'today' ? 0 : dateRange === '7d' ? -6 : -29));

    return orders.filter((order) => {
      if (filter === 'queued') {
        if (order.status !== 'queued' && !order.outbox) return false;
      } else if (filter !== 'all' && order.status !== filter) {
        return false;
      }

      if (minTs !== null && Date.parse(order.clientCreatedAt) < minTs) {
        return false;
      }

      if (q) {
        const hay = [
          order.orderNo ?? '',
          order.customerName ?? '',
          order.remarks ?? '',
          order.deliveryAddress ?? '',
          ...order.lines.map((l) => l.itemName),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });
  }, [orders, filter, search, dateRange]);

  const handleEditFailed = async (order: OrderWithOutbox) => {
    hapticTap();
    const res = await repeatOrderToCart(order);
    await removeFailedOutboxOrder(order.id);
    if (res.added > 0) {
      pushToast('Loaded into the cart with today’s prices', 'info');
      navigate('/book/cart');
    } else {
      pushToast('No available items to edit. The unsent order was removed.', 'error');
    }
  };

  const handleRetry = async (id: string) => {
    hapticTap();
    const res = await retryOutboxItem(id);
    if (res.sent > 0) {
      hapticSuccess();
      pushToast('Order sent to the office', 'success');
      void refetch();
    } else if (res.failed > 0) {
      pushToast('The order still could not be sent. Check the items and prices.', 'error');
    } else {
      pushToast('Saved. It will be sent when the internet returns.', 'info');
    }
  };

  const handleRepeat = async (order: OrderWithOutbox) => {
    hapticTap();
    const res = await repeatOrderToCart(order);
    if (res.added === 0) {
      pushToast('None of those items are available right now', 'error');
      return;
    }
    hapticSuccess();
    pushToast(
      res.skipped > 0 ? `${res.added} items added, ${res.skipped} unavailable` : `${res.added} items added to cart`,
      'success',
    );
    navigate('/book/cart');
  };

  const tabs: Array<{ id: FilterTab; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'queued', label: 'Waiting to Send' },
    { id: 'submitted', label: 'Submitted' },
    { id: 'confirmed', label: 'Confirmed' },
    { id: 'dispatched', label: 'Dispatched' },
    { id: 'delivered', label: 'Delivered' },
    { id: 'failed_delivery', label: 'Failed Delivery' },
    { id: 'cancelled', label: 'Cancelled' },
  ];

  const dateRanges: Array<{ id: DateRange; label: string }> = [
    { id: 'all', label: 'All dates' },
    { id: 'today', label: 'Today' },
    { id: '7d', label: '7 days' },
    { id: '30d', label: '30 days' },
  ];

  return (
    <AppShell title="My Orders" onSynced={() => void refetch()}>
      <div className="space-y-4">
        <div className="card-surface space-y-2.5 rounded-2xl p-3">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--gf-ink-muted)]" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search customer, order #, remarks, or item…"
                aria-label="Search my orders"
                className="min-h-10 w-full rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] ps-9 pe-8 text-xs font-semibold"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Clear search"
                  className="absolute end-1.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-[var(--gf-ink-muted)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <button
              type="button"
              aria-label="Refresh orders"
              onClick={() => {
                hapticTap();
                void refetch();
              }}
              className="tap-press flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--gf-border)] bg-white text-[var(--gf-ink)]"
            >
              <RefreshCw className={`h-4 w-4 ${isFetching ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {dateRanges.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => {
                  hapticTap();
                  setDateRange(d.id);
                }}
                className={`tap-press min-h-8 rounded-full px-3 text-[11px] font-bold ${
                  dateRange === d.id
                    ? 'bg-[var(--gf-brand-soft)] text-[var(--gf-brand-dark)]'
                    : 'border border-[var(--gf-border)] bg-white text-[var(--gf-ink-muted)]'
                }`}
              >
                {d.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                hapticTap();
                setFilter(t.id);
              }}
              className={`tap-press min-h-10 shrink-0 rounded-full px-3.5 text-xs font-extrabold ${
                filter === t.id
                  ? 'bg-[var(--gf-brand)] text-white shadow-xs'
                  : 'border border-[var(--gf-border)] bg-white text-[var(--gf-ink-muted)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {filtered.length === 0 ? (
          <div className="card-surface animate-spring-in rounded-[28px] p-8 text-center">
            <p className="type-heading text-sm font-extrabold text-[var(--gf-ink)]">No orders match this view</p>
            <Link
              to="/book/items"
              onClick={hapticTap}
              className="tap-press mt-4 inline-flex min-h-11 items-center rounded-full bg-[var(--gf-brand)] px-6 text-sm font-extrabold text-white"
            >
              Start New Booking
            </Link>
          </div>
        ) : (
          <div className="space-y-3">
            {filtered.map((order) => {
              const isFailed = order.outbox?.status === 'failed';
              const displayNo = order.orderNo ?? `LOCAL-${order.id.slice(0, 8).toUpperCase()}`;
              return (
                <div
                  key={order.id}
                  className={`card-surface rounded-2xl p-4 ${isFailed ? '!border-red-300 bg-red-50/40' : ''}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <Link to={`/orders/${order.id}`} onClick={hapticTap} className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-code text-sm font-extrabold text-[var(--gf-ink)]">
                          {displayNo}
                        </span>
                        <StatusPill status={order.status} failed={isFailed} />
                      </div>
                      {order.customerName && (
                        <p className="mt-1 truncate text-xs font-bold text-[var(--gf-ink)]">{order.customerName}</p>
                      )}
                      <p className="mt-0.5 text-xs text-[var(--gf-ink-muted)]">
                        {new Date(order.clientCreatedAt).toLocaleString()} · {order.lines.length} item(s)
                        {order.deliveryDate ? ` · Due ${order.deliveryDate.slice(0, 10)}` : ''}
                      </p>
                      {order.remarks && (
                        <p className="mt-1 truncate text-xs font-medium text-[var(--gf-ink)]">{order.remarks}</p>
                      )}
                    </Link>

                    <div className="text-end">
                      <p className="text-sm font-extrabold text-[var(--gf-brand-dark)] tabular-nums">
                        {formatPKR(order.grandTotal ?? 0)}
                      </p>
                      <Link
                        to={`/orders/${order.id}`}
                        onClick={hapticTap}
                        className="mt-1 inline-flex items-center gap-0.5 text-xs font-bold text-[var(--gf-ink-muted)]"
                      >
                        Details
                        <ChevronRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                  </div>

                  {isFailed && order.outbox && (
                    <div className="mt-3 rounded-xl border border-red-200 bg-white p-3">
                      <p className="text-xs font-bold text-red-800">
                        The office could not accept this order: {order.outbox.lastError || 'Please check the items and prices.'}
                      </p>
                      <div className="mt-2.5 flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => void handleEditFailed(order)}
                          className="tap-press inline-flex min-h-10 items-center gap-1.5 rounded-full bg-[var(--gf-brand)] px-3.5 text-xs font-bold text-white"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          Fix in Cart
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRetry(order.id)}
                          className="tap-press inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[var(--gf-border)] px-3.5 text-xs font-bold text-[var(--gf-ink)]"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          Try Again
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            hapticTap();
                            void removeFailedOutboxOrder(order.id);
                          }}
                          className="tap-press inline-flex min-h-10 items-center gap-1.5 rounded-full px-3 text-xs font-bold text-red-700"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Discard
                        </button>
                      </div>
                    </div>
                  )}

                  {!isFailed && order.status !== 'queued' && (
                    <div className="mt-3 flex justify-end border-t border-[var(--gf-surface-muted)] pt-2.5">
                      <button
                        type="button"
                        onClick={() => void handleRepeat(order)}
                        className="tap-press inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3.5 text-xs font-bold text-[var(--gf-ink)] hover:border-[var(--gf-brand)]"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Repeat Order
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </AppShell>
  );
}
