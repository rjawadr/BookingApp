import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ArrowLeft, Check, RefreshCw, X } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import {
  ALLOWED_STATUS_TRANSITIONS,
  formatPKR,
  type OrderDTO,
  type ServerOrderStatus,
} from '../../../shared/contracts.ts';
import { apiFetch, ApiError } from '../../lib/api.ts';
import { formatLocalDateTime } from '../../lib/dates.ts';
import { hapticTap } from '../../lib/haptics.ts';
import { OrderTimeline } from '../../ui/OrderTimeline.tsx';
import { StatusPill } from '../../ui/StatusPill.tsx';
import { useToastStore } from '../../ui/Toast.tsx';
import { AdminLayout } from './AdminLayout.tsx';

const ACTION_LABEL: Record<ServerOrderStatus, string> = {
  submitted: 'Submitted',
  confirmed: 'Confirm Order',
  dispatched: 'Mark Dispatched',
  delivered: 'Mark Delivered',
  cancelled: 'Cancel Order',
};

export function AdminOrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const [note, setNote] = useState('');

  const { data, isLoading, isFetching, refetch } = useQuery<{ order: OrderDTO }>({
    queryKey: ['admin-order', id],
    enabled: Boolean(id),
    queryFn: () => apiFetch<{ order: OrderDTO }>(`/orders/${id}`),
  });

  const statusMutation = useMutation({
    mutationFn: ({ status }: { status: ServerOrderStatus }) =>
      apiFetch<{ order: OrderDTO }>(`/orders/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status, note: note.trim() || undefined }),
      }),
    onSuccess: (res) => {
      pushToast(`Order marked as ${res.order.status}`, 'success');
      setNote('');
      queryClient.setQueryData(['admin-order', id], res);
      void queryClient.invalidateQueries({ queryKey: ['admin-orders'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-reports'] });
      void queryClient.invalidateQueries({ queryKey: ['orders'] });
    },
    onError: (err) => {
      pushToast(err instanceof ApiError ? err.message : 'Could not update the order status', 'error');
    },
  });

  const order = data?.order;
  const transitions =
    order && order.status !== 'queued'
      ? ALLOWED_STATUS_TRANSITIONS[order.status as ServerOrderStatus] ?? []
      : [];

  return (
    <AdminLayout onSynced={() => void refetch()}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link
            to="/admin"
            onClick={hapticTap}
            className="tap-press inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[var(--gf-border)] bg-white px-4 text-xs font-bold text-[var(--gf-ink)]"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Orders
          </Link>
          <button
            type="button"
            onClick={() => void refetch()}
            className="tap-press inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[var(--gf-border)] bg-white px-3.5 text-xs font-bold"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {isLoading ? (
          <div className="card-surface rounded-2xl p-8 text-center text-sm text-[var(--gf-ink-muted)]">
            Loading order…
          </div>
        ) : !order ? (
          <div className="card-surface rounded-2xl p-8 text-center text-sm text-[var(--gf-ink-muted)]">
            Order not found.
          </div>
        ) : (
          <>
            <section className="card-surface animate-spring-in rounded-[24px] p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-mono-code text-base font-extrabold text-[var(--gf-ink)]">
                    {order.orderNo ?? `LOCAL-${order.id.slice(0, 8).toUpperCase()}`}
                  </p>
                  <p className="mt-0.5 text-xs text-[var(--gf-ink-muted)]">
                    {order.bookerName ?? 'Unknown booker'} · {formatLocalDateTime(order.clientCreatedAt)}
                  </p>
                </div>
                <StatusPill status={order.status} />
              </div>

              {order.remarks && (
                <p className="mt-3 rounded-2xl bg-[var(--gf-canvas)] p-3 text-xs text-[var(--gf-ink)]">
                  <span className="font-bold">Remarks: </span>
                  {order.remarks}
                </p>
              )}

              <div className="mt-4 divide-y divide-[var(--gf-surface-muted)]">
                {order.lines.map((line, index) => (
                  <div
                    key={line.id ?? `${line.itemId}-${index}`}
                    className="flex items-start justify-between gap-3 py-2.5"
                  >
                    <div>
                      <p className="text-sm font-bold text-[var(--gf-ink)]">
                        {line.itemName}{' '}
                        <span className="text-xs font-normal text-[var(--gf-ink-muted)]">({line.packLabel})</span>
                      </p>
                      <p className="text-xs text-[var(--gf-ink-muted)] tabular-nums">
                        {line.qty} × {formatPKR(line.rate)}
                        {line.rate !== line.listPrice ? ` · list price ${formatPKR(line.listPrice)}` : ''}
                      </p>
                    </div>
                    <p className="shrink-0 text-sm font-extrabold text-[var(--gf-ink)] tabular-nums">
                      {formatPKR(line.lineTotal)}
                    </p>
                  </div>
                ))}
              </div>

              <div className="mt-3 flex items-center justify-between border-t border-[var(--gf-border)] pt-3.5">
                <span className="text-sm font-bold text-[var(--gf-ink-muted)]">
                  {order.lines.reduce((sum, line) => sum + line.qty, 0)} units
                </span>
                <span className="type-display text-xl font-extrabold text-[var(--gf-brand-dark)] tabular-nums">
                  {formatPKR(order.grandTotal)}
                </span>
              </div>
            </section>

            {transitions.length > 0 && (
              <section className="card-surface rounded-[24px] p-5">
                <h2 className="type-heading text-sm font-extrabold text-[var(--gf-ink)]">Update Status</h2>
                <label htmlFor="status-note" className="mt-3 block text-xs font-bold text-[var(--gf-ink)]">
                  Note (optional)
                </label>
                <input
                  id="status-note"
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  maxLength={240}
                  placeholder="e.g. Rider assigned, delivery slot confirmed"
                  className="mt-1 min-h-11 w-full rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3 text-sm"
                />
                <div className="mt-3 flex flex-wrap gap-2">
                  {transitions.map((next) => (
                    <button
                      key={next}
                      type="button"
                      disabled={statusMutation.isPending}
                      onClick={() => statusMutation.mutate({ status: next })}
                      className={`tap-press inline-flex min-h-11 items-center gap-1.5 rounded-xl px-4 text-xs font-extrabold disabled:opacity-60 ${
                        next === 'cancelled'
                          ? 'border border-red-200 bg-red-50 text-red-800'
                          : 'bg-[var(--gf-brand)] text-white'
                      }`}
                    >
                      {next === 'cancelled' ? <X className="h-4 w-4" /> : <Check className="h-4 w-4" />}
                      {ACTION_LABEL[next]}
                    </button>
                  ))}
                </div>
              </section>
            )}

            <OrderTimeline events={order.statusEvents ?? []} />
          </>
        )}
      </div>
    </AdminLayout>
  );
}
