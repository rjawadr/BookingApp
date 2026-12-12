import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { ArrowLeft, Check, RefreshCw, Save, Truck, X } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import {
  ALLOWED_STATUS_TRANSITIONS,
  formatPKR,
  orderStatusLabel,
  type OrderDTO,
  type ServerOrderStatus,
  type UserDTO,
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
  failed_delivery: 'Failed Delivery',
  cancelled: 'Cancel Order',
};

export function AdminOrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const [note, setNote] = useState('');
  const [dispatcherId, setDispatcherId] = useState('');
  const [details, setDetails] = useState({
    deliveryAddress: '',
    contactPhone: '',
    deliveryNotes: '',
    codAmount: '',
  });

  const { data, isLoading, isFetching, refetch } = useQuery<{ order: OrderDTO }>({
    queryKey: ['admin-order', id],
    enabled: Boolean(id),
    queryFn: () => apiFetch<{ order: OrderDTO }>(`/orders/${id}`),
  });

  const order = data?.order;

  const { data: usersData } = useQuery<{ users: UserDTO[] }>({
    queryKey: ['admin-users'],
    queryFn: () => apiFetch<{ users: UserDTO[] }>('/users'),
  });

  const dispatchers = (usersData?.users ?? []).filter((u) => u.role === 'dispatcher' && u.active);

  useEffect(() => {
    if (!order) return;
    setDispatcherId(order.dispatcherId ?? '');
    setDetails({
      deliveryAddress: order.deliveryAddress ?? '',
      contactPhone: order.contactPhone ?? '',
      deliveryNotes: order.deliveryNotes ?? '',
      codAmount: order.codAmount != null ? String(order.codAmount) : '',
    });
  }, [order]);

  const refreshAll = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin-orders'] });
    void queryClient.invalidateQueries({ queryKey: ['admin-order', id] });
    void queryClient.invalidateQueries({ queryKey: ['admin-reports'] });
    void queryClient.invalidateQueries({ queryKey: ['orders'] });
  };

  const statusMutation = useMutation({
    mutationFn: ({ status }: { status: ServerOrderStatus }) =>
      apiFetch<{ order: OrderDTO }>(`/orders/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status, note: note.trim() || undefined }),
      }),
    onSuccess: (res) => {
      pushToast(`Order marked as ${orderStatusLabel(res.order.status)}`, 'success');
      setNote('');
      queryClient.setQueryData(['admin-order', id], res);
      refreshAll();
    },
    onError: (err) => {
      pushToast(err instanceof ApiError ? err.message : 'Could not update the order status', 'error');
    },
  });

  const assignMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ order: OrderDTO }>(`/orders/${id}/assign`, {
        method: 'PATCH',
        body: JSON.stringify({ dispatcherId: dispatcherId || null }),
      }),
    onSuccess: (res) => {
      pushToast(
        res.order.dispatcherName ? `Assigned to ${res.order.dispatcherName}` : 'Dispatcher removed',
        'success',
      );
      queryClient.setQueryData(['admin-order', id], res);
      refreshAll();
    },
    onError: (err) => pushToast(err instanceof ApiError ? err.message : 'Could not assign the dispatcher', 'error'),
  });

  const detailsMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ order: OrderDTO }>(`/orders/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          deliveryAddress: details.deliveryAddress.trim() || null,
          contactPhone: details.contactPhone.trim() || null,
          deliveryNotes: details.deliveryNotes.trim() || null,
          codAmount: details.codAmount.trim() === '' ? null : Number(details.codAmount),
        }),
      }),
    onSuccess: (res) => {
      pushToast('Delivery details saved', 'success');
      queryClient.setQueryData(['admin-order', id], res);
      refreshAll();
    },
    onError: (err) => pushToast(err instanceof ApiError ? err.message : 'Could not save the delivery details', 'error'),
  });

  const transitions =
    order && order.status !== 'queued'
      ? ALLOWED_STATUS_TRANSITIONS[order.status as ServerOrderStatus] ?? []
      : [];

  const isClosed = order?.status === 'delivered' || order?.status === 'cancelled';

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
                  {order.dispatcherName && (
                    <p className="mt-0.5 inline-flex items-center gap-1 text-xs font-bold text-[var(--gf-brand-dark)]">
                      <Truck className="h-3.5 w-3.5" />
                      Delivery: {order.dispatcherName}
                    </p>
                  )}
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

            {!isClosed && (
              <section className="card-surface rounded-[24px] p-5">
                <h2 className="type-heading text-sm font-extrabold text-[var(--gf-ink)]">Delivery Assignment</h2>
                <p className="mt-0.5 text-xs text-[var(--gf-ink-muted)]">
                  The dispatcher only sees orders assigned to them.
                </p>
                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <select
                    aria-label="Assigned dispatcher"
                    value={dispatcherId}
                    onChange={(e) => setDispatcherId(e.target.value)}
                    className="min-h-11 flex-1 rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3 text-sm font-bold"
                  >
                    <option value="">No dispatcher</option>
                    {dispatchers.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} (@{d.username})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={assignMutation.isPending || dispatcherId === (order.dispatcherId ?? '')}
                    onClick={() => assignMutation.mutate()}
                    className="tap-press inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-[var(--gf-brand)] px-4 text-xs font-extrabold text-white disabled:opacity-50"
                  >
                    <Truck className="h-4 w-4" />
                    Assign
                  </button>
                </div>
              </section>
            )}

            {!isClosed && (
              <section className="card-surface rounded-[24px] p-5">
                <h2 className="type-heading text-sm font-extrabold text-[var(--gf-ink)]">Delivery Details</h2>
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <label htmlFor="delivery-address" className="text-xs font-bold text-[var(--gf-ink)]">
                      Address
                    </label>
                    <textarea
                      id="delivery-address"
                      rows={2}
                      maxLength={300}
                      value={details.deliveryAddress}
                      onChange={(e) => setDetails({ ...details, deliveryAddress: e.target.value })}
                      className="mt-1 w-full rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] p-3 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="contact-phone" className="text-xs font-bold text-[var(--gf-ink)]">
                      Phone
                    </label>
                    <input
                      id="contact-phone"
                      type="tel"
                      maxLength={40}
                      value={details.contactPhone}
                      onChange={(e) => setDetails({ ...details, contactPhone: e.target.value })}
                      className="mt-1 min-h-11 w-full rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="cod-amount" className="text-xs font-bold text-[var(--gf-ink)]">
                      Cash to collect (Rs.)
                    </label>
                    <input
                      id="cod-amount"
                      type="number"
                      min={0}
                      step="0.01"
                      inputMode="decimal"
                      value={details.codAmount}
                      onChange={(e) => setDetails({ ...details, codAmount: e.target.value })}
                      placeholder="Leave empty if no cash"
                      className="mt-1 min-h-11 w-full rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3 text-sm tabular-nums"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="delivery-notes" className="text-xs font-bold text-[var(--gf-ink)]">
                      Delivery notes
                    </label>
                    <textarea
                      id="delivery-notes"
                      rows={2}
                      maxLength={500}
                      value={details.deliveryNotes}
                      onChange={(e) => setDetails({ ...details, deliveryNotes: e.target.value })}
                      className="mt-1 w-full rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] p-3 text-sm"
                    />
                  </div>
                </div>
                <button
                  type="button"
                  disabled={detailsMutation.isPending}
                  onClick={() => detailsMutation.mutate()}
                  className="tap-press mt-3 inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-[var(--gf-brand)] px-4 text-xs font-extrabold text-white disabled:opacity-50"
                >
                  <Save className="h-4 w-4" />
                  Save Details
                </button>
              </section>
            )}

            {transitions.length > 0 && (
              <section className="card-surface rounded-[24px] p-5">
                <h2 className="type-heading text-sm font-extrabold text-[var(--gf-ink)]">Update Status</h2>
                <label htmlFor="status-note" className="mt-3 block text-xs font-bold text-[var(--gf-ink)]">
                  Note (required for a failed delivery)
                </label>
                <input
                  id="status-note"
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  maxLength={240}
                  placeholder="e.g. Rider assigned, customer not home"
                  className="mt-1 min-h-11 w-full rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3 text-sm"
                />
                <div className="mt-3 flex flex-wrap gap-2">
                  {transitions.map((next) => (
                    <button
                      key={next}
                      type="button"
                      disabled={statusMutation.isPending || (next === 'failed_delivery' && !note.trim())}
                      onClick={() => statusMutation.mutate({ status: next })}
                      className={`tap-press inline-flex min-h-11 items-center gap-1.5 rounded-xl px-4 text-xs font-extrabold disabled:opacity-60 ${
                        next === 'cancelled' || next === 'failed_delivery'
                          ? 'border border-red-200 bg-red-50 text-red-800'
                          : 'bg-[var(--gf-brand)] text-white'
                      }`}
                    >
                      {next === 'cancelled' || next === 'failed_delivery' ? (
                        <X className="h-4 w-4" />
                      ) : (
                        <Check className="h-4 w-4" />
                      )}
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
