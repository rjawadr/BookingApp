import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Mic,
  MicOff,
  Minus,
  Plus,
  RotateCcw,
  ScanBarcode,
  Search,
  ShoppingBag,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { formatPKR, isRateWithinLimit, roundMoney, type ItemDTO } from '../../../shared/contracts.ts';
import { db } from '../../lib/db.ts';
import { hapticSuccess, hapticTap } from '../../lib/haptics.ts';
import { AppShell } from '../../ui/AppShell.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { useToastStore } from '../../ui/Toast.tsx';
import { BarcodeScannerSheet } from '../catalog/BarcodeScannerSheet.tsx';
import { useCatalog } from '../catalog/useCatalog.ts';
import { useCatalogSearch } from '../catalog/useCatalogSearch.ts';
import { useVoiceSearch } from '../catalog/useVoiceSearch.ts';
import { useCartStore } from './cart.store.ts';

export function SelectItemsPage() {
  const { data, isLoading, error } = useCatalog();
  const [activeItem, setActiveItem] = useState<ItemDTO | null>(null);
  const [scanOpen, setScanOpen] = useState(false);
  const lines = useCartStore((s) => s.lines);
  const setQty = useCartStore((s) => s.setQty);
  const setRate = useCartStore((s) => s.setRate);
  const pushToast = useToastStore((s) => s.push);

  const items = data?.items ?? [];
  const rateDelta = data?.settings.rateLimitDelta ?? 20;
  const lineMap = useMemo(() => new Map(lines.map((l) => [l.itemId, l])), [lines]);
  const itemMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const { query: search, setQuery: setSearch, results: filtered } = useCatalogSearch(items);
  const voice = useVoiceSearch(
    (text) => {
      hapticSuccess();
      setSearch(text);
    },
    (msg) => pushToast(msg, 'error'),
  );

  const handleBarcodeDetected = async (rawCode: string) => {
    const code = rawCode.trim();
    setScanOpen(false);
    const byBarcode = await db.items.where('barcode').equals(code).first();
    const matched =
      byBarcode ??
      items.find((i) => i.barcode === code || i.sku.toLowerCase() === code.toLowerCase());

    if (!matched || !matched.active) {
      pushToast(`No available item matches code ${code}`, 'error');
      setSearch(code);
      return;
    }
    const prevQty = lineMap.get(matched.id)?.qty ?? 0;
    setQty(matched.id, prevQty + 1, matched.listPrice);
    hapticSuccess();
    pushToast(`Added 1 × ${matched.name}`, 'success');
  };

  const cartStats = useMemo(() => {
    let units = 0;
    let total = 0;
    for (const l of lines) {
      units += l.qty;
      total = roundMoney(total + l.qty * l.rate);
    }
    return { count: lines.length, units, total };
  }, [lines]);

  const activeLine = activeItem ? lineMap.get(activeItem.id) : undefined;
  const activeQty = activeLine?.qty ?? 0;
  const activeRate = activeLine?.rate ?? activeItem?.listPrice ?? 0;
  const activeMinRate = activeItem ? Math.max(1, roundMoney(activeItem.listPrice - rateDelta)) : 1;
  const activeMaxRate = activeItem ? roundMoney(activeItem.listPrice + rateDelta) : 1;
  const activeRateValid = activeItem ? isRateWithinLimit(activeRate, activeItem.listPrice, rateDelta) : true;

  return (
    <AppShell title="Catalog">
      <div className="space-y-4 pb-28">
        <div className="chrome-glass sticky top-[var(--app-header-height)] z-20 -mx-4 border-b px-4 py-3">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute start-3.5 top-3.5 h-4 w-4 text-[var(--gf-ink-muted)]" />
              <input
                type="text"
                enterKeyHint="search"
                aria-label="Search items by name, pack, item code, or barcode"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, pack, item code, or barcode…"
                className="min-h-11 w-full rounded-2xl border border-[var(--gf-border)] bg-white/95 ps-10 pe-10 text-sm font-medium text-[var(--gf-ink)] shadow-2xs"
              />
              {search && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setSearch('')}
                  className="tap-press absolute end-1.5 top-1 flex h-9 w-9 items-center justify-center rounded-xl text-[var(--gf-ink-muted)] hover:bg-[var(--gf-surface-muted)]"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            {voice.supported && (
              <button
                type="button"
                aria-label={voice.listening ? 'Stop voice search' : 'Search by voice'}
                onClick={() => {
                  hapticTap();
                  voice.start();
                }}
                className={`tap-press flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border ${
                  voice.listening
                    ? 'border-red-400 bg-red-500 text-white'
                    : 'border-[var(--gf-border)] bg-white text-[var(--gf-ink)]'
                }`}
              >
                {voice.listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              </button>
            )}

            <button
              type="button"
              aria-label="Scan barcode or QR"
              onClick={() => {
                hapticTap();
                setScanOpen(true);
              }}
              className="tap-press flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-[var(--gf-brand-border)] bg-[var(--gf-brand-soft)] text-[var(--gf-brand-dark)]"
            >
              <ScanBarcode className="h-5 w-5" />
            </button>
          </div>
          <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] font-semibold text-[var(--gf-ink-muted)]">
            <span>
              {filtered.length} of {items.length} items · Tap any item to change the rate
            </span>
            {voice.supported && (
              <button
                type="button"
                onClick={() => voice.setLang(voice.lang === 'en-PK' ? 'ur-PK' : 'en-PK')}
                className="rounded-full border border-[var(--gf-border)] bg-white px-2 py-0.5 text-[10px] font-bold text-[var(--gf-ink)]"
              >
                Voice: {voice.lang === 'en-PK' ? 'EN' : 'UR'}
              </button>
            )}
          </div>
        </div>

        {isLoading && items.length === 0 && (
          <div className="card-surface rounded-2xl p-6 text-center text-sm text-[var(--gf-ink-muted)]">
            Loading catalog…
          </div>
        )}

        {error && items.length === 0 && (
          <div className="rounded-2xl border border-red-300 bg-red-50 p-4 text-sm font-medium text-red-900">
            Could not load the items. Connect to the internet once so they can be saved on this phone.
          </div>
        )}

        {!isLoading && filtered.length === 0 && items.length > 0 && (
          <div className="card-surface rounded-2xl p-6 text-center text-sm text-[var(--gf-ink-muted)]">
            No items match &ldquo;{search}&rdquo;.
          </div>
        )}

        <div className="space-y-2.5">
          {filtered.map((item) => {
            const line = lineMap.get(item.id);
            const qty = line?.qty ?? 0;
            const customRate = line && line.rate !== item.listPrice ? line.rate : null;
            const active = qty > 0;
            return (
              <div
                key={item.id}
                className={`card-surface flex items-center justify-between gap-3 rounded-2xl p-3.5 transition ${
                  active ? '!border-[var(--gf-brand)] ring-1 ring-[var(--gf-brand)]/25' : ''
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    hapticTap();
                    setActiveItem(item);
                  }}
                  className="tap-press min-w-0 flex-1 text-start"
                >
                  <p className="type-heading truncate text-sm font-extrabold text-[var(--gf-ink)]">{item.name}</p>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--gf-ink-muted)]">
                    <span className="font-semibold text-[var(--gf-ink)]">{item.packLabel}</span>
                    <span className="font-mono-code text-[11px]">{item.sku}</span>
                  </div>
                  <div className="mt-1 flex items-center gap-2">
                    <span className="text-sm font-extrabold text-[var(--gf-brand-dark)] tabular-nums">
                      {formatPKR(customRate ?? item.listPrice)}
                    </span>
                    {customRate !== null && (
                      <span className="rounded-full bg-[var(--gf-brand-soft)] px-2 py-0.5 text-[10px] font-bold text-[var(--gf-brand-dark)]">
                        Custom rate
                      </span>
                    )}
                    <SlidersHorizontal className="h-3 w-3 text-[var(--gf-ink-muted)]/70" />
                  </div>
                </button>

                {/* Thumb-friendly >=44px stepper */}
                <div className="flex shrink-0 items-center gap-1.5">
                  {qty > 0 ? (
                    <>
                      <button
                        type="button"
                        aria-label={`Decrease quantity for ${item.name}`}
                        onClick={() => {
                          hapticTap();
                          setQty(item.id, qty - 1, item.listPrice);
                        }}
                        className="tap-press flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] text-[var(--gf-ink)]"
                      >
                        <Minus className="h-4 w-4" />
                      </button>
                      <input
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={10000}
                        aria-label={`Quantity for ${item.name}`}
                        value={qty}
                        onChange={(e) => setQty(item.id, Number(e.target.value) || 0, item.listPrice)}
                        className="h-11 w-14 rounded-xl border border-[var(--gf-brand-border)] bg-[var(--gf-brand-soft)] text-center text-sm font-extrabold text-[var(--gf-brand-dark)] tabular-nums"
                      />
                      <button
                        type="button"
                        aria-label={`Increase quantity for ${item.name}`}
                        onClick={() => {
                          hapticTap();
                          setQty(item.id, qty + 1, item.listPrice);
                        }}
                        className="tap-press flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--gf-brand)] text-white"
                      >
                        <Plus className="h-4 w-4" />
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        hapticTap();
                        setQty(item.id, 1, item.listPrice);
                      }}
                      className="tap-press inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-[var(--gf-brand-border)] bg-[var(--gf-brand-soft)] px-4 text-xs font-extrabold text-[var(--gf-brand-dark)] hover:bg-[var(--gf-brand)] hover:text-white"
                    >
                      <Plus className="h-4 w-4" />
                      <span>Add</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Frosted floating cart dock */}
      {cartStats.count > 0 && (
        <div className="fixed inset-x-0 bottom-[74px] z-20 px-4 md:bottom-5">
          <div className="mx-auto max-w-2xl lg:max-w-4xl">
            <Link
              to="/book/cart"
              onClick={hapticTap}
              className="dock-glass tap-press animate-spring-in flex min-h-15 items-center justify-between rounded-[22px] border border-white/20 px-4 py-3 text-white"
            >
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/15">
                  <ShoppingBag className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-xs font-semibold text-sky-200">
                    {cartStats.count} item(s) · {cartStats.units} units
                    {lines.some((l) => !itemMap.get(l.itemId)?.active) && items.length > 0 ? ' · check inactive' : ''}
                  </p>
                  <p className="type-heading text-base font-extrabold tabular-nums">{formatPKR(cartStats.total)}</p>
                </div>
              </div>
              <span className="inline-flex items-center gap-1.5 text-sm font-extrabold">
                Review Cart
                <ArrowRight className="h-4 w-4" />
              </span>
            </Link>
          </div>
        </div>
      )}

      {/* Fluid drag-to-dismiss Item Quick-Edit Sheet */}
      <Sheet open={Boolean(activeItem)} onClose={() => setActiveItem(null)} title={activeItem?.name ?? 'Item'}>
        {activeItem && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[var(--gf-canvas)] p-3.5 text-xs">
              <div>
                <p className="font-bold text-[var(--gf-ink)]">{activeItem.packLabel}</p>
                <p className="font-mono-code text-[11px] text-[var(--gf-ink-muted)]">
                  Item code {activeItem.sku}
                  {activeItem.barcode ? ` · ${activeItem.barcode}` : ''}
                </p>
              </div>
              <div className="text-end">
                <p className="text-[11px] text-[var(--gf-ink-muted)]">List Price</p>
                <p className="text-sm font-extrabold text-[var(--gf-brand-dark)] tabular-nums">
                  {formatPKR(activeItem.listPrice)}
                </p>
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-[var(--gf-ink-muted)]">Quantity</label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    hapticTap();
                    setQty(activeItem.id, Math.max(0, activeQty - 1), activeItem.listPrice);
                  }}
                  className="tap-press flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--gf-border)] bg-[var(--gf-canvas)]"
                >
                  <Minus className="h-5 w-5" />
                </button>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={10000}
                  value={activeQty}
                  onChange={(e) => setQty(activeItem.id, Number(e.target.value) || 0, activeItem.listPrice)}
                  className="h-12 flex-1 rounded-2xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] text-center text-base font-extrabold tabular-nums"
                />
                <button
                  type="button"
                  onClick={() => {
                    hapticTap();
                    setQty(activeItem.id, activeQty + 1, activeItem.listPrice);
                  }}
                  className="tap-press flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--gf-brand)] text-white"
                >
                  <Plus className="h-5 w-5" />
                </button>
              </div>
            </div>

            {activeQty > 0 && (
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-xs font-bold text-[var(--gf-ink-muted)]">
                    Unit Rate (List ±{formatPKR(rateDelta)})
                  </label>
                  {activeRate !== activeItem.listPrice && (
                    <button
                      type="button"
                      onClick={() => {
                        hapticTap();
                        setRate(activeItem.id, activeItem.listPrice);
                      }}
                      className="inline-flex items-center gap-1 text-xs font-bold text-[var(--gf-brand-dark)]"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Reset
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      hapticTap();
                      setRate(activeItem.id, Math.max(activeMinRate, roundMoney(activeRate - 5)));
                    }}
                    className="tap-press flex h-12 w-14 items-center justify-center rounded-2xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] text-xs font-extrabold"
                  >
                    -5
                  </button>
                  <input
                    type="number"
                    inputMode="decimal"
                    value={activeRate}
                    onChange={(e) => setRate(activeItem.id, Number(e.target.value) || 0)}
                    className={`h-12 flex-1 rounded-2xl border text-center text-base font-extrabold tabular-nums ${
                      activeRateValid
                        ? 'border-[var(--gf-border)] bg-[var(--gf-canvas)]'
                        : 'border-red-500 bg-red-50 text-red-900'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      hapticTap();
                      setRate(activeItem.id, Math.min(activeMaxRate, roundMoney(activeRate + 5)));
                    }}
                    className="tap-press flex h-12 w-14 items-center justify-center rounded-2xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] text-xs font-extrabold"
                  >
                    +5
                  </button>
                </div>
                {!activeRateValid && (
                  <p className="mt-1 text-xs font-bold text-red-700">
                    Allowed: {formatPKR(activeMinRate)} – {formatPKR(activeMaxRate)}
                  </p>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                hapticTap();
                if (activeQty === 0) setQty(activeItem.id, 1, activeItem.listPrice);
                setActiveItem(null);
              }}
              className="tap-press min-h-12 w-full rounded-2xl bg-[var(--gf-brand)] text-sm font-extrabold text-white"
            >
              {activeQty === 0 ? `Add 1 × ${formatPKR(activeItem.listPrice)}` : `Done · ${formatPKR(roundMoney(activeQty * activeRate))}`}
            </button>
          </div>
        )}
      </Sheet>

      <BarcodeScannerSheet
        open={scanOpen}
        onClose={() => setScanOpen(false)}
        onDetected={(code) => void handleBarcodeDetected(code)}
      />
    </AppShell>
  );
}
