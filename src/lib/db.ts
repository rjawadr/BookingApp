import Dexie, { type Table } from 'dexie';
import type {
  ItemDTO,
  OrderDTO,
  PaymentMethod,
  ServerOrderStatus,
  SettingsDTO,
  UserDTO,
} from '../../shared/contracts.ts';

export type OutboxStatus = 'pending' | 'sending' | 'failed';

export interface CreateOrderPayload {
  id: string;
  customerName: string | null;
  deliveryDate: string | null;
  paymentMethod: PaymentMethod;
  remarks: string | null;
  deliveryAddress: string | null;
  contactPhone: string | null;
  deliveryNotes: string | null;
  clientCreatedAt: string;
  lines: Array<{
    itemId: string;
    qty: number;
    rate: number;
  }>;
}

export interface UpdateStatusPayload {
  orderId: string;
  status: ServerOrderStatus;
  note?: string;
  deliveryPhoto?: string | null;
  expectedVersion?: number;
}

export type OutboxItem =
  | {
      id: string; // client UUID, also the Idempotency-Key
      type: 'CREATE_ORDER';
      payload: CreateOrderPayload;
      status: OutboxStatus;
      attempts: number;
      lastError?: string;
      createdAt: number;
    }
  | {
      id: string;
      type: 'UPDATE_STATUS';
      payload: UpdateStatusPayload;
      status: OutboxStatus;
      attempts: number;
      lastError?: string;
      createdAt: number;
    };

export interface DraftLine {
  itemId: string;
  qty: number;
  rate: number;
}

export interface DraftRecord {
  id: string; // 'current'
  lines: DraftLine[];
  customerName?: string;
  deliveryDate?: string;
  paymentMethod?: PaymentMethod;
  remarks: string;
  deliveryAddress: string;
  contactPhone: string;
  deliveryNotes: string;
  editingOrderId?: string | null;
  editingOrderVersion?: number | null;
  updatedAt: number;
}

export interface MetaRecord {
  key: string;
  value: unknown;
}

export class AppDB extends Dexie {
  items!: Table<ItemDTO, string>;
  orders!: Table<OrderDTO, string>;
  outbox!: Table<OutboxItem, string>;
  drafts!: Table<DraftRecord, string>;
  meta!: Table<MetaRecord, string>;

  constructor() {
    super('greenfood');
    this.version(1).stores({
      items: 'id, name, barcode, sku',
      orders: 'id, status, bookerId, clientCreatedAt',
      outbox: 'id, status, createdAt',
      drafts: 'id, updatedAt',
      meta: 'key',
    });
  }
}

export const db = new AppDB();

export interface StoredSessionMeta {
  accessToken: string;
  expiresAt: number;
  lastLoginAt: number;
  user: UserDTO;
}

export const SESSION_META_KEY = 'session';
export const SETTINGS_META_KEY = 'settings';
export const CATALOG_SYNC_META_KEY = 'catalog_synced_at';
export const ADMIN_REPORT_META_KEY = 'admin_report_cache';
export const BOOKER_REPORT_META_KEY = 'booker_report_cache';

export const MAX_OFFLINE_DAYS_MS = 14 * 24 * 60 * 60 * 1000;

export async function readSessionFromIdb(): Promise<StoredSessionMeta | null> {
  const rec = await db.meta.get(SESSION_META_KEY);
  return (rec?.value as StoredSessionMeta | undefined) ?? null;
}

export async function writeSessionToIdb(session: StoredSessionMeta): Promise<void> {
  await db.meta.put({ key: SESSION_META_KEY, value: session });
}

export async function readSettingsFromIdb(): Promise<SettingsDTO> {
  const rec = await db.meta.get(SETTINGS_META_KEY);
  return (
    (rec?.value as SettingsDTO | undefined) ?? {
      rateLimitDelta: 20,
      orderPrefix: 'GF',
      cutoffTime: '18:00',
    }
  );
}

export async function clearDeviceStores(): Promise<void> {
  await db.transaction('rw', [db.items, db.orders, db.outbox, db.drafts, db.meta], async () => {
    await db.items.clear();
    await db.orders.clear();
    await db.outbox.clear();
    await db.drafts.clear();
    await db.meta.clear();
  });
}
