import { useQuery } from '@tanstack/react-query';
import type { ItemDTO, SettingsDTO } from '../../../shared/contracts.ts';
import { apiFetch } from '../../lib/api.ts';
import {
  CATALOG_SYNC_META_KEY,
  db,
  readSettingsFromIdb,
  SETTINGS_META_KEY,
} from '../../lib/db.ts';

export interface CatalogData {
  items: ItemDTO[];
  settings: SettingsDTO;
}

export function useCatalog() {
  return useQuery<CatalogData>({
    queryKey: ['catalog'],
    staleTime: 60_000,
    queryFn: async () => {
      const localItems = await db.items.orderBy('name').toArray();
      const localSettings = await readSettingsFromIdb();

      if (!navigator.onLine && localItems.length > 0) {
        return { items: localItems, settings: localSettings };
      }

      try {
        const res = await apiFetch<CatalogData>('/catalog');
        await db.transaction('rw', db.items, db.meta, async () => {
          await db.items.clear();
          await db.items.bulkPut(res.items);
          await db.meta.put({ key: SETTINGS_META_KEY, value: res.settings });
          await db.meta.put({ key: CATALOG_SYNC_META_KEY, value: Date.now() });
        });
        return res;
      } catch (err) {
        if (localItems.length > 0) {
          return { items: localItems, settings: localSettings };
        }
        throw err;
      }
    },
  });
}
