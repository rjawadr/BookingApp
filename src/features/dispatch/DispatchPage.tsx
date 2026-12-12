import { useQuery } from '@tanstack/react-query';
import { useLiveQuery } from 'dexie-react-hooks';
import { Calendar, MapPin, Phone, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { formatPKR, type OrderDTO } from '../../../shared/contracts.ts';
import { apiFetch } from '../../lib/api.ts';
import { formatLocalDateTime } from '../../lib/dates.ts';
import { db } from '../../lib/db.ts';
import { hapticTap } from '../../lib/haptics.ts';
import { AppShell } from '../../ui/AppShell.tsx';
import { StatusPill } from '../../ui/StatusPill.tsx';
import { useAuthStore } from '../auth/auth.store.ts';

type Filter = 'active' | 'dispatched' | 'failed_delivery' | 'delivered';

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: 'active', label: 'Active' },
  { id: 'dispatched', label: 'On the way' },
  { id: 'failed_delivery', label: 'Failed' },
  { id: 'delivered', label: 'Delivered' },
];

const ACTIVE_STATUSES = ['dispatched', 'failed_delivery'];

export function DispatchPage() {
  const user = useAuthStore((s) => s.user)!;
  const [filter, setFilter] = useState<Filter>('active');

  const { isFetching, refetch } = useQuery({
    queryKey: ['dispatch-orders', user.id],
    enabled: typeof navigator === 'undefined' || navigator.onLine,
    refetchInterval: 30_000,
    queryFn: async () => {
      const res = await apiFetch<{ orders: OrderDTO[] }>('/orders');
      if (res.orders.length > 0) {
        await db.orders.bulkPut(res.orders);
      }
      return res;
    },
  });

  const localOrders = useLiveQuery(async () => {
    const all = await db.orders.toArray();
    const mine = all.filter(
      (o) =>
        o.dispatcherId === user.id &&
        ['dispatched', 'failed_delivery', 'delivered'].includes(o.status),
    );
    return mine.sort((a, b) => {
      const aDue = a.deliveryDate ? Date.parse(a.deliveryDate) : null;
      const bDue = b.deliveryDate ? Date.parse(b.deliveryDate) : null;
      if (aDue !== null && bDue !== null && aDue !== bDue) return aDue - bDue;
      if (aDue !== null && bDue === null) return -1;
      if (aDue === null && bDue !== null) return 1;
      return Date.parse(b.clientCreatedAt) - Date.parse(a.clientCreatedAt);
    });
  }, [user.id], [] as OrderDTO[]);

  const orders = localOrders ?? [];
  const countFor = (key: Filter) =>
    key === 'active'
      ? orders.filter((o) => ACTIVE_STATUSES.includes(o.status)).length
      : orders.filter((o) => o.status === key).length;

  const visible =
    filter === 'active'
      ? orders.filter((o) => ACTIVE_STATUSES.includes(o.status))
      : orders.filter((o) => o.status === filter);

  return (
    <AppShell title="My Deliveries" onSynced={() => void refetch()}>
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-semibold text-[var(--gf-ink-muted)]">
            Assigned deliveries sorted by due date. Available offline after loading.
          </p>
          <button
            type="button"
            onClick={() => void refetch()}
            className="tap-press inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border border-[var(--gf-border)] bg-white px-4 text-xs font-bold"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {FILTERS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                hapticTap();
                setFilter(item.id);
              }}
              className={`tap-press inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-4 text-xs font-bold ${
                filter === item.id
                  ? 'bg-[var(--gf-brand)] text-white'
                  : 'border border-[var(--gf-border)] bg-white text-[var(--gf-ink-muted)]'
              }`}
            >
              {item.label}
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums ${
                  filter === item.id ? 'bg-white/20 text-white' : 'bg-[var(--gf-canvas)] text-[var(--gf-ink)]'
                }`}
              >
                {countFor(item.id)}
              </span>
            </button>
          ))}
        </div>

        {visible.length === 0 ? (
          <div className="card-surface rounded-2xl p-8 text-center text-sm text-[var(--gf-ink-muted)]">
            Nothing here right now.
          </div>
        ) : (
          <div className="space-y-3">
            {visible.map((order) => (
              <Link
                key={order.id}
                to={`/dispatch/orders/${order.id}`}
                onClick={hapticTap}
                className="card-surface tap-press block rounded-2xl p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-mono-code text-sm font-extrabold text-[var(--gf-ink)]">
                      {order.orderNo ?? order.id.slice(0, 8).toUpperCase()}
                    </p>
                    {order.customerName && (
                      <p className="mt-0.5 truncate text-sm font-bold text-[var(--gf-ink)]">
                        {order.customerName}
                      </p>
                    )}
                    <p className="text-[11px] text-[var(--gf-ink-muted)]">
                      {formatLocalDateTime(order.clientCreatedAt)} ·{' '}
                      {order.lines.reduce((sum, line) => sum + line.qty, 0)} units
                    </p>
                  </div>
                  <StatusPill status={order.status} />
                </div>

                <div className="mt-2.5 space-y-1.5 text-xs text-[var(--gf-ink-muted)]">
                  {order.deliveryDate && (
                    <p className="flex items-center gap-1.5 font-semibold text-[var(--gf-ink)]">
                      <Calendar className="h-3.5 w-3.5 shrink-0 text-[var(--gf-brand)]" />
                      Due {order.deliveryDate.slice(0, 10)}
                    </p>
                  )}
                  <p className="flex items-start gap-1.5">
                    <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span className="line-clamp-2">
                      {order.deliveryAddress || order.remarks || 'No address given'}
                    </span>
                  </p>
                  {order.contactPhone && (
                    <p className="flex items-center gap-1.5">
                      <Phone className="h-3.5 w-3.5 shrink-0" />
                      {order.contactPhone}
                    </p>
                  )}
                </div>

                {order.paymentMethod === 'cash_on_delivery' && order.codAmount != null && order.codAmount > 0 && (
                  <p className="mt-2.5 inline-flex rounded-full bg-amber-100 px-3 py-1 text-xs font-extrabold text-amber-900">
                    Collect amount: {formatPKR(order.codAmount)}
                  </p>
                )}
              </Link>
            ))}
          </div>
        )}
      </div>
    </AppShell>
  );
}
