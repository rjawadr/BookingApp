import Fuse from 'fuse.js';
import { useMemo, useState } from 'react';
import type { ItemDTO } from '../../../shared/contracts.ts';
import { useDebouncedValue } from '../../lib/useDebouncedValue.ts';

export function useCatalogSearch(items: ItemDTO[]) {
  const [query, setQuery] = useState('');
  const debounced = useDebouncedValue(query, 180);

  const fuse = useMemo(
    () =>
      new Fuse(items, {
        keys: [
          { name: 'name', weight: 0.65 },
          { name: 'packLabel', weight: 0.2 },
          { name: 'sku', weight: 0.1 },
          { name: 'barcode', weight: 0.05 },
        ],
        threshold: 0.35,
        ignoreLocation: true,
        minMatchCharLength: 2,
      }),
    [items],
  );

  const results = useMemo(() => {
    const trimmed = debounced.trim();
    if (!trimmed) return items;
    if (trimmed.length === 1) {
      const q = trimmed.toLowerCase();
      return items.filter((i) => i.name.toLowerCase().includes(q) || i.sku.toLowerCase().includes(q));
    }
    return fuse.search(trimmed).map((r) => r.item);
  }, [debounced, fuse, items]);

  return { query, setQuery, results };
}
