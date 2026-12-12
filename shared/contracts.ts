import { z } from 'zod';

export const ROLES = ['booker', 'admin'] as const;
export type Role = (typeof ROLES)[number];

export const SERVER_ORDER_STATUSES = [
  'submitted',
  'confirmed',
  'dispatched',
  'delivered',
  'cancelled',
] as const;
export type ServerOrderStatus = (typeof SERVER_ORDER_STATUSES)[number];
export type ClientOrderStatus = 'queued' | ServerOrderStatus;

export const ALLOWED_STATUS_TRANSITIONS: Record<ServerOrderStatus, readonly ServerOrderStatus[]> = {
  submitted: ['confirmed', 'cancelled'],
  confirmed: ['dispatched', 'cancelled'],
  dispatched: ['delivered'],
  delivered: [],
  cancelled: [],
};

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function formatPKR(value: number): string {
  const rounded = roundMoney(value);
  const hasDecimals = Math.abs(rounded % 1) > 0.001;
  return `Rs. ${rounded.toLocaleString('en-PK', {
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: 2,
  })}`;
}

export function isRateWithinLimit(rate: number, listPrice: number, delta: number): boolean {
  if (!Number.isFinite(rate) || rate <= 0) return false;
  return roundMoney(Math.abs(rate - listPrice)) <= roundMoney(delta);
}

export const loginSchema = z.object({
  username: z.string().trim().min(2).max(64),
  password: z.string().min(4).max(128),
});

export const itemInputSchema = z.object({
  name: z.string().trim().min(2).max(120),
  sku: z.string().trim().min(2).max(40),
  barcode: z
    .string()
    .trim()
    .max(64)
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
  packLabel: z.string().trim().min(1).max(60),
  listPrice: z.number().positive().max(1_000_000),
  active: z.boolean().default(true),
});

export const orderLineInputSchema = z.object({
  itemId: z.string().uuid(),
  qty: z.number().int().min(1).max(10_000),
  rate: z.number().positive().max(1_000_000),
});

export const createOrderSchema = z.object({
  id: z.string().uuid(),
  remarks: z
    .string()
    .trim()
    .max(500)
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
  clientCreatedAt: z.string().datetime(),
  lines: z.array(orderLineInputSchema).min(1).max(200),
});

export const updateOrderStatusSchema = z.object({
  status: z.enum(SERVER_ORDER_STATUSES),
  note: z.string().trim().max(240).optional(),
});

export const createUserSchema = z.object({
  username: z.string().trim().min(3).max(40).regex(/^[a-zA-Z0-9._-]+$/),
  password: z.string().min(6).max(128),
  name: z.string().trim().min(2).max(80),
  role: z.enum(ROLES),
  active: z.boolean().default(true),
});

export const updateUserSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  role: z.enum(ROLES).optional(),
  active: z.boolean().optional(),
  password: z.string().min(6).max(128).optional(),
});

export const updateSettingsSchema = z.object({
  rateLimitDelta: z.number().min(0).max(500),
  orderPrefix: z
    .string()
    .trim()
    .min(1)
    .max(6)
    .regex(/^[A-Z0-9]+$/),
  cutoffTime: z.string().regex(/^\d{2}:\d{2}$/),
});

export interface UserDTO {
  id: string;
  username: string;
  name: string;
  role: Role;
  active: boolean;
  createdAt?: string;
}

export interface ItemDTO {
  id: string;
  name: string;
  sku: string;
  barcode: string | null;
  packLabel: string;
  listPrice: number;
  active: boolean;
  updatedAt: string;
}

export interface OrderLineDTO {
  id?: string;
  itemId: string;
  itemName: string;
  packLabel: string;
  qty: number;
  listPrice: number;
  rate: number;
  lineTotal: number;
}

export interface StatusEventDTO {
  id: string;
  status: string;
  actorId: string;
  actorName?: string;
  note: string | null;
  at: string;
}

export interface OrderDTO {
  id: string;
  orderNo: string | null;
  bookerId: string;
  bookerName?: string;
  status: ClientOrderStatus;
  subtotal: number;
  grandTotal: number;
  remarks: string | null;
  clientCreatedAt: string;
  syncedAt: string | null;
  lines: OrderLineDTO[];
  statusEvents?: StatusEventDTO[];
}

export interface SettingsDTO {
  rateLimitDelta: number;
  orderPrefix: string;
  cutoffTime: string;
}

export const pushSubscribeSchema = z.object({
  endpoint: z.string().url().max(2000),
  keys: z.object({
    p256dh: z.string().min(10).max(500),
    auth: z.string().min(6).max(200),
  }),
});
