import { create } from 'zustand';
import { db, type DraftLine } from '../../lib/db.ts';

interface CartState {
  lines: DraftLine[];
  remarks: string;
  hydrated: boolean;
  hydrate: () => Promise<void>;
  setQty: (itemId: string, qty: number, defaultRate: number) => void;
  setRate: (itemId: string, rate: number) => void;
  removeLine: (itemId: string) => void;
  setRemarks: (remarks: string) => void;
  replaceDraft: (lines: DraftLine[], remarks?: string) => void;
  clear: () => Promise<void>;
  resetMemory: () => void;
}

function persistDraft(lines: DraftLine[], remarks: string) {
  void db.drafts.put({
    id: 'current',
    lines,
    remarks,
    updatedAt: Date.now(),
  });
}

export const useCartStore = create<CartState>((set, get) => ({
  lines: [],
  remarks: '',
  hydrated: false,

  hydrate: async () => {
    const draft = await db.drafts.get('current');
    if (draft) {
      set({ lines: draft.lines, remarks: draft.remarks ?? '', hydrated: true });
    } else {
      set({ lines: [], remarks: '', hydrated: true });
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
    persistDraft(next, get().remarks);
  },

  setRate: (itemId, rate) => {
    const next = get().lines.map((l) => (l.itemId === itemId ? { ...l, rate } : l));
    set({ lines: next });
    persistDraft(next, get().remarks);
  },

  removeLine: (itemId) => {
    const next = get().lines.filter((l) => l.itemId !== itemId);
    set({ lines: next });
    persistDraft(next, get().remarks);
  },

  setRemarks: (remarks) => {
    set({ remarks });
    persistDraft(get().lines, remarks);
  },

  replaceDraft: (lines, remarks = '') => {
    set({ lines, remarks });
    persistDraft(lines, remarks);
  },

  clear: async () => {
    set({ lines: [], remarks: '' });
    await db.drafts.delete('current');
  },

  resetMemory: () => {
    set({ lines: [], remarks: '', hydrated: true });
  },
}));
