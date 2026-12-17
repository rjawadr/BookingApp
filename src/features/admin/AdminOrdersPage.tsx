import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Download, RefreshCw, Search, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  ALLOWED_STATUS_TRANSITIONS,
  formatPKR,
  orderStatusLabel,
  SERVER_ORDER_STATUSES,
  type OrderDTO,
  type ServerOrderStatus,
  type UserDTO,
} from '../../../shared/contracts.ts';
import { apiFetch, ApiError } from '../../lib/api.ts';
import { downloadCsv } from '../../lib/csv.ts';
import { dateStamp, formatLocalDateTime, localDayStartIso } from '../../lib/dates.ts';
import { hapticTap } from '../../lib/haptics.ts';
import { useDebouncedValue } from '../../lib/useDebouncedValue.ts';
import { Sheet } from '../../ui/Sheet.tsx';
import { StatusPill } from '../../ui/StatusPill.tsx';
import { useToastStore } from '../../ui/Toast.tsx';
import { AdminLayout } from './AdminLayout.tsx';

const ACTION_LABEL: Record<ServerOrderStatus, string> = {
  submitted: 'Submitted',
  confirmed: 'Confirm',
  dispatched: 'Dispatch',
  delivered: 'Deliver',
  failed_delivery: 'Failed',
  cancelled: 'Cancel',
};

type RangeKey = 'all' | 'today' | '7d' | '30d';

const RANGE_OPTIONS: Array<{ key: RangeKey; label: string }> = [
  { key: 'all', label: 'All time' },
  { key: 'today', label: 'Today' },
  { key: '7d', label: '7 days' },
  { key: '30d', label: '30 days' },
];

interface AdminOrdersResponse {
  orders: OrderDTO[];
  counts: Record<string, number>;
}

function rangeParams(range: RangeKey): { from?: string; to?: string } {
  if (range === 'all') return {};
  const days = range === 'today' ? 0 : range === '7d' ? 6 : 29;
  return {
    from: localDayStartIso(-days),
    to: localDayStartIso(0),
  };
}

