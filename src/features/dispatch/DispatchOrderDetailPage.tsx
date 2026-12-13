import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ArrowLeft, Check, MapPin, Phone, RefreshCw, X } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import {
  ALLOWED_STATUS_TRANSITIONS,
  canChangeOrderStatus,
  formatPKR,
  orderStatusLabel,
  type OrderDTO,
  type ServerOrderStatus,
} from '../../../shared/contracts.ts';
import { apiFetch, ApiError } from '../../lib/api.ts';
import { formatLocalDateTime } from '../../lib/dates.ts';
import { hapticTap } from '../../lib/haptics.ts';
import { AppShell } from '../../ui/AppShell.tsx';
import { OrderTimeline } from '../../ui/OrderTimeline.tsx';
import { StatusPill } from '../../ui/StatusPill.tsx';
import { useToastStore } from '../../ui/Toast.tsx';
import { useAuthStore } from '../auth/auth.store.ts';

const ACTION_LABEL: Partial<Record<ServerOrderStatus, string>> = {
  dispatched: 'Mark Dispatched',
  delivered: 'Mark Delivered',
  failed_delivery: 'Failed Delivery',
};

export function DispatchOrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const user = useAuthStore((s) => s.user)!;
  const queryClient = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const [reason, setReason] = useState('');
  const [showFail, setShowFail] = useState(false);

  const { data, isLoading, isFetching, refetch } = useQuery<{ order: OrderDTO }>({
    queryKey: ['dispatch-order', id],
    enabled: Boolean(id),
    queryFn: () => apiFetch<{ order: OrderDTO }>(`/orders/${id}`),
  });

  const statusMutation = useMutation({
    mutationFn: ({ status, note }: { status: ServerOrderStatus; note?: string }) =>
      apiFetch<{ order: OrderDTO }>(`/orders/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status, note }),
      }),
    onSuccess: (res) => {
      pushToast(`Order marked as ${orderStatusLabel(res.order.status)}`, 'success');
      setReason('');
      setShowFail(false);
      queryClient.setQueryData(['dispatch-order', id], res);
      void queryClient.invalidateQueries({ queryKey: ['dispatch-orders'] });
      void queryClient.invalidateQueries({ queryKey: ['dispatcher-collections'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-orders'] });
    },
    onError: (err) => {
      pushToast(err instanceof ApiError ? err.message : 'Could not update the order', 'error');
    },
  });

  const order = data?.order;
  const assigned = order?.dispatcherId === user.id;
  const transitions =
    order && order.status !== 'queued'
      ? (ALLOWED_STATUS_TRANSITIONS[order.status as ServerOrderStatus] ?? []).filter((next) =>
          canChangeOrderStatus(user.role, order.status as ServerOrderStatus, next, assigned),
        )
      : [];

  const normalTransitions = transitions.filter((next) => next !== 'failed_delivery');
  const canFail = transitions.includes('failed_delivery');

  // Dispatchers never see per-item prices, but they must know the delivery amount:
  // cash to collect when set, otherwise the order total.
  const cashToCollect = order?.codAmount != null && order.codAmount > 0 ? order.codAmount : null;
  const orderTotal = order?.grandTotal ?? 0;
  const deliveryAmount = cashToCollect ?? orderTotal;

  return (
    <AppShell title="Delivery Details" onSynced={() => void refetch()}>
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <Link
            to="/dispatch"
            onClick={hapticTap}
            className="tap-press inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[var(--gf-border)] bg-white px-4 text-xs font-bold text-[var(--gf-ink)]"
          >
            <ArrowLeft className="h-4 w-4" />
            Back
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
            Loading delivery…
          </div>
        ) : !order ? (
          <div className="card-surface rounded-2xl p-8 text-center text-sm text-[var(--gf-ink-muted)]">
            This delivery is not assigned to you, or it no longer exists.
          </div>
        ) : (
          <>
            <section className="card-surface animate-spring-in rounded-[24px] p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-mono-code text-base font-extrabold text-[var(--gf-ink)]">
                    {order.orderNo ?? order.id.slice(0, 8).toUpperCase()}
                  </p>
                  <p className="mt-0.5 text-xs text-[var(--gf-ink-muted)]">
                    {formatLocalDateTime(order.clientCreatedAt)}
                  </p>
                </div>
                <StatusPill status={order.status} />
              </div>

              <div className="mt-3 space-y-2 rounded-2xl bg-[var(--gf-canvas)] p-3 text-xs">
                <p className="flex items-start gap-2 text-[var(--gf-ink)]">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[var(--gf-brand)]" />
                  <span className="font-semibold">{order.deliveryAddress || order.remarks || 'No address given'}</span>
                </p>
                {order.contactPhone && (
                  <a
                    href={`tel:${order.contactPhone}`}
                    className="flex items-center gap-2 font-bold text-[var(--gf-brand-dark)]"
                  >
                    <Phone className="h-4 w-4 shrink-0" />
                    {order.contactPhone}
                  </a>
                )}
                {order.deliveryNotes && (
                  <p className="text-[var(--gf-ink-muted)]">
                    <span className="font-bold text-[var(--gf-ink)]">Notes: </span>
                    {order.deliveryNotes}
                  </p>
                )}
                {order.remarks && order.deliveryAddress && (
                  <p className="text-[var(--gf-ink-muted)]">
                    <span className="font-bold text-[var(--gf-ink)]">Remarks: </span>
                    {order.remarks}
                  </p>
                )}
              </div>

              {deliveryAmount > 0 && (
                <div className="mt-3 rounded-2xl border border-amber-300 bg-amber-50 px-3.5 py-2.5">
                  <p className="text-[11px] font-extrabold uppercase tracking-wide text-amber-800">
                    {cashToCollect != null ? 'Cash to collect' : 'Delivery amount'}
                  </p>
                  <p className="text-base font-extrabold text-amber-950 tabular-nums">
                    {formatPKR(deliveryAmount)}
                  </p>
                  {cashToCollect != null && orderTotal > cashToCollect && (
                    <p className="mt-0.5 text-[11px] font-semibold text-amber-800">
                      Order total {formatPKR(orderTotal)}
                    </p>
                  )}
                </div>
              )}

              <div className="mt-4 divide-y divide-[var(--gf-surface-muted)]">
                {order.lines.map((line, index) => (
                  <div
                    key={line.id ?? `${line.itemId}-${index}`}
                    className="flex items-center justify-between gap-3 py-2.5"
                  >
                    <div>
                      <p className="text-sm font-bold text-[var(--gf-ink)]">{line.itemName}</p>
                      <p className="text-xs text-[var(--gf-ink-muted)]">{line.packLabel}</p>
                    </div>
                    <p className="text-sm font-extrabold text-[var(--gf-ink)] tabular-nums">{line.qty}</p>
                  </div>
                ))}
              </div>

              <div className="mt-3 flex items-center justify-between border-t border-[var(--gf-border)] pt-3.5 text-xs">
                <span className="font-bold text-[var(--gf-ink-muted)]">Total items</span>
                <span className="font-extrabold text-[var(--gf-ink)] tabular-nums">
                  {order.lines.reduce((sum, line) => sum + line.qty, 0)} units
                </span>
              </div>
            </section>

            {order.status === 'failed_delivery' && (
              <div className="rounded-2xl border border-red-300 bg-red-50 p-4 text-xs font-semibold text-red-900">
                The office will reschedule or cancel this delivery.
              </div>
            )}

            {normalTransitions.length > 0 && (
              <section className="card-surface rounded-[24px] p-5">
                <h2 className="type-heading text-sm font-extrabold text-[var(--gf-ink)]">What happened?</h2>
                <div className="mt-3 flex flex-wrap gap-2">
                  {normalTransitions.map((next) => (
                    <button
                      key={next}
                      type="button"
                      disabled={statusMutation.isPending}
                      onClick={() => statusMutation.mutate({ status: next })}
                      className="tap-press inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-[var(--gf-brand)] px-4 text-xs font-extrabold text-white disabled:opacity-60"
                    >
                      <Check className="h-4 w-4" />
                      {ACTION_LABEL[next] ?? orderStatusLabel(next)}
                    </button>
                  ))}
                </div>
              </section>
            )}

            {canFail && (
              <section className="card-surface rounded-[24px] p-5">
                {showFail ? (
                  <>
                    <h2 className="type-heading text-sm font-extrabold text-[var(--gf-ink)]">
                      Why did the delivery fail?
                    </h2>
                    <textarea
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      rows={3}
                      maxLength={240}
                      placeholder="e.g. Customer not home, shop closed, address not found"
                      className="mt-2 w-full rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-[var(--gf-ink)]"
                    />
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={statusMutation.isPending || !reason.trim()}
                        onClick={() => statusMutation.mutate({ status: 'failed_delivery', note: reason.trim() })}
                        className="tap-press inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-red-700 px-4 text-xs font-extrabold text-white disabled:opacity-50"
                      >
                        <X className="h-4 w-4" />
                        Confirm Failed Delivery
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShowFail(false);
                          setReason('');
                        }}
                        className="tap-press inline-flex min-h-11 items-center rounded-xl border border-[var(--gf-border)] px-4 text-xs font-bold"
                      >
                        Back
                      </button>
                    </div>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowFail(true)}
                    className="tap-press inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-4 text-xs font-extrabold text-red-800"
                  >
                    <X className="h-4 w-4" />
                    Failed Delivery
                  </button>
                )}
              </section>
            )}

            <OrderTimeline events={order.statusEvents ?? []} />
          </>
        )}
      </div>
    </AppShell>
  );
}
