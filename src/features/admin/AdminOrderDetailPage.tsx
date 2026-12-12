import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  History,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { humanizeAuditAction, type AuditChange } from '../../../shared/audit.ts';
import {
  ALLOWED_STATUS_TRANSITIONS,
  formatPKR,
  orderStatusLabel,
  roundMoney,
  type ItemDTO,
  type OrderDTO,
  type PaymentMethod,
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

interface OrderAuditRow {
  id: string;
  actorName: string;
  actorUsername: string;
  action: string;
  summary: string;
  changes: AuditChange[];
  at: string;
}

interface EditableLine {
  itemId: string;
  itemName: string;
  packLabel: string;
  listPrice: number;
  qty: number;
  rate: number;
}

export function AdminOrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const [note, setNote] = useState('');
  const [dispatcherId, setDispatcherId] = useState('');
  const [conflictMsg, setConflictMsg] = useState<string | null>(null);
  const [addItemId, setAddItemId] = useState('');
  const [lines, setLines] = useState<EditableLine[]>([]);
  const [details, setDetails] = useState({
    customerName: '',
    deliveryDate: '',
    paymentMethod: 'cash_on_delivery' as PaymentMethod,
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

  const { data: catalogData } = useQuery<{ items: ItemDTO[] }>({
    queryKey: ['admin-items'],
    queryFn: () => apiFetch<{ items: ItemDTO[] }>('/items'),
  });

  const { data: auditData, refetch: refetchAudit } = useQuery<{ logs: OrderAuditRow[] }>({
    queryKey: ['admin-order-audit', id],
    enabled: Boolean(id),
    queryFn: () => apiFetch<{ logs: OrderAuditRow[] }>(`/orders/${id}/audit`),
  });

  const dispatchers = (usersData?.users ?? []).filter((u) => u.role === 'dispatcher' && u.active);
  const catalogItems = useMemo(() => (catalogData?.items ?? []).filter((i) => i.active), [catalogData]);

  useEffect(() => {
    if (!order) return;
    setDispatcherId(order.dispatcherId ?? '');
    setDetails({
      customerName: order.customerName ?? '',
      deliveryDate: order.deliveryDate ? order.deliveryDate.slice(0, 10) : '',
      paymentMethod: (order.paymentMethod ?? 'cash_on_delivery') as PaymentMethod,
      deliveryAddress: order.deliveryAddress ?? '',
      contactPhone: order.contactPhone ?? '',
      deliveryNotes: order.deliveryNotes ?? '',
      codAmount: order.codAmount != null ? String(order.codAmount) : '',
    });
    setLines(
      order.lines.map((l) => ({
        itemId: l.itemId,
        itemName: l.itemName,
        packLabel: l.packLabel,
        listPrice: l.listPrice ?? l.rate ?? 0,
        qty: l.qty,
        rate: l.rate ?? l.listPrice ?? 0,
      })),
    );
  }, [order]);

  const refreshAll = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin-orders'] });
    void queryClient.invalidateQueries({ queryKey: ['admin-order', id] });
    void queryClient.invalidateQueries({ queryKey: ['admin-order-audit', id] });
    void queryClient.invalidateQueries({ queryKey: ['admin-reports'] });
    void queryClient.invalidateQueries({ queryKey: ['orders'] });
  };

  const handleApiError = (err: unknown, fallback: string) => {
    if (err instanceof ApiError) {
      if (err.status === 409) {
        setConflictMsg(err.message);
      }
      pushToast(err.message, 'error');
      return;
    }
    pushToast(fallback, 'error');
  };

  const statusMutation = useMutation({
    mutationFn: ({ status }: { status: ServerOrderStatus }) =>
      apiFetch<{ order: OrderDTO }>(`/orders/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          status,
          note: note.trim() || undefined,
          expectedVersion: order?.version,
        }),
      }),
    onSuccess: (res) => {
      setConflictMsg(null);
      pushToast(`Order marked as ${orderStatusLabel(res.order.status)}`, 'success');
      setNote('');
      queryClient.setQueryData(['admin-order', id], res);
      refreshAll();
    },
    onError: (err) => handleApiError(err, 'Could not update the order status'),
  });

  const assignMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ order: OrderDTO }>(`/orders/${id}/assign`, {
        method: 'PATCH',
        body: JSON.stringify({
          dispatcherId: dispatcherId || null,
          expectedVersion: order?.version,
        }),
      }),
    onSuccess: (res) => {
      setConflictMsg(null);
      pushToast(
        res.order.dispatcherName ? `Assigned to ${res.order.dispatcherName}` : 'Dispatcher removed',
        'success',
      );
      queryClient.setQueryData(['admin-order', id], res);
      refreshAll();
    },
    onError: (err) => handleApiError(err, 'Could not assign the dispatcher'),
  });

  const canEditLines = order?.status === 'submitted' || order?.status === 'confirmed';

  const detailsMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ order: OrderDTO }>(`/orders/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          customerName: details.customerName.trim() || null,
          deliveryDate: details.deliveryDate.trim()
            ? new Date(`${details.deliveryDate.trim()}T12:00:00.000Z`).toISOString()
            : null,
          paymentMethod: details.paymentMethod,
          deliveryAddress: details.deliveryAddress.trim() || null,
          contactPhone: details.contactPhone.trim() || null,
          deliveryNotes: details.deliveryNotes.trim() || null,
          codAmount: details.codAmount.trim() === '' ? null : Number(details.codAmount),
          ...(canEditLines && lines.length > 0
            ? { lines: lines.map((l) => ({ itemId: l.itemId, qty: l.qty, rate: l.rate })) }
            : {}),
          expectedVersion: order?.version,
        }),
      }),
    onSuccess: (res) => {
      setConflictMsg(null);
      pushToast('Order changes saved', 'success');
      queryClient.setQueryData(['admin-order', id], res);
      refreshAll();
    },
    onError: (err) => handleApiError(err, 'Could not save the order changes'),
  });

  const transitions =
    order && order.status !== 'queued'
      ? (ALLOWED_STATUS_TRANSITIONS[order.status as ServerOrderStatus] ?? []).filter(
          (next) => next !== 'dispatched' || Boolean(order.dispatcherId),
        )
      : [];

  const isClosed = order?.status === 'delivered' || order?.status === 'cancelled';
  const lineTotalPreview = roundMoney(lines.reduce((sum, l) => sum + l.qty * l.rate, 0));

  const handleAddLine = () => {
    if (!addItemId) return;
    const item = catalogItems.find((i) => i.id === addItemId);
    if (!item) return;
    const existing = lines.find((l) => l.itemId === item.id);
    if (existing) {
      setLines(lines.map((l) => (l.itemId === item.id ? { ...l, qty: l.qty + 1 } : l)));
    } else {
      setLines([
        ...lines,
        {
          itemId: item.id,
          itemName: item.name,
          packLabel: item.packLabel,
          listPrice: item.listPrice,
          qty: 1,
          rate: item.listPrice,
        },
      ]);
    }
    setAddItemId('');
  };

  return (
    <AdminLayout
      onSynced={() => {
        void refetch();
        void refetchAudit();
      }}
    >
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
            onClick={() => {
              setConflictMsg(null);
              void refetch();
              void refetchAudit();
            }}
            className="tap-press inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[var(--gf-border)] bg-white px-3.5 text-xs font-bold"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {conflictMsg && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-400 bg-amber-50 p-4 text-xs font-bold text-amber-950"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <span>{conflictMsg}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setConflictMsg(null);
                void refetch();
              }}
              className="tap-press min-h-9 rounded-full bg-amber-900 px-3.5 text-xs font-extrabold text-white"
            >
              Reload Latest
            </button>
          </div>
        )}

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
                    {order.customerName ? `${order.customerName} · ` : ''}
                    {order.bookerName ?? 'Unknown booker'} · {formatLocalDateTime(order.clientCreatedAt)}
                  </p>
                  {order.deliveryDate && (
                    <p className="mt-0.5 text-xs font-semibold text-[var(--gf-ink)]">
                      Requested delivery: {order.deliveryDate.slice(0, 10)} ·{' '}
                      {order.paymentMethod === 'prepaid' ? 'Prepaid' : 'Cash on Delivery'}
                    </p>
                  )}
                  {order.dispatcherName && (
                    <p className="mt-0.5 inline-flex items-center gap-1 text-xs font-bold text-[var(--gf-brand-dark)]">
                      <Truck className="h-3.5 w-3.5" />
                      Delivery: {order.dispatcherName}
                    </p>
                  )}
                </div>
                <StatusPill status={order.status} />
              </div>

              {(order.cancelReason || order.failedReason) && (
                <div className="mt-3 rounded-2xl border border-red-200 bg-red-50 p-3 text-xs font-semibold text-red-900">
                  {order.cancelReason ? `Cancel reason: ${order.cancelReason}` : `Failed reason: ${order.failedReason}`}
                </div>
              )}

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
                        {line.qty} × {formatPKR(line.rate ?? 0)}
                        {line.rate !== undefined && line.listPrice !== undefined && line.rate !== line.listPrice
                          ? ` · list price ${formatPKR(line.listPrice)}`
                          : ''}
                      </p>
                    </div>
                    <p className="shrink-0 text-sm font-extrabold text-[var(--gf-ink)] tabular-nums">
                      {formatPKR(line.lineTotal ?? 0)}
                    </p>
                  </div>
                ))}
              </div>

              <div className="mt-3 flex items-center justify-between border-t border-[var(--gf-border)] pt-3.5">
                <span className="text-sm font-bold text-[var(--gf-ink-muted)]">
                  {order.lines.reduce((sum, line) => sum + line.qty, 0)} units
                </span>
                <span className="type-display text-xl font-extrabold text-[var(--gf-brand-dark)] tabular-nums">
                  {formatPKR(order.grandTotal ?? 0)}
                </span>
              </div>
            </section>

            {!isClosed && order.status !== 'submitted' && (
              <section className="card-surface rounded-[24px] p-5">
                <h2 className="type-heading text-sm font-extrabold text-[var(--gf-ink)]">
                  {order.status === 'confirmed'
                    ? 'Assign & Dispatch'
                    : order.status === 'failed_delivery'
                      ? 'Reschedule & Reassign Dispatcher'
                      : 'Reassign Dispatcher'}
                </h2>
                <p className="mt-0.5 text-xs text-[var(--gf-ink-muted)]">
                  Assigning a dispatcher moves a confirmed or failed order to Dispatched and notifies the rider.
                </p>
                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <select
                    aria-label="Assigned dispatcher"
                    value={dispatcherId}
                    onChange={(e) => setDispatcherId(e.target.value)}
                    className="min-h-11 flex-1 rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3 text-sm font-bold"
                  >
                    <option value="">Select dispatcher…</option>
                    {dispatchers.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} (@{d.username})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={
                      assignMutation.isPending ||
                      !dispatcherId ||
                      (dispatcherId === (order.dispatcherId ?? '') && order.status === 'dispatched')
                    }
                    onClick={() => assignMutation.mutate()}
                    className="tap-press inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-[var(--gf-brand)] px-4 text-xs font-extrabold text-white disabled:opacity-50"
                  >
                    <Truck className="h-4 w-4" />
                    {order.status === 'confirmed' || order.status === 'failed_delivery' ? 'Assign & Dispatch' : 'Reassign'}
                  </button>
                </div>
              </section>
            )}

            {!isClosed && (
              <section className="card-surface rounded-[24px] p-5">
                <h2 className="type-heading text-sm font-extrabold text-[var(--gf-ink)]">
                  Edit Order Details{canEditLines ? ' & Items' : ''}
                </h2>
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="customer-name" className="text-xs font-bold text-[var(--gf-ink)]">
                      Customer / Shop Name
                    </label>
                    <input
                      id="customer-name"
                      maxLength={120}
                      value={details.customerName}
                      onChange={(e) => setDetails({ ...details, customerName: e.target.value })}
                      className="mt-1 min-h-11 w-full rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="delivery-date" className="text-xs font-bold text-[var(--gf-ink)]">
                      Delivery Date
                    </label>
                    <input
                      id="delivery-date"
                      type="date"
                      value={details.deliveryDate}
                      onChange={(e) => setDetails({ ...details, deliveryDate: e.target.value })}
                      className="mt-1 min-h-11 w-full rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="payment-method" className="text-xs font-bold text-[var(--gf-ink)]">
                      Payment Method
                    </label>
                    <select
                      id="payment-method"
                      value={details.paymentMethod}
                      onChange={(e) =>
                        setDetails({ ...details, paymentMethod: e.target.value as PaymentMethod })
                      }
                      className="mt-1 min-h-11 w-full rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3 text-sm font-bold"
                    >
                      <option value="cash_on_delivery">Cash on Delivery</option>
                      <option value="prepaid">Prepaid</option>
                    </select>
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
                      placeholder="Leave empty if prepaid"
                      className="mt-1 min-h-11 w-full rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3 text-sm tabular-nums"
                    />
                  </div>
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
                    <label htmlFor="delivery-notes" className="text-xs font-bold text-[var(--gf-ink)]">
                      Delivery notes
                    </label>
                    <input
                      id="delivery-notes"
                      maxLength={500}
                      value={details.deliveryNotes}
                      onChange={(e) => setDetails({ ...details, deliveryNotes: e.target.value })}
                      className="mt-1 min-h-11 w-full rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3 text-sm"
                    />
                  </div>
                </div>

                {canEditLines && (
                  <div className="mt-4 space-y-2 border-t border-[var(--gf-surface-muted)] pt-4">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-extrabold text-[var(--gf-ink)]">Items &amp; Rates (before dispatch)</p>
                      <p className="text-xs font-extrabold text-[var(--gf-brand-dark)] tabular-nums">
                        New Total: {formatPKR(lineTotalPreview)}
                      </p>
                    </div>
                    <div className="space-y-2">
                      {lines.map((l, idx) => (
                        <div
                          key={l.itemId}
                          className="grid grid-cols-12 items-center gap-2 rounded-xl bg-[var(--gf-canvas)] p-2.5"
                        >
                          <div className="col-span-12 sm:col-span-5">
                            <p className="text-xs font-bold text-[var(--gf-ink)]">{l.itemName}</p>
                            <p className="text-[11px] text-[var(--gf-ink-muted)]">
                              {l.packLabel} · List {formatPKR(l.listPrice)}
                            </p>
                          </div>
                          <div className="col-span-5 sm:col-span-3">
                            <label className="block text-[10px] font-bold text-[var(--gf-ink-muted)]">Qty</label>
                            <input
                              type="number"
                              min={1}
                              max={10000}
                              value={l.qty}
                              onChange={(e) => {
                                const qty = Math.max(1, Math.floor(Number(e.target.value) || 1));
                                setLines(lines.map((row, i) => (i === idx ? { ...row, qty } : row)));
                              }}
                              className="min-h-9 w-full rounded-lg border border-[var(--gf-border)] bg-white px-2 text-xs font-bold tabular-nums"
                            />
                          </div>
                          <div className="col-span-5 sm:col-span-3">
                            <label className="block text-[10px] font-bold text-[var(--gf-ink-muted)]">Rate (Rs.)</label>
                            <input
                              type="number"
                              min={1}
                              step="0.01"
                              value={l.rate}
                              onChange={(e) => {
                                const rate = Math.max(1, Number(e.target.value) || 1);
                                setLines(lines.map((row, i) => (i === idx ? { ...row, rate } : row)));
                              }}
                              className="min-h-9 w-full rounded-lg border border-[var(--gf-border)] bg-white px-2 text-xs font-bold tabular-nums"
                            />
                          </div>
                          <div className="col-span-2 flex justify-end sm:col-span-1">
                            <button
                              type="button"
                              disabled={lines.length <= 1}
                              aria-label={`Remove ${l.itemName}`}
                              onClick={() => setLines(lines.filter((_, i) => i !== idx))}
                              className="flex h-9 w-9 items-center justify-center rounded-lg text-red-700 hover:bg-red-50 disabled:opacity-30"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>

                    {catalogItems.length > 0 && (
                      <div className="flex gap-2 pt-1">
                        <select
                          aria-label="Add item to order"
                          value={addItemId}
                          onChange={(e) => setAddItemId(e.target.value)}
                          className="min-h-10 flex-1 rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3 text-xs font-bold"
                        >
                          <option value="">Add catalog item…</option>
                          {catalogItems.map((i) => (
                            <option key={i.id} value={i.id}>
                              {i.name} ({i.packLabel}) — {formatPKR(i.listPrice)}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={!addItemId}
                          onClick={handleAddLine}
                          className="tap-press inline-flex min-h-10 items-center gap-1 rounded-xl border border-[var(--gf-border)] bg-white px-3 text-xs font-bold disabled:opacity-40"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Add
                        </button>
                      </div>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  disabled={detailsMutation.isPending || (canEditLines && lines.length === 0)}
                  onClick={() => detailsMutation.mutate()}
                  className="tap-press mt-4 inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-[var(--gf-brand)] px-4 text-xs font-extrabold text-white disabled:opacity-50"
                >
                  <Save className="h-4 w-4" />
                  Save Changes
                </button>
              </section>
            )}

            {transitions.length > 0 && (
              <section className="card-surface rounded-[24px] p-5">
                <h2 className="type-heading text-sm font-extrabold text-[var(--gf-ink)]">Update Status</h2>
                <label htmlFor="status-note" className="mt-3 block text-xs font-bold text-[var(--gf-ink)]">
                  Note / Reason (required for Failed Delivery or Cancel)
                </label>
                <input
                  id="status-note"
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  maxLength={240}
                  placeholder="e.g. Stock verified, customer requested reschedule, out of stock"
                  className="mt-1 min-h-11 w-full rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3 text-sm"
                />
                <div className="mt-3 flex flex-wrap gap-2">
                  {transitions.map((next) => {
                    const needsReason = next === 'failed_delivery' || next === 'cancelled';
                    const isDanger = needsReason;
                    return (
                      <button
                        key={next}
                        type="button"
                        disabled={statusMutation.isPending || (needsReason && !note.trim())}
                        onClick={() => statusMutation.mutate({ status: next })}
                        className={`tap-press inline-flex min-h-11 items-center gap-1.5 rounded-xl px-4 text-xs font-extrabold disabled:opacity-50 ${
                          isDanger
                            ? 'border border-red-200 bg-red-50 text-red-800'
                            : 'bg-[var(--gf-brand)] text-white'
                        }`}
                      >
                        {isDanger ? <X className="h-4 w-4" /> : <Check className="h-4 w-4" />}
                        {order.status === 'failed_delivery' && next === 'dispatched'
                          ? 'Reschedule Delivery'
                          : ACTION_LABEL[next]}
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            <OrderTimeline events={order.statusEvents ?? []} />

            <section className="card-surface rounded-[24px] p-5">
              <div className="flex items-center gap-2">
                <History className="h-4 w-4 text-[var(--gf-brand)]" />
                <h2 className="type-heading text-sm font-extrabold text-[var(--gf-ink)]">Order Audit Trail</h2>
              </div>
              {!auditData || auditData.logs.length === 0 ? (
                <p className="mt-2 text-xs text-[var(--gf-ink-muted)]">No audit records yet.</p>
              ) : (
                <div className="mt-3 divide-y divide-[var(--gf-surface-muted)]">
                  {auditData.logs.map((entry) => (
                    <div key={entry.id} className="py-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-extrabold text-[var(--gf-ink)]">
                          {humanizeAuditAction(entry.action)}
                        </p>
                        <p className="text-[11px] text-[var(--gf-ink-muted)]">
                          {new Date(entry.at).toLocaleString()} · {entry.actorName}
                        </p>
                      </div>
                      {entry.summary && <p className="mt-0.5 text-[var(--gf-ink-muted)]">{entry.summary}</p>}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </AdminLayout>
  );
}