export function AdminOrdersPage() {
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [bookerFilter, setBookerFilter] = useState<string>('');
  const [dispatcherFilter, setDispatcherFilter] = useState<string>('');
  const [search, setSearch] = useState('');
  const [range, setRange] = useState<RangeKey>('all');
  const [cancelTarget, setCancelTarget] = useState<{ id: string; orderNo: string; version?: number } | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const debouncedSearch = useDebouncedValue(search, 250).trim();
  const queryClient = useQueryClient();
  const pushToast = useToastStore((s) => s.push);

  const { data: usersData } = useQuery<{ users: UserDTO[] }>({
    queryKey: ['admin-users'],
    staleTime: 5 * 60_000,
    queryFn: () => apiFetch<{ users: UserDTO[] }>('/users'),
  });

  const bookers = (usersData?.users ?? []).filter((u) => u.role === 'booker' || u.role === 'admin');
  const dispatchers = (usersData?.users ?? []).filter((u) => u.role === 'dispatcher');

  const { data, isFetching, refetch } = useQuery({
    queryKey: ['admin-orders', statusFilter, bookerFilter, dispatcherFilter, debouncedSearch, range],
    placeholderData: keepPreviousData,
    queryFn: () => {
      const params = new URLSearchParams();
      if (statusFilter) params.set('status', statusFilter);
      if (bookerFilter) params.set('bookerId', bookerFilter);
      if (dispatcherFilter) params.set('dispatcherId', dispatcherFilter);
      if (debouncedSearch) params.set('q', debouncedSearch);
      const dates = rangeParams(range);
      if (dates.from) params.set('from', dates.from);
      if (dates.to) params.set('to', dates.to);
      const query = params.toString();
      return apiFetch<AdminOrdersResponse>(`/orders${query ? `?${query}` : ''}`);
    },
  });

  const statusMutation = useMutation({
    mutationFn: ({
      id,
      status,
      note,
      expectedVersion,
    }: {
      id: string;
      status: ServerOrderStatus;
      note?: string;
      expectedVersion?: number;
    }) =>
      apiFetch<{ order: OrderDTO }>(`/orders/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status, note, expectedVersion }),
      }),
    onSuccess: (res) => {
      pushToast(`Order ${res.order.orderNo ?? res.order.id} marked as ${res.order.status}`, 'success');
      setCancelTarget(null);
      setCancelReason('');
      void queryClient.invalidateQueries({ queryKey: ['admin-orders'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-order', res.order.id] });
      void queryClient.invalidateQueries({ queryKey: ['admin-reports'] });
      void queryClient.invalidateQueries({ queryKey: ['orders'] });
    },
    onError: (err) => {
      pushToast(err instanceof ApiError ? err.message : 'Could not update the order status', 'error');
    },
  });

  const orders = data?.orders ?? [];
  const counts = data?.counts ?? {};
  const allCount = Object.values(counts).reduce((sum, value) => sum + value, 0);

  const handleExport = () => {
    if (orders.length === 0) return;
    hapticTap();
    downloadCsv(
      `instabook-orders-${dateStamp()}.csv`,
      ['Order No', 'Booked On', 'Customer', 'Booker', 'Dispatcher', 'Status', 'Items', 'Units', 'Grand Total (PKR)', 'Remarks'],
      orders.map((order) => [
        order.orderNo ?? order.id,
        formatLocalDateTime(order.clientCreatedAt),
        order.customerName ?? '',
        order.bookerName ?? '',
        order.dispatcherName ?? '',
        order.status,
        order.lines.length,
        order.lines.reduce((sum, line) => sum + line.qty, 0),
        order.grandTotal ?? 0,
        order.remarks ?? '',
      ]),
    );
    pushToast(`${orders.length} order(s) downloaded`, 'success');
  };

  const hasFilters =
    Boolean(debouncedSearch) ||
    range !== 'all' ||
    Boolean(statusFilter) ||
    Boolean(bookerFilter) ||
    Boolean(dispatcherFilter);

  return (
    <AdminLayout onSynced={() => void refetch()}>
      <div className="space-y-4">
        <section className="card-surface space-y-3 rounded-[22px] p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--gf-ink-muted)]" />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search order no, customer, booker, item, or remarks…"
                aria-label="Search orders"
                className="min-h-11 w-full rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] ps-9 pe-9 text-sm"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Clear search"
                  className="absolute end-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-[var(--gf-ink-muted)] hover:bg-black/5"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleExport}
                disabled={orders.length === 0}
                className="tap-press inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[var(--gf-border)] bg-white px-3.5 text-xs font-bold disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" />
                Download
              </button>
              <button
                type="button"
                onClick={() => void refetch()}
                className="tap-press inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[var(--gf-border)] bg-white px-3.5 text-xs font-bold"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
            <select
              aria-label="Filter by booker"
              value={bookerFilter}
              onChange={(e) => setBookerFilter(e.target.value)}
              className="min-h-10 rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3 text-xs font-bold text-[var(--gf-ink)]"
            >
              <option value="">All bookers</option>
              {bookers.map((b) => (
                <option key={b.id} value={b.id}>
                  Booker: {b.name} (@{b.username})
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by dispatcher"
              value={dispatcherFilter}
              onChange={(e) => setDispatcherFilter(e.target.value)}
              className="min-h-10 rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3 text-xs font-bold text-[var(--gf-ink)]"
            >
              <option value="">All dispatchers</option>
              <option value="unassigned">Unassigned orders</option>
              {dispatchers.map((d) => (
                <option key={d.id} value={d.id}>
                  Dispatcher: {d.name} (@{d.username})
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {RANGE_OPTIONS.map((option) => (
              <button
                key={option.key}
                type="button"
                onClick={() => setRange(option.key)}
                className={`tap-press min-h-9 rounded-full px-3 text-[11px] font-bold ${
                  range === option.key
                    ? 'bg-[var(--gf-brand-soft)] text-[var(--gf-brand-dark)]'
                    : 'border border-[var(--gf-border)] bg-white text-[var(--gf-ink-muted)]'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </section>

        <div className="flex flex-wrap gap-1.5">
          {['', ...SERVER_ORDER_STATUSES].map((status) => {
            const count = status ? counts[status] ?? 0 : allCount;
            return (
              <button
                key={status || 'all'}
                type="button"
                onClick={() => setStatusFilter(status)}
                className={`tap-press inline-flex min-h-10 items-center gap-1.5 rounded-full px-3.5 text-xs font-bold capitalize ${
                  statusFilter === status
                    ? 'bg-[var(--gf-ink)] text-white'
                    : 'border border-[var(--gf-border)] bg-white text-[var(--gf-ink-muted)]'
                }`}
              >
                <span>{status ? orderStatusLabel(status) : 'All'}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums ${
                    statusFilter === status ? 'bg-white/20 text-white' : 'bg-[var(--gf-canvas)] text-[var(--gf-ink)]'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {orders.length === 0 ? (
          <div className="card-surface rounded-2xl p-8 text-center text-sm text-[var(--gf-ink-muted)]">
            <p>{hasFilters ? 'No orders match these filters.' : 'No orders found.'}</p>
            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setRange('all');
                  setStatusFilter('');
                  setBookerFilter('');
                  setDispatcherFilter('');
                }}
                className="tap-press mt-3 min-h-10 rounded-full border border-[var(--gf-border)] bg-white px-4 text-xs font-bold"
              >
                Clear filters
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Mobile cards (< 640px) */}
            <div className="space-y-3 lg:hidden">
              {orders.map((order) => (
                <div key={order.id} className="card-surface rounded-2xl p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <Link
                        to={`/admin/orders/${order.id}`}
                        onClick={hapticTap}
                        className="font-mono-code text-sm font-extrabold text-[var(--gf-ink)] underline-offset-2 hover:underline"
                      >
                        {order.orderNo ?? order.id}
                      </Link>
                      {order.customerName && (
                        <p className="text-xs font-bold text-[var(--gf-ink)]">{order.customerName}</p>
                      )}
                      <p className="text-xs font-semibold text-[var(--gf-ink-muted)]">{order.bookerName}</p>
                      {order.dispatcherName && (
                        <p className="text-[11px] font-semibold text-[var(--gf-brand-dark)]">
                          Delivery: {order.dispatcherName}
                        </p>
                      )}
                      <p className="text-[11px] text-[var(--gf-ink-muted)]">
                        {formatLocalDateTime(order.clientCreatedAt)}
                      </p>
                    </div>
                    <StatusPill status={order.status} />
                  </div>
                  <div className="mt-2 flex items-center justify-between text-sm">
                    <span className="text-xs text-[var(--gf-ink-muted)]">{order.lines.length} item(s)</span>
                    <span className="font-extrabold text-[var(--gf-brand-dark)] tabular-nums">
                      {formatPKR(order.grandTotal ?? 0)}
                    </span>
                  </div>
                  {order.remarks && <p className="mt-1.5 text-xs text-[var(--gf-ink-muted)]">{order.remarks}</p>}
                  <Link
                    to={`/admin/orders/${order.id}`}
                    onClick={hapticTap}
                    className="tap-press mt-3 flex min-h-10 items-center justify-center rounded-xl border border-[var(--gf-brand-border)] bg-[var(--gf-brand-soft)] text-xs font-extrabold text-[var(--gf-brand-dark)]"
                  >
                    Manage Order
                  </Link>
                </div>
              ))}
            </div>

            {/* Desktop table (>= 1024px) */}
            <div className="card-surface hidden overflow-x-auto rounded-[22px] lg:block">
              <table className="w-full text-start text-sm">
                <thead className="border-b border-[var(--gf-border)] bg-[var(--gf-canvas)] text-xs font-extrabold text-[var(--gf-ink-muted)]">
                  <tr>
                    <th className="px-4 py-3 text-start">Order #</th>
                    <th className="px-4 py-3 text-start">Customer &amp; Booker</th>
                    <th className="px-4 py-3 text-start">Items</th>
                    <th className="px-4 py-3 text-end">Total</th>
                    <th className="px-4 py-3 text-start">Status</th>
                    <th className="px-4 py-3 text-end">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--gf-surface-muted)]">
                  {orders.map((order) => {
                    const transitions =
                      order.status === 'queued'
                        ? []
                        : (ALLOWED_STATUS_TRANSITIONS[order.status as ServerOrderStatus] ?? []).filter(
                            (next) =>
                              next !== 'failed_delivery' &&
                              (next !== 'dispatched' || Boolean(order.dispatcherId)),
                          );
                    return (
                      <tr key={order.id} className="hover:bg-[var(--gf-canvas)]/60">
                        <td className="px-4 py-3">
                          <Link
                            to={`/admin/orders/${order.id}`}
                            onClick={hapticTap}
                            className="font-mono-code text-xs font-extrabold text-[var(--gf-ink)] underline-offset-2 hover:underline"
                          >
                            {order.orderNo ?? order.id}
                          </Link>
                          <p className="text-[11px] text-[var(--gf-ink-muted)]">
                            {formatLocalDateTime(order.clientCreatedAt)}
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          {order.customerName && (
                            <p className="font-bold text-[var(--gf-ink)]">{order.customerName}</p>
                          )}
                          <p className="text-xs font-semibold text-[var(--gf-ink-muted)]">{order.bookerName}</p>
                          {order.dispatcherName && (
                            <p className="text-[11px] font-semibold text-[var(--gf-brand-dark)]">
                              Delivery: {order.dispatcherName}
                            </p>
                          )}
                          {order.remarks && (
                            <p className="max-w-xs truncate text-xs text-[var(--gf-ink-muted)]">{order.remarks}</p>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs text-[var(--gf-ink-muted)]">
                          {order.lines.reduce((sum, line) => sum + line.qty, 0)} units ({order.lines.length} items)
                        </td>
                        <td className="px-4 py-3 text-end font-extrabold text-[var(--gf-brand-dark)] tabular-nums">
                          {formatPKR(order.grandTotal ?? 0)}
                        </td>
                        <td className="px-4 py-3">
                          <StatusPill status={order.status} />
                        </td>
                        <td className="px-4 py-3 text-end">
                          <div className="inline-flex flex-wrap justify-end gap-1.5">
                            <Link
                              to={`/admin/orders/${order.id}`}
                              onClick={hapticTap}
                              className="inline-flex min-h-9 items-center rounded-lg border border-[var(--gf-border)] px-2.5 text-xs font-bold text-[var(--gf-ink)] hover:bg-[var(--gf-canvas)]"
                            >
                              {order.status === 'confirmed' && !order.dispatcherId ? 'Assign' : 'View'}
                            </Link>
                            {transitions.map((next) => (
                              <button
                                key={next}
                                type="button"
                                disabled={statusMutation.isPending}
                                onClick={() => {
                                  if (next === 'cancelled') {
                                    setCancelReason('');
                                    setCancelTarget({
                                      id: order.id,
                                      orderNo: order.orderNo ?? order.id.slice(0, 8),
                                      version: order.version,
                                    });
                                  } else {
                                    statusMutation.mutate({
                                      id: order.id,
                                      status: next,
                                      expectedVersion: order.version,
                                    });
                                  }
                                }}
                                className={`min-h-9 rounded-lg px-2.5 text-xs font-bold disabled:opacity-60 ${
                                  next === 'cancelled'
                                    ? 'border border-red-200 text-red-700 hover:bg-red-50'
                                    : 'bg-[var(--gf-brand)] text-white hover:bg-[var(--gf-brand-dark)]'
                                }`}
                              >
                                {ACTION_LABEL[next]}
                              </button>
                            ))}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      <Sheet
        open={Boolean(cancelTarget)}
        onClose={() => {
          setCancelTarget(null);
          setCancelReason('');
        }}
        title={cancelTarget ? `Cancel ${cancelTarget.orderNo}` : 'Cancel Order'}
      >
        <div className="space-y-3">
          <p className="text-xs text-[var(--gf-ink-muted)]">
            A reason is required to cancel an order. This will notify the booker and record in the audit log.
          </p>
          <textarea
            rows={3}
            maxLength={240}
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
            placeholder="Reason for cancellation…"
            className="w-full rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] p-3 text-sm"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setCancelTarget(null);
                setCancelReason('');
              }}
              className="tap-press min-h-10 rounded-xl border border-[var(--gf-border)] px-4 text-xs font-bold"
            >
              Back
            </button>
            <button
              type="button"
              disabled={statusMutation.isPending || !cancelReason.trim() || !cancelTarget}
              onClick={() =>
                cancelTarget &&
                statusMutation.mutate({
                  id: cancelTarget.id,
                  status: 'cancelled',
                  note: cancelReason.trim(),
                  expectedVersion: cancelTarget.version,
                })
              }
              className="tap-press min-h-10 rounded-xl bg-red-700 px-4 text-xs font-extrabold text-white disabled:opacity-50"
            >
              Confirm Cancel
            </button>
          </div>
        </div>
      </Sheet>
    </AdminLayout>
  );
}
