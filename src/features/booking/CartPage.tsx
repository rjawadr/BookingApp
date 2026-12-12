import { useMemo } from 'react';
import { ArrowLeft, ArrowRight, Minus, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { formatPKR, isRateWithinLimit, roundMoney } from '../../../shared/contracts.ts';
import { hapticTap } from '../../lib/haptics.ts';
import { AppShell } from '../../ui/AppShell.tsx';
import { useCatalog } from '../catalog/useCatalog.ts';
import { useCartStore } from './cart.store.ts';

export function CartPage() {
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
    setQty,
    setRate,
    removeLine,
    setCustomerName,
    setDeliveryDate,
    setPaymentMethod,
    setRemarks,
    setDeliveryAddress,
    setContactPhone,
    setDeliveryNotes,
    clear,
  } = useCartStore();
  const navigate = useNavigate();

  const items = data?.items ?? [];
  const rateDelta = data?.settings.rateLimitDelta ?? 20;
  const itemMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const evaluated = useMemo(() => {
    let subtotal = 0;
    let hasErrors = false;
    const rows = lines.map((line) => {
      const item = itemMap.get(line.itemId);
      const listPrice = item?.listPrice ?? line.rate;
      const validRate = isRateWithinLimit(line.rate, listPrice, rateDelta);
      const inactive = item ? !item.active : false;
      if (!validRate || inactive) hasErrors = true;
      const lineTotal = roundMoney(line.qty * line.rate);
      subtotal = roundMoney(subtotal + lineTotal);
      return { line, item, listPrice, validRate, inactive, lineTotal };
    });
    return { rows, subtotal, hasErrors };
  }, [lines, itemMap, rateDelta]);

  return (
    <AppShell title="Cart">
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <Link
            to="/book/items"
            onClick={hapticTap}
            className="tap-press inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[var(--gf-border)] bg-white px-4 text-xs font-bold text-[var(--gf-ink)]"
          >
            <ArrowLeft className="h-4 w-4" />
            Add Items
          </Link>
          {lines.length > 0 && (
            <button
              type="button"
              onClick={() => {
                hapticTap();
                void clear();
              }}
              className="tap-press inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 text-xs font-bold text-red-700 hover:bg-red-50"
            >
              <Trash2 className="h-4 w-4" />
              Clear Cart
            </button>
          )}
        </div>

        {editingOrderId && (
          <div className="rounded-2xl border border-[var(--gf-brand-border)] bg-[var(--gf-brand-soft)] px-4 py-2.5 text-xs font-semibold text-[var(--gf-brand-dark)]">
            You are editing a submitted order. You can change it until the office confirms it.
          </div>
        )}

        {lines.length === 0 ? (
          <div className="card-surface animate-spring-in rounded-[28px] p-8 text-center">
            <p className="type-heading text-base font-extrabold text-[var(--gf-ink)]">Your booking cart is empty</p>
            <p className="mt-1 text-xs text-[var(--gf-ink-muted)]">
              Add products from the catalog to start a new booking.
            </p>
            <Link
              to="/book/items"
              onClick={hapticTap}
              className="tap-press mt-4 inline-flex min-h-11 items-center gap-2 rounded-full bg-[var(--gf-brand)] px-6 text-sm font-extrabold text-white"
            >
              Browse Catalog
            </Link>
          </div>
        ) : (
          <>
            <div className="rounded-2xl border border-[var(--gf-brand-border)] bg-[var(--gf-brand-soft)] px-4 py-2.5 text-xs font-semibold text-[var(--gf-brand-dark)]">
              Rate rule: bookers can adjust unit rate within list price ±{formatPKR(rateDelta)}.
            </div>

            <div className="space-y-3">
              {evaluated.rows.map(({ line, item, listPrice, validRate, inactive, lineTotal }) => {
                const minRate = Math.max(1, roundMoney(listPrice - rateDelta));
                const maxRate = roundMoney(listPrice + rateDelta);
                return (
                  <div
                    key={line.itemId}
                    className={`card-surface space-y-3 rounded-2xl p-4 ${
                      !validRate || inactive ? '!border-red-400' : ''
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="type-heading text-sm font-extrabold text-[var(--gf-ink)]">
                          {item?.name ?? 'Catalog Item'}
                        </p>
                        <p className="text-xs text-[var(--gf-ink-muted)]">
                          {item?.packLabel} · List {formatPKR(listPrice)}
                        </p>
                        {inactive && (
                          <p className="mt-1 text-xs font-bold text-red-700">
                            Item is no longer active — remove it before submitting.
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        aria-label={`Remove ${item?.name ?? 'item'}`}
                        onClick={() => {
                          hapticTap();
                          removeLine(line.itemId);
                        }}
                        className="tap-press flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[var(--gf-ink-muted)] hover:bg-red-50 hover:text-red-700"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="type-micro mb-1 block text-[11px] font-bold uppercase text-[var(--gf-ink-muted)]">
                          Quantity
                        </label>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            aria-label="Decrease quantity"
                            onClick={() => {
                              hapticTap();
                              setQty(line.itemId, line.qty - 1, listPrice);
                            }}
                            className="tap-press flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)]"
                          >
                            <Minus className="h-4 w-4" />
                          </button>
                          <input
                            type="number"
                            inputMode="numeric"
                            min={1}
                            max={10000}
                            value={line.qty}
                            onChange={(e) => setQty(line.itemId, Number(e.target.value) || 1, listPrice)}
                            className="h-11 w-full rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] text-center text-sm font-extrabold tabular-nums"
                          />
                          <button
                            type="button"
                            aria-label="Increase quantity"
                            onClick={() => {
                              hapticTap();
                              setQty(line.itemId, line.qty + 1, listPrice);
                            }}
                            className="tap-press flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--gf-brand)] text-white"
                          >
                            <Plus className="h-4 w-4" />
                          </button>
                        </div>
                      </div>

                      <div>
                        <div className="mb-1 flex items-center justify-between">
                          <label className="type-micro text-[11px] font-bold uppercase text-[var(--gf-ink-muted)]">
                            Rate (Rs.)
                          </label>
                          {line.rate !== listPrice && (
                            <button
                              type="button"
                              onClick={() => {
                                hapticTap();
                                setRate(line.itemId, listPrice);
                              }}
                              className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--gf-brand-dark)]"
                            >
                              <RotateCcw className="h-3 w-3" />
                              Reset
                            </button>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            aria-label="Decrease rate by 5"
                            onClick={() => {
                              hapticTap();
                              setRate(line.itemId, Math.max(minRate, roundMoney(line.rate - 5)));
                            }}
                            className="tap-press flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] text-xs font-bold"
                          >
                            -5
                          </button>
                          <input
                            type="number"
                            inputMode="decimal"
                            value={line.rate}
                            onChange={(e) => setRate(line.itemId, Number(e.target.value) || 0)}
                            className={`h-11 w-full rounded-xl border text-center text-sm font-extrabold tabular-nums ${
                              validRate
                                ? 'border-[var(--gf-border)] bg-[var(--gf-canvas)]'
                                : 'border-red-500 bg-red-50 text-red-900'
                            }`}
                          />
                          <button
                            type="button"
                            aria-label="Increase rate by 5"
                            onClick={() => {
                              hapticTap();
                              setRate(line.itemId, Math.min(maxRate, roundMoney(line.rate + 5)));
                            }}
                            className="tap-press flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] text-xs font-bold"
                          >
                            +5
                          </button>
                        </div>
                        {!validRate && (
                          <p className="mt-1 text-[11px] font-bold text-red-700">
                            Allowed range: {formatPKR(minRate)} – {formatPKR(maxRate)}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between border-t border-[var(--gf-surface-muted)] pt-2.5 text-xs">
                      <span className="text-[var(--gf-ink-muted)]">Line Total</span>
                      <span className="text-sm font-extrabold text-[var(--gf-ink)] tabular-nums">
                        {formatPKR(lineTotal)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="card-surface space-y-3 rounded-2xl p-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="customer-name" className="mb-1.5 block text-xs font-bold text-[var(--gf-ink)]">
                    Customer / Shop Name
                  </label>
                  <input
                    id="customer-name"
                    maxLength={120}
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="e.g. Al-Madina Mart"
                    className="min-h-11 w-full rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3 text-sm text-[var(--gf-ink)]"
                  />
                </div>
                <div>
                  <label htmlFor="delivery-date" className="mb-1.5 block text-xs font-bold text-[var(--gf-ink)]">
                    Requested Delivery Date
                  </label>
                  <input
                    id="delivery-date"
                    type="date"
                    value={deliveryDate}
                    onChange={(e) => setDeliveryDate(e.target.value)}
                    className="min-h-11 w-full rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3 text-sm text-[var(--gf-ink)]"
                  />
                </div>
              </div>

              <div>
                <span className="mb-1.5 block text-xs font-bold text-[var(--gf-ink)]">Payment Method</span>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      ['cash_on_delivery', 'Cash on Delivery'],
                      ['prepaid', 'Prepaid / Account'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => {
                        hapticTap();
                        setPaymentMethod(val);
                      }}
                      className={`tap-press min-h-11 rounded-xl border px-3 text-xs font-extrabold ${
                        paymentMethod === val
                          ? 'border-[var(--gf-brand)] bg-[var(--gf-brand-soft)] text-[var(--gf-brand-dark)]'
                          : 'border-[var(--gf-border)] bg-[var(--gf-canvas)] text-[var(--gf-ink-muted)]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label htmlFor="remarks" className="mb-1.5 block text-xs font-bold text-[var(--gf-ink)]">
                  Shop / Route Remarks (optional)
                </label>
                <textarea
                  id="remarks"
                  rows={2}
                  maxLength={500}
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder="e.g. Bismillah General Store — Model Town"
                  className="w-full rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] p-3 text-sm text-[var(--gf-ink)]"
                />
              </div>

              <div>
                <label htmlFor="delivery-address" className="mb-1.5 block text-xs font-bold text-[var(--gf-ink)]">
                  Delivery Address (optional)
                </label>
                <textarea
                  id="delivery-address"
                  rows={2}
                  maxLength={300}
                  value={deliveryAddress}
                  onChange={(e) => setDeliveryAddress(e.target.value)}
                  placeholder="Shop name, street, area"
                  className="w-full rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] p-3 text-sm text-[var(--gf-ink)]"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="contact-phone" className="mb-1.5 block text-xs font-bold text-[var(--gf-ink)]">
                    Phone Number (optional)
                  </label>
                  <input
                    id="contact-phone"
                    type="tel"
                    maxLength={40}
                    value={contactPhone}
                    onChange={(e) => setContactPhone(e.target.value)}
                    placeholder="03xx-xxxxxxx"
                    className="min-h-11 w-full rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3 text-sm text-[var(--gf-ink)]"
                  />
                </div>
                <div>
                  <label htmlFor="delivery-notes" className="mb-1.5 block text-xs font-bold text-[var(--gf-ink)]">
                    Delivery Notes (optional)
                  </label>
                  <input
                    id="delivery-notes"
                    maxLength={500}
                    value={deliveryNotes}
                    onChange={(e) => setDeliveryNotes(e.target.value)}
                    placeholder="e.g. Call before arriving"
                    className="min-h-11 w-full rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3 text-sm text-[var(--gf-ink)]"
                  />
                </div>
              </div>
            </div>

            <div className="card-surface rounded-[24px] p-4">
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-[var(--gf-ink-muted)]">Grand Total</span>
                <span className="type-display text-xl font-extrabold text-[var(--gf-brand-dark)] tabular-nums">
                  {formatPKR(evaluated.subtotal)}
                </span>
              </div>
              <button
                type="button"
                disabled={evaluated.hasErrors}
                onClick={() => {
                  hapticTap();
                  navigate('/book/review');
                }}
                className="tap-press mt-3 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[var(--gf-brand)] px-4 text-sm font-extrabold text-white shadow-sm hover:bg-[var(--gf-brand-dark)] disabled:opacity-50"
              >
                <span>Order Summary</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </>
        )}
      </div>
    </AppShell>
  );
}
