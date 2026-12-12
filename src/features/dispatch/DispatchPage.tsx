import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { MapPin, Phone, RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { formatPKR, type OrderDTO } from '../../../shared/contracts.ts';
import { apiFetch } from '../../lib/api.ts';
import { formatLocalDateTime } from '../../lib/dates.ts';
import { hapticTap } from '../../lib/haptics.ts';
import { AppShell } from '../../ui/AppShell.tsx';
import { StatusPill } from '../../ui/StatusPill.tsx';

type Filter = 'active' | 'confirmed' | 'dispatched' | 'failed_delivery' | 'delivered';

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: 'active', label: 'Active' },
  { id: 'confirmed', label: 'To dispatch' },
  { id: 'dispatched', label: 'On the way' },
  { id: 'failed_delivery', label: 'Failed' },
  { id: 'delivered', label: 'Delivered' },
];

const ACTIVE_STATUSES = ['confirmed', 'dispatched', 'failed_delivery'];

function AmountBadge({ order }: { order: OrderDTO }) {
  const collect = order.codAmount != null && order.codAmount > 0 ? order.codAmount : null;
  const amount = collect ?? order.grandTotal ?? 0;
  if (amount <= 0) return null;
  return (
    <p
      className={`mt-2 inline-flex rounded-full px-2.5 py-1 text-xs font-extrabold ${
        collect != null ? 'bg-amber-100 text-amber-900' : 'bg-[var(--gf-canvas)] text-[var(--gf-ink)]'
      }`}
    >
      {collect != null ? `Collect ${formatPKR(collect)}` : `Amount ${formatPKR(amount)}`}
    </p>
  );
}

export function DispatchPage() {
  const [filter, setFilter] = useState<Filter>('active');

  const { data, isFetching, refetch } = useQuery({
    queryKey: ['dispatch-orders'],
    queryFn: () => apiFetch<{ orders: OrderDTO[] }>('/orders'),
    refetchInterval: 30_000,
  });

  const orders = data?.orders ?? [];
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
            Only orders the office assigned to you are shown here.
          </p>
          <button
            type="button"
            onClick={() => void refetch()}
            className="tap-press inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full border border-[var(--gf-border)] bg-white px-3.5 text-xs font-bold"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        <div className="flex gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible">
          {FILTERS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                hapticTap();
                setFilter(item.id);
              }}
              className={`tap-press inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-xs font-bold ${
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
                    <p className="text-[11px] text-[var(--gf-ink-muted)]">
                      {formatLocalDateTime(order.clientCreatedAt)} ·{' '}
                      {order.lines.reduce((sum, line) => sum + line.qty, 0)} units
                    </p>
                  </div>
                  <StatusPill status={order.status} />
                </div>

                <div className="mt-2 space-y-1 text-xs text-[var(--gf-ink-muted)]">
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

                <AmountBadge order={order} />
              </Link>
            ))}
          </div>
        )}
      </div>
    </AppShell>
  );
}
