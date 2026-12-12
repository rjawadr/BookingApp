import { useMemo, useState } from 'react';
import { ArrowLeft, CheckCircle2, Wifi, WifiOff } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { formatPKR, isRateWithinLimit, roundMoney, type OrderDTO } from '../../../shared/contracts.ts';
import { apiFetch, ApiError } from '../../lib/api.ts';
import { db } from '../../lib/db.ts';
import { hapticSuccess, hapticTap } from '../../lib/haptics.ts';
import { enqueueOrder } from '../../lib/queue.ts';
import { AppShell } from '../../ui/AppShell.tsx';
import { useAuthStore } from '../auth/auth.store.ts';
import { useCatalog } from '../catalog/useCatalog.ts';
import { useCartStore } from './cart.store.ts';

export function OrderReviewPage() {
  const user = useAuthStore((s) => s.user)!;
  const { data } = useCatalog();
  const {
    lines,
    customerName,
    deliveryDate,
    paymentMethod,
    remarks,
    deliveryAddress,
    contactPhone,
    deliveryNotes,
    editingOrderId,
    editingOrderVersion,
    resetMemory,
  } = useCartStore();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();

  const items = data?.items ?? [];
  const rateDelta = data?.settings.rateLimitDelta ?? 20;
  const itemMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const summary = useMemo(() => {
    let total = 0;
    let invalid = false;
    const rows = lines.map((l) => {
      const item = itemMap.get(l.itemId);
      const listPrice = item?.listPrice ?? l.rate;
      if ((item && !item.active) || !isRateWithinLimit(l.rate, listPrice, rateDelta)) {
        invalid = true;
      }
      const lineTotal = roundMoney(l.qty * l.rate);
      total = roundMoney(total + lineTotal);
      return { line: l, item, lineTotal };
    });
    return { rows, total, invalid };
  }, [lines, itemMap, rateDelta]);

  const online = typeof navigator !== 'undefined' ? navigator.onLine : true;

  const handleSubmit = async () => {
    if (lines.length === 0 || summary.invalid || submitting) return;
    hapticTap();
    setError(null);
    setSubmitting(true);
    try {
      const deliveryDateIso = deliveryDate.trim()
        ? new Date(`${deliveryDate.trim()}T12:00:00.000Z`).toISOString()
        : null;

      if (editingOrderId) {
        const res = await apiFetch<{ order: OrderDTO }>(`/orders/${editingOrderId}`, {
          method: 'PATCH',
          body: JSON.stringify({
            customerName: customerName.trim() || null,
            deliveryDate: deliveryDateIso,
            paymentMethod,
            remarks: remarks.trim() || null,
            deliveryAddress: deliveryAddress.trim() || null,
            contactPhone: contactPhone.trim() || null,
            deliveryNotes: deliveryNotes.trim() || null,
            lines: lines.map((l) => ({ itemId: l.itemId, qty: l.qty, rate: l.rate })),
            ...(editingOrderVersion ? { expectedVersion: editingOrderVersion } : {}),
          }),
        });
        await db.orders.put(res.order);
        await db.drafts.delete('current');
        hapticSuccess();
        resetMemory();
        navigate(`/orders/${editingOrderId}`, { replace: true });
        return;
      }

      const orderId = await enqueueOrder({
        user,
        lines,
        catalogMap: itemMap,
        customerName,
        deliveryDate,
        paymentMethod,
        remarks,
        deliveryAddress,
        contactPhone,
        deliveryNotes,
      });
      hapticSuccess();
      resetMemory();
      navigate(`/book/done/${orderId}`, { replace: true });
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Could not save the order on this phone. Please try again.';
      setError(message);
      setSubmitting(false);
    }
  };

  if (lines.length === 0) {
    return (
      <AppShell title="Order Summary">
        <div className="card-surface rounded-[28px] p-8 text-center">
          <p className="text-sm font-bold text-[var(--gf-ink)]">No items to review.</p>
          <Link
            to="/book/items"
            className="tap-press mt-4 inline-flex min-h-11 items-center rounded-full bg-[var(--gf-brand)] px-6 text-sm font-extrabold text-white"
          >
            Browse Catalog
          </Link>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell title="Order Summary">
      <div className="space-y-4">
        <Link
          to="/book/cart"
          onClick={hapticTap}
          className="tap-press inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[var(--gf-border)] bg-white px-4 text-xs font-bold text-[var(--gf-ink)]"
        >
          <ArrowLeft className="h-4 w-4" />
          Edit Cart
        </Link>

        <div
          className={`flex items-center gap-2.5 rounded-2xl border px-4 py-3 text-xs font-semibold ${
            online
              ? 'border-[var(--gf-brand-border)] bg-[var(--gf-brand-soft)] text-[var(--gf-brand-dark)]'
              : 'border-amber-300 bg-amber-50 text-amber-900'
          }`}
        >
          {online ? <Wifi className="h-4 w-4 shrink-0" /> : <WifiOff className="h-4 w-4 shrink-0" />}
          <span>
            {online
              ? 'You are online. Your order will be sent to the office as soon as you confirm it.'
              : 'No internet right now. Your order will be saved safely on this phone and sent automatically when the internet returns.'}
          </span>
        </div>

        <div className="card-surface animate-spring-in rounded-[24px] p-5">
          <h2 className="type-heading text-sm font-extrabold text-[var(--gf-ink)]">
            Order Lines ({summary.rows.length})
          </h2>
          <div className="mt-3 divide-y divide-[var(--gf-surface-muted)]">
            {summary.rows.map(({ line, item, lineTotal }) => (
              <div key={line.itemId} className="flex items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-[var(--gf-ink)]">
                    {item?.name ?? 'Catalog Item'}
                  </p>
                  <p className="text-xs text-[var(--gf-ink-muted)] tabular-nums">
                    {line.qty} × {formatPKR(line.rate)} ({item?.packLabel})
                  </p>
                </div>
                <p className="shrink-0 text-sm font-extrabold text-[var(--gf-ink)] tabular-nums">
                  {formatPKR(lineTotal)}
                </p>
              </div>
            ))}
          </div>

          {remarks.trim() && (
            <div className="mt-3 rounded-2xl bg-[var(--gf-canvas)] p-3 text-xs">
              <span className="font-bold text-[var(--gf-ink)]">Remarks: </span>
              <span className="text-[var(--gf-ink-muted)]">{remarks}</span>
            </div>
          )}

          {(customerName.trim() ||
            deliveryDate.trim() ||
            deliveryAddress.trim() ||
            contactPhone.trim() ||
            deliveryNotes.trim()) && (
            <div className="mt-3 space-y-1 rounded-2xl bg-[var(--gf-canvas)] p-3 text-xs">
              <p className="font-bold text-[var(--gf-ink)]">Customer &amp; Delivery</p>
              {customerName.trim() && <p className="text-[var(--gf-ink-muted)]">Customer: {customerName}</p>}
              {deliveryDate.trim() && <p className="text-[var(--gf-ink-muted)]">Delivery date: {deliveryDate}</p>}
              <p className="text-[var(--gf-ink-muted)]">
                Payment: {paymentMethod === 'prepaid' ? 'Prepaid / Account' : 'Cash on Delivery'}
              </p>
              {deliveryAddress.trim() && (
                <p className="text-[var(--gf-ink-muted)]">Address: {deliveryAddress}</p>
              )}
              {contactPhone.trim() && <p className="text-[var(--gf-ink-muted)]">Phone: {contactPhone}</p>}
              {deliveryNotes.trim() && <p className="text-[var(--gf-ink-muted)]">Notes: {deliveryNotes}</p>}
            </div>
          )}

          <div className="mt-4 flex items-center justify-between border-t border-[var(--gf-border)] pt-3.5">
            <span className="text-sm font-bold text-[var(--gf-ink-muted)]">Grand Total</span>
            <span className="type-display text-2xl font-extrabold text-[var(--gf-brand-dark)] tabular-nums">
              {formatPKR(summary.total)}
            </span>
          </div>
        </div>

        {error && (
          <div role="alert" className="rounded-2xl border border-red-300 bg-red-50 p-3 text-xs font-bold text-red-900">
            {error}
          </div>
        )}

        <button
          type="button"
          disabled={submitting || summary.invalid}
          onClick={() => void handleSubmit()}
          className="tap-press flex min-h-13 w-full items-center justify-center gap-2 rounded-2xl bg-[var(--gf-brand)] px-5 text-base font-extrabold text-white shadow-md hover:bg-[var(--gf-brand-dark)] disabled:opacity-50"
        >
          <CheckCircle2 className="h-5 w-5" />
          <span>
            {submitting
              ? editingOrderId
                ? 'Saving Changes…'
                : 'Sending Order…'
              : editingOrderId
                ? 'Save Changes'
                : 'Confirm & Send Order'}
          </span>
        </button>
      </div>
    </AppShell>
  );
}
