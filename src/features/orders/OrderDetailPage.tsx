import { useQuery } from '@tanstack/react-query';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, Pencil, RotateCcw } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { formatPKR, type OrderDTO } from '../../../shared/contracts.ts';
import { apiFetch } from '../../lib/api.ts';
import { db } from '../../lib/db.ts';
import { hapticSuccess, hapticTap } from '../../lib/haptics.ts';
import { AppShell } from '../../ui/AppShell.tsx';
import { OrderTimeline } from '../../ui/OrderTimeline.tsx';
import { StatusPill } from '../../ui/StatusPill.tsx';
import { useToastStore } from '../../ui/Toast.tsx';
import { useAuthStore } from '../auth/auth.store.ts';
import { useCartStore } from '../booking/cart.store.ts';
import { repeatOrderToCart } from './useOrders.ts';

export function OrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const pushToast = useToastStore((s) => s.push);
  const user = useAuthStore((s) => s.user)!;
  const startEdit = useCartStore((s) => s.startEdit);

  const local = useLiveQuery(async () => {
    if (!id) return null;
    const [order, outbox] = await Promise.all([db.orders.get(id), db.outbox.get(id)]);
    return { order, outbox };
  }, [id]);

  const { data: remoteOrder } = useQuery({
    queryKey: ['order', id],
    enabled: Boolean(id) && local?.order?.status !== 'queued' && navigator.onLine,
    queryFn: async () => {
      const res = await apiFetch<{ order: OrderDTO }>(`/orders/${id}`);
      await db.orders.put(res.order);
      return res.order;
    },
  });

  const order = remoteOrder ?? local?.order;
  const isFailed = local?.outbox?.status === 'failed';
  const online = typeof navigator !== 'undefined' ? navigator.onLine : true;
  const canEdit =
    Boolean(order) &&
    user.role === 'booker' &&
    order!.bookerId === user.id &&
    order!.status === 'submitted' &&
    !isFailed;

  const handleRepeat = async () => {
    if (!order) return;
    hapticTap();
    const res = await repeatOrderToCart(order);
    if (res.added === 0) {
      pushToast('None of those items are available right now', 'error');
      return;
    }
    hapticSuccess();
    pushToast(`${res.added} items added to the cart`, 'success');
    navigate('/book/cart');
  };

  return (
    <AppShell title="Order Detail">
      <div className="space-y-4">
        <Link
          to="/orders"
          onClick={hapticTap}
          className="tap-press inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[var(--gf-border)] bg-white px-4 text-xs font-bold text-[var(--gf-ink)]"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Orders
        </Link>

        {!order ? (
          <div className="card-surface rounded-2xl p-6 text-center text-sm text-[var(--gf-ink-muted)]">
            Order not found.
          </div>
        ) : (
          <>
            <section className="card-surface animate-spring-in rounded-[24px] p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-mono-code text-base font-extrabold text-[var(--gf-ink)]">
                    {order.orderNo ?? `LOCAL-${order.id.slice(0, 8).toUpperCase()}`}
                  </p>
                  <p className="text-xs text-[var(--gf-ink-muted)]">
                    Booked {new Date(order.clientCreatedAt).toLocaleString()}
                  </p>
                </div>
                <StatusPill status={order.status} failed={isFailed} />
              </div>

              {order.remarks && (
                <p className="mt-3 rounded-2xl bg-[var(--gf-canvas)] p-3 text-xs text-[var(--gf-ink)]">
                  <span className="font-bold">Remarks: </span>
                  {order.remarks}
                </p>
              )}

              {(order.deliveryAddress || order.contactPhone || order.deliveryNotes) && (
                <div className="mt-3 space-y-1 rounded-2xl bg-[var(--gf-canvas)] p-3 text-xs">
                  <p className="font-bold text-[var(--gf-ink)]">Delivery details</p>
                  {order.deliveryAddress && (
                    <p className="text-[var(--gf-ink-muted)]">Address: {order.deliveryAddress}</p>
                  )}
                  {order.contactPhone && (
                    <p className="text-[var(--gf-ink-muted)]">Phone: {order.contactPhone}</p>
                  )}
                  {order.deliveryNotes && (
                    <p className="text-[var(--gf-ink-muted)]">Notes: {order.deliveryNotes}</p>
                  )}
                </div>
              )}

              <div className="mt-4 divide-y divide-[var(--gf-surface-muted)]">
                {order.lines.map((l, idx) => (
                  <div key={l.id ?? `${l.itemId}-${idx}`} className="flex items-center justify-between py-2.5">
                    <div>
                      <p className="text-sm font-bold text-[var(--gf-ink)]">{l.itemName}</p>
                      <p className="text-xs text-[var(--gf-ink-muted)] tabular-nums">
                        {l.qty} × {formatPKR(l.rate)}
                        {l.rate !== l.listPrice ? ` (list price ${formatPKR(l.listPrice)})` : ''}
                      </p>
                    </div>
                    <p className="text-sm font-extrabold text-[var(--gf-ink)] tabular-nums">
                      {formatPKR(l.lineTotal)}
                    </p>
                  </div>
                ))}
              </div>

              <div className="mt-3 flex items-center justify-between border-t border-[var(--gf-border)] pt-3.5">
                <span className="text-sm font-bold text-[var(--gf-ink-muted)]">Grand Total</span>
                <span className="type-display text-xl font-extrabold text-[var(--gf-brand-dark)] tabular-nums">
                  {formatPKR(order.grandTotal)}
                </span>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => void handleRepeat()}
                  className="tap-press flex min-h-11 items-center justify-center gap-2 rounded-2xl border border-[var(--gf-brand-border)] bg-[var(--gf-brand-soft)] text-xs font-extrabold text-[var(--gf-brand-dark)]"
                >
                  <RotateCcw className="h-4 w-4" />
                  Repeat This Order
                </button>
                {canEdit && (
                  <button
                    type="button"
                    disabled={!online}
                    onClick={() => {
                      hapticTap();
                      startEdit(order);
                      navigate('/book/cart');
                    }}
                    className="tap-press flex min-h-11 items-center justify-center gap-2 rounded-2xl border border-[var(--gf-border)] bg-white text-xs font-extrabold text-[var(--gf-ink)] disabled:opacity-50"
                  >
                    <Pencil className="h-4 w-4" />
                    {online ? 'Edit Order' : 'Connect to Edit'}
                  </button>
                )}
              </div>
            </section>

            {order.statusEvents && <OrderTimeline events={order.statusEvents} />}
          </>
        )}
      </div>
    </AppShell>
  );
}
