import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, Camera, Check, ExternalLink, MapPin, Phone, RefreshCw, X } from 'lucide-react';
import { useState, type ChangeEvent } from 'react';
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
import { db } from '../../lib/db.ts';
import { hapticTap } from '../../lib/haptics.ts';
import { enqueueStatusUpdate } from '../../lib/queue.ts';
import { AppShell } from '../../ui/AppShell.tsx';
import { OrderTimeline } from '../../ui/OrderTimeline.tsx';
import { StatusPill } from '../../ui/StatusPill.tsx';
import { useToastStore } from '../../ui/Toast.tsx';
import { useAuthStore } from '../auth/auth.store.ts';

async function compressPhoto(file: File): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read photo'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Invalid image'));
    image.src = dataUrl;
  });

  const maxSide = 960;
  const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
  const width = Math.max(1, Math.round(img.width * scale));
  const height = Math.max(1, Math.round(img.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return dataUrl;
  ctx.drawImage(img, 0, 0, width, height);
  return canvas.toDataURL('image/jpeg', 0.72);
}

export function DispatchOrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const user = useAuthStore((s) => s.user)!;
  const queryClient = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const [reason, setReason] = useState('');
  const [deliverNote, setDeliverNote] = useState('');
  const [deliverPhoto, setDeliverPhoto] = useState<string | null>(null);
  const [showFail, setShowFail] = useState(false);

  const localOrder = useLiveQuery(() => (id ? db.orders.get(id) : undefined), [id]);

  const { data: remoteData, isLoading, isFetching, refetch } = useQuery<{ order: OrderDTO }>({
    queryKey: ['dispatch-order', id],
    enabled: Boolean(id) && (typeof navigator === 'undefined' || navigator.onLine),
    queryFn: async () => {
      const res = await apiFetch<{ order: OrderDTO }>(`/orders/${id}`);
      await db.orders.put(res.order);
      return res;
    },
  });

  const order = remoteData?.order ?? localOrder;

  const statusMutation = useMutation({
    mutationFn: async ({
      status,
      note,
      deliveryPhoto,
    }: {
      status: ServerOrderStatus;
      note?: string;
      deliveryPhoto?: string | null;
    }) => {
      if (typeof navigator !== 'undefined' && !navigator.onLine && id) {
        await enqueueStatusUpdate({
          orderId: id,
          status,
          note,
          deliveryPhoto,
          expectedVersion: order?.version,
          actor: user,
        });
        return { offlineQueued: true as const };
      }

      const res = await apiFetch<{ order: OrderDTO }>(`/orders/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          status,
          note,
          deliveryPhoto: deliveryPhoto ?? null,
          expectedVersion: order?.version,
        }),
      });
      await db.orders.put(res.order);
      return { offlineQueued: false as const, order: res.order };
    },
    onSuccess: (res) => {
      setReason('');
      setDeliverNote('');
      setDeliverPhoto(null);
      setShowFail(false);
      if (res.offlineQueued) {
        pushToast('Saved offline — will send automatically when internet returns', 'info');
      } else {
        pushToast(`Order marked as ${orderStatusLabel(res.order.status)}`, 'success');
        queryClient.setQueryData(['dispatch-order', id], { order: res.order });
      }
      void queryClient.invalidateQueries({ queryKey: ['dispatch-orders'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-orders'] });
    },
    onError: (err) => {
      pushToast(err instanceof ApiError ? err.message : 'Could not update the order', 'error');
    },
  });

  const handlePhotoChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressPhoto(file);
      if (compressed.length > 580_000) {
        pushToast('Photo is too large even after compression', 'error');
        return;
      }
      setDeliverPhoto(compressed);
    } catch {
      pushToast('Could not read the selected photo', 'error');
    }
  };

  const assigned = order?.dispatcherId === user.id;
  const transitions =
    order && order.status !== 'queued'
      ? (ALLOWED_STATUS_TRANSITIONS[order.status as ServerOrderStatus] ?? []).filter((next) =>
          canChangeOrderStatus(user.role, order.status as ServerOrderStatus, next, assigned),
        )
      : [];

  const canDeliver = transitions.includes('delivered');
  const canFail = transitions.includes('failed_delivery');
  const mapTarget = (order?.deliveryAddress || order?.remarks || '').trim();
  const mapHref = mapTarget
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapTarget)}`
    : null;

  return (
    <AppShell title="Delivery Details" onSynced={() => void refetch()}>
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <Link
            to="/dispatch"
            onClick={hapticTap}
            className="tap-press inline-flex min-h-12 items-center gap-1.5 rounded-full border border-[var(--gf-border)] bg-white px-4 text-xs font-bold text-[var(--gf-ink)]"
          >
            <ArrowLeft className="h-4 w-4" />
            Back
          </Link>
          <button
            type="button"
            onClick={() => void refetch()}
            className="tap-press inline-flex min-h-12 items-center gap-1.5 rounded-full border border-[var(--gf-border)] bg-white px-4 text-xs font-bold"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {isLoading && !order ? (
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
                  {order.customerName && (
                    <p className="mt-0.5 text-sm font-extrabold text-[var(--gf-ink)]">{order.customerName}</p>
                  )}
                  <p className="mt-0.5 text-xs text-[var(--gf-ink-muted)]">
                    {formatLocalDateTime(order.clientCreatedAt)}
                    {order.deliveryDate ? ` · Due ${order.deliveryDate.slice(0, 10)}` : ''}
                  </p>
                </div>
                <StatusPill status={order.status} />
              </div>

              <div className="mt-3 space-y-2 rounded-2xl bg-[var(--gf-canvas)] p-3.5 text-xs">
                <p className="flex items-start gap-2 text-[var(--gf-ink)]">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[var(--gf-brand)]" />
                  <span className="font-semibold">{order.deliveryAddress || order.remarks || 'No address given'}</span>
                </p>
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

              {(mapHref || order.contactPhone) && (
                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {order.contactPhone && (
                    <a
                      href={`tel:${order.contactPhone}`}
                      className="tap-press flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-[var(--gf-brand-soft)] px-4 text-xs font-extrabold text-[var(--gf-brand-dark)]"
                    >
                      <Phone className="h-4 w-4" />
                      Call {order.contactPhone}
                    </a>
                  )}
                  {mapHref && (
                    <a
                      href={mapHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="tap-press flex min-h-12 items-center justify-center gap-2 rounded-2xl border border-[var(--gf-border)] bg-white px-4 text-xs font-extrabold text-[var(--gf-ink)]"
                    >
                      <MapPin className="h-4 w-4 text-[var(--gf-brand)]" />
                      Open in Maps
                      <ExternalLink className="h-3.5 w-3.5 text-[var(--gf-ink-muted)]" />
                    </a>
                  )}
                </div>
              )}

              {order.paymentMethod === 'cash_on_delivery' && order.codAmount != null && order.codAmount > 0 ? (
                <p className="mt-3 rounded-2xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-sm font-extrabold text-amber-950">
                  Collect amount: {formatPKR(order.codAmount)}
                </p>
              ) : (
                <p className="mt-3 rounded-2xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3.5 py-2 text-xs font-bold text-[var(--gf-ink-muted)]">
                  Prepaid — do not collect cash
                </p>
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
                Delivery failed{order.failedReason ? `: ${order.failedReason}` : '.'} The office will reschedule or cancel this delivery.
              </div>
            )}

            {canDeliver && (
              <section className="card-surface space-y-3 rounded-[24px] p-5">
                <h2 className="type-heading text-sm font-extrabold text-[var(--gf-ink)]">Complete Delivery</h2>
                <input
                  value={deliverNote}
                  onChange={(e) => setDeliverNote(e.target.value)}
                  maxLength={240}
                  placeholder="Optional delivery note (e.g. Left with store manager)"
                  className="min-h-12 w-full rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3 text-sm"
                />

                <div className="flex flex-wrap items-center gap-2">
                  <label className="tap-press inline-flex min-h-12 cursor-pointer items-center gap-2 rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-4 text-xs font-bold text-[var(--gf-ink)]">
                    <Camera className="h-4 w-4 text-[var(--gf-brand)]" />
                    {deliverPhoto ? 'Change Photo' : 'Attach Photo (optional)'}
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      onChange={(e) => void handlePhotoChange(e)}
                      className="sr-only"
                    />
                  </label>
                  {deliverPhoto && (
                    <button
                      type="button"
                      onClick={() => setDeliverPhoto(null)}
                      className="min-h-12 rounded-xl px-3 text-xs font-bold text-red-700"
                    >
                      Remove Photo
                    </button>
                  )}
                </div>

                {deliverPhoto && (
                  <img
                    src={deliverPhoto}
                    alt="Delivery proof preview"
                    className="max-h-44 rounded-xl border border-[var(--gf-border)] object-cover"
                  />
                )}

                <button
                  type="button"
                  disabled={statusMutation.isPending}
                  onClick={() =>
                    statusMutation.mutate({
                      status: 'delivered',
                      note: deliverNote.trim() || undefined,
                      deliveryPhoto: deliverPhoto,
                    })
                  }
                  className="tap-press flex min-h-13 w-full items-center justify-center gap-2 rounded-2xl bg-[var(--gf-brand)] px-4 text-sm font-extrabold text-white disabled:opacity-60"
                >
                  <Check className="h-5 w-5" />
                  Mark Delivered
                </button>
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
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={statusMutation.isPending || !reason.trim()}
                        onClick={() => statusMutation.mutate({ status: 'failed_delivery', note: reason.trim() })}
                        className="tap-press inline-flex min-h-12 items-center gap-1.5 rounded-xl bg-red-700 px-5 text-xs font-extrabold text-white disabled:opacity-50"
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
                        className="tap-press inline-flex min-h-12 items-center rounded-xl border border-[var(--gf-border)] px-4 text-xs font-bold"
                      >
                        Back
                      </button>
                    </div>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowFail(true)}
                    className="tap-press inline-flex min-h-12 w-full items-center justify-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-4 text-xs font-extrabold text-red-800"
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
