import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Edit3, Plus, Save, ScanBarcode, X } from 'lucide-react';
import { formatPKR, type ItemDTO } from '../../../shared/contracts.ts';
import { apiFetch, ApiError } from '../../lib/api.ts';
import { useToastStore } from '../../ui/Toast.tsx';
import { BarcodeScannerSheet } from '../catalog/BarcodeScannerSheet.tsx';
import { AdminLayout } from './AdminLayout.tsx';

const EMPTY_FORM = {
  name: '',
  sku: '',
  barcode: '',
  packLabel: '',
  listPrice: '',
  active: true,
};

export function AdminItemsPage() {
  const queryClient = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);

  const { data } = useQuery({
    queryKey: ['admin-items'],
    queryFn: () => apiFetch<{ items: ItemDTO[] }>('/items'),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ item: ItemDTO }>('/items', {
        method: 'POST',
        body: JSON.stringify({
          name: form.name.trim(),
          sku: form.sku.trim(),
          barcode: form.barcode.trim() || null,
          packLabel: form.packLabel.trim(),
          listPrice: Number(form.listPrice),
          active: form.active,
        }),
      }),
    onSuccess: () => {
      pushToast('Item added', 'success');
      setShowCreate(false);
      setForm(EMPTY_FORM);
      void queryClient.invalidateQueries({ queryKey: ['admin-items'] });
      void queryClient.invalidateQueries({ queryKey: ['catalog'] });
    },
    onError: (err) => pushToast(err instanceof ApiError ? err.message : 'Could not add the item', 'error'),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<ItemDTO> }) =>
      apiFetch<{ item: ItemDTO }>(`/items/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }),
    onSuccess: () => {
      pushToast('Item updated', 'success');
      setEditingId(null);
      setForm(EMPTY_FORM);
      void queryClient.invalidateQueries({ queryKey: ['admin-items'] });
      void queryClient.invalidateQueries({ queryKey: ['catalog'] });
    },
    onError: (err) => pushToast(err instanceof ApiError ? err.message : 'Could not update the item', 'error'),
  });

  const items = data?.items ?? [];

  const startEdit = (item: ItemDTO) => {
    setShowCreate(false);
    setEditingId(item.id);
    setForm({
      name: item.name,
      sku: item.sku,
      barcode: item.barcode ?? '',
      packLabel: item.packLabel,
      listPrice: String(item.listPrice),
      active: item.active,
    });
  };

  return (
    <AdminLayout>
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h1 className="text-base font-extrabold">Items &amp; Prices ({items.length})</h1>
          <button
            type="button"
            onClick={() => {
              setEditingId(null);
              setForm(EMPTY_FORM);
              setShowCreate((v) => !v);
            }}
            className="tap-press inline-flex min-h-11 items-center gap-1.5 rounded-full bg-[var(--gf-brand)] px-4 text-xs font-extrabold text-white"
          >
            <Plus className="h-4 w-4" />
            Add Item
          </button>
        </div>

        {(showCreate || editingId) && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (editingId) {
                updateMutation.mutate({
                  id: editingId,
                  patch: {
                    name: form.name.trim(),
                    sku: form.sku.trim(),
                    barcode: form.barcode.trim() || null,
                    packLabel: form.packLabel.trim(),
                    listPrice: Number(form.listPrice),
                    active: form.active,
                  },
                });
              } else {
                createMutation.mutate();
              }
            }}
            className="grid grid-cols-1 gap-3 rounded-2xl border border-[var(--gf-brand)] bg-white p-4 sm:grid-cols-2"
          >
            <div className="flex items-center justify-between sm:col-span-2">
              <h2 className="text-sm font-extrabold">{editingId ? 'Edit Item' : 'New Item'}</h2>
              <button
                type="button"
                aria-label="Close form"
                onClick={() => {
                  setEditingId(null);
                  setShowCreate(false);
                }}
                className="flex h-9 w-9 items-center justify-center rounded-lg hover:bg-[var(--gf-surface-muted)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div>
              <label className="text-xs font-bold">Name</label>
              <input
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="mt-1 min-h-10 w-full rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-bold">Pack Size</label>
              <input
                required
                placeholder="e.g. 18 Pack"
                value={form.packLabel}
                onChange={(e) => setForm({ ...form, packLabel: e.target.value })}
                className="mt-1 min-h-10 w-full rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-bold">Item Code</label>
              <input
                required
                value={form.sku}
                onChange={(e) => setForm({ ...form, sku: e.target.value })}
                className="mt-1 min-h-10 w-full rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3 font-mono-code text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-bold">Barcode (optional)</label>
              <div className="mt-1 flex gap-1.5">
                <input
                  value={form.barcode}
                  onChange={(e) => setForm({ ...form, barcode: e.target.value })}
                  className="min-h-10 flex-1 rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3 font-mono-code text-sm"
                />
                <button
                  type="button"
                  aria-label="Scan pack barcode"
                  onClick={() => setScanOpen(true)}
                  className="tap-press inline-flex min-h-10 items-center gap-1 rounded-xl border border-[var(--gf-brand-border)] bg-[var(--gf-brand-soft)] px-3 text-xs font-extrabold text-[var(--gf-brand-dark)]"
                >
                  <ScanBarcode className="h-4 w-4" />
                  Scan
                </button>
              </div>
            </div>
            <div>
              <label className="text-xs font-bold">List Price (Rs.)</label>
              <input
                required
                type="number"
                min={1}
                step="0.01"
                value={form.listPrice}
                onChange={(e) => setForm({ ...form, listPrice: e.target.value })}
                className="mt-1 min-h-10 w-full rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3 text-sm font-bold tabular-nums"
              />
            </div>
            <label className="flex items-center gap-2 self-end pb-2 text-sm font-bold">
              <input
                type="checkbox"
                checked={form.active}
                onChange={(e) => setForm({ ...form, active: e.target.checked })}
                className="h-5 w-5 accent-[var(--gf-brand)]"
              />
              Active for booking
            </label>
            <div className="sm:col-span-2">
              <button
                type="submit"
                disabled={createMutation.isPending || updateMutation.isPending}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[var(--gf-brand)] px-5 text-xs font-extrabold text-white"
              >
                <Save className="h-4 w-4" />
                {editingId ? 'Save Changes' : 'Create Item'}
              </button>
            </div>
          </form>
        )}

        {/* Mobile cards (< 640px) */}
        <div className="space-y-2.5 lg:hidden">
          {items.map((item) => (
            <div key={item.id} className="card-surface rounded-2xl p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-extrabold">{item.name}</p>
                  <p className="text-xs text-[var(--gf-ink-muted)]">
                    {item.packLabel} · <span className="font-mono-code">{item.sku}</span>
                  </p>
                  <p className="mt-1 text-sm font-extrabold text-[var(--gf-brand-dark)] tabular-nums">
                    {formatPKR(item.listPrice)}
                  </p>
                </div>
                <div className="flex flex-col items-end gap-2">
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                      item.active ? 'bg-emerald-100 text-emerald-900' : 'bg-stone-200 text-stone-700'
                    }`}
                  >
                    {item.active ? 'Active' : 'Inactive'}
                  </span>
                  <button
                    type="button"
                    onClick={() => startEdit(item)}
                    className="inline-flex min-h-9 items-center gap-1 rounded-xl border border-[var(--gf-border)] px-3 text-xs font-bold"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    Edit
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Desktop table */}
        <div className="card-surface hidden overflow-x-auto rounded-[22px] lg:block">
          <table className="w-full text-start text-sm">
            <thead className="border-b border-[var(--gf-border)] bg-[var(--gf-canvas)] text-xs font-extrabold text-[var(--gf-ink-muted)]">
              <tr>
                <th className="px-4 py-3 text-start">Name</th>
                <th className="px-4 py-3 text-start">Item Code / Barcode</th>
                <th className="px-4 py-3 text-end">List Price</th>
                <th className="px-4 py-3 text-start">Status</th>
                <th className="px-4 py-3 text-end">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--gf-surface-muted)]">
              {items.map((item) => (
                <tr key={item.id}>
                  <td className="px-4 py-3">
                    <p className="font-bold">{item.name}</p>
                    <p className="text-xs text-[var(--gf-ink-muted)]">{item.packLabel}</p>
                  </td>
                  <td className="px-4 py-3 font-mono-code text-xs text-[var(--gf-ink-muted)]">
                    <div>{item.sku}</div>
                    {item.barcode && <div className="text-[11px]">{item.barcode}</div>}
                  </td>
                  <td className="px-4 py-3 text-end font-extrabold text-[var(--gf-brand-dark)] tabular-nums">
                    {formatPKR(item.listPrice)}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                        item.active ? 'bg-emerald-100 text-emerald-900' : 'bg-stone-200 text-stone-700'
                      }`}
                    >
                      {item.active ? 'Active' : 'Inactive'}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-end">
                    <button
                      type="button"
                      onClick={() => startEdit(item)}
                      className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-[var(--gf-border)] px-3 text-xs font-bold hover:border-[var(--gf-brand)]"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <BarcodeScannerSheet
        open={scanOpen}
        onClose={() => setScanOpen(false)}
        onDetected={(code) => {
          setForm((prev) => ({ ...prev, barcode: code }));
          setScanOpen(false);
          pushToast(`Scanned barcode ${code}`, 'success');
        }}
      />
    </AdminLayout>
  );
}
