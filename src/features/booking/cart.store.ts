import { create } from 'zustand';
import type { OrderDTO } from '../../../shared/contracts.ts';
import { db, type DraftLine } from '../../lib/db.ts';

interface CartState {
  lines: DraftLine[];
  remarks: string;
  deliveryAddress: string;
  contactPhone: string;
  deliveryNotes: string;
  editingOrderId: string | null;
  hydrated: boolean;
  hydrate: () => Promise<void>;
  setQty: (itemId: string, qty: number, defaultRate: number) => void;
  setRate: (itemId: string, rate: number) => void;
  removeLine: (itemId: string) => void;
  setRemarks: (remarks: string) => void;
  setDeliveryAddress: (value: string) => void;
  setContactPhone: (value: string) => void;
  setDeliveryNotes: (value: string) => void;
  replaceDraft: (lines: DraftLine[], remarks?: string) => void;
  startEdit: (order: OrderDTO) => void;
  clear: () => Promise<void>;
  resetMemory: () => void;
}

const EMPTY = {
  lines: [] as DraftLine[],
  remarks: '',
  deliveryAddress: '',
  contactPhone: '',
  deliveryNotes: '',
  editingOrderId: null as string | null,
};

function persistDraft(state: {
  lines: DraftLine[];
  remarks: string;
  deliveryAddress: string;
  contactPhone: string;
  deliveryNotes: string;
  editingOrderId: string | null;
}) {
  void db.drafts.put({
    id: 'current',
    lines: state.lines,
    remarks: state.remarks,
    deliveryAddress: state.deliveryAddress,
    contactPhone: state.contactPhone,
    deliveryNotes: state.deliveryNotes,
    editingOrderId: state.editingOrderId,
    updatedAt: Date.now(),
  });
}

function snapshot(state: CartState) {
  return {
    lines: state.lines,
    remarks: state.remarks,
    deliveryAddress: state.deliveryAddress,
    contactPhone: state.contactPhone,
    deliveryNotes: state.deliveryNotes,
    editingOrderId: state.editingOrderId,
  };
}

export const useCartStore = create<CartState>((set, get) => ({
  ...EMPTY,
  hydrated: false,

  hydrate: async () => {
    const draft = await db.drafts.get('current');
    if (draft) {
      set({
        lines: draft.lines,
        remarks: draft.remarks ?? '',
        deliveryAddress: draft.deliveryAddress ?? '',
        contactPhone: draft.contactPhone ?? '',
        deliveryNotes: draft.deliveryNotes ?? '',
        editingOrderId: draft.editingOrderId ?? null,
        hydrated: true,
      });
    } else {
      set({ ...EMPTY, hydrated: true });
    }
  },

  setQty: (itemId, qty, defaultRate) => {
    const cleanQty = Math.max(0, Math.min(10_000, Math.floor(qty)));
    const current = get().lines;
    const idx = current.findIndex((l) => l.itemId === itemId);
    let next: DraftLine[];

    if (cleanQty <= 0) {
      next = current.filter((l) => l.itemId !== itemId);
    } else if (idx >= 0) {
      next = current.map((l, i) => (i === idx ? { ...l, qty: cleanQty } : l));
    } else {
      next = [...current, { itemId, qty: cleanQty, rate: defaultRate }];
    }

    set({ lines: next });
    persistDraft(snapshot({ ...get(), lines: next }));
  },

  setRate: (itemId, rate) => {
    const next = get().lines.map((l) => (l.itemId === itemId ? { ...l, rate } : l));
    set({ lines: next });
    persistDraft(snapshot({ ...get(), lines: next }));
  },

  removeLine: (itemId) => {
    const next = get().lines.filter((l) => l.itemId !== itemId);
    set({ lines: next });
    persistDraft(snapshot({ ...get(), lines: next }));
  },

  setRemarks: (remarks) => {
    set({ remarks });
    persistDraft(snapshot({ ...get(), remarks }));
  },

  setDeliveryAddress: (deliveryAddress) => {
    set({ deliveryAddress });
    persistDraft(snapshot({ ...get(), deliveryAddress }));
  },

  setContactPhone: (contactPhone) => {
    set({ contactPhone });
    persistDraft(snapshot({ ...get(), contactPhone }));
  },

  setDeliveryNotes: (deliveryNotes) => {
    set({ deliveryNotes });
    persistDraft(snapshot({ ...get(), deliveryNotes }));
  },

  replaceDraft: (lines, remarks = '') => {
    set({ ...EMPTY, lines, remarks });
    persistDraft({ ...EMPTY, lines, remarks });
  },

  startEdit: (order) => {
    const lines: DraftLine[] = order.lines.map((line) => ({
      itemId: line.itemId,
      qty: line.qty,
      rate: line.rate,
    }));
    const next = {
      lines,
      remarks: order.remarks ?? '',
      deliveryAddress: order.deliveryAddress ?? '',
      contactPhone: order.contactPhone ?? '',
      deliveryNotes: order.deliveryNotes ?? '',
      editingOrderId: order.id,
    };
    set(next);
    persistDraft(next);
  },

  clear: async () => {
    set(EMPTY);
    await db.drafts.delete('current');
  },

  resetMemory: () => {
    set({ ...EMPTY, hydrated: true });
  },
}));
