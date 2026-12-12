import { z } from 'zod';

export const ROLES = ['booker', 'dispatcher', 'admin'] as const;
export type Role = (typeof ROLES)[number];

export const PAYMENT_METHODS = ['cash_on_delivery', 'prepaid'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const SERVER_ORDER_STATUSES = [
  'submitted',
  'confirmed',
  'dispatched',
  'delivered',
  'failed_delivery',
  'cancelled',
] as const;
export type ServerOrderStatus = (typeof SERVER_ORDER_STATUSES)[number];
export type ClientOrderStatus = 'queued' | ServerOrderStatus;

export const ALLOWED_STATUS_TRANSITIONS: Record<ServerOrderStatus, readonly ServerOrderStatus[]> = {
  submitted: ['confirmed', 'cancelled'],
  confirmed: ['dispatched', 'cancelled'],
  dispatched: ['delivered', 'failed_delivery', 'cancelled'],
  failed_delivery: ['dispatched', 'cancelled'],
  delivered: [],
  cancelled: [],
};

export type AppAction =
  | 'order:create'
  | 'order:edit_submitted'
  | 'order:edit_after_confirmed'
  | 'order:view_own'
  | 'order:view_all'
  | 'order:view_assigned'
  | 'order:see_prices'
  | 'order:confirm'
  | 'order:assign'
  | 'order:deliver_or_fail'
  | 'order:cancel_submitted'
  | 'order:cancel_any'
  | 'reports:view'
  | 'users:manage'
  | 'audit:view';

export const ROLE_PERMISSIONS: Record<Role, readonly AppAction[]> = {
  booker: ['order:create', 'order:edit_submitted', 'order:view_own', 'order:see_prices', 'order:cancel_submitted'],
  dispatcher: ['order:view_assigned', 'order:deliver_or_fail'],
  admin: [
    'order:create',
    'order:edit_submitted',
    'order:edit_after_confirmed',
    'order:view_own',
    'order:view_all',
    'order:view_assigned',
    'order:see_prices',
    'order:confirm',
    'order:assign',
    'order:deliver_or_fail',
    'order:cancel_submitted',
    'order:cancel_any',
    'reports:view',
    'users:manage',
    'audit:view',
  ],
};

export function hasPermission(role: Role, action: AppAction): boolean {
  return ROLE_PERMISSIONS[role]?.includes(action) ?? false;
}

/**
 * Who may move an order from one status to the next.
 * Admin may do anything the flow allows; a booker may cancel only their own
 * submitted order; a dispatcher only delivery outcomes on an order assigned to them.
 */
export function canChangeOrderStatus(
  role: Role,
  from: ServerOrderStatus,
  to: ServerOrderStatus,
  assignedDispatcher = false,
  isOwner = false,
): boolean {
  if (!ALLOWED_STATUS_TRANSITIONS[from]?.includes(to)) return false;
  if (role === 'admin') return true;
  if (role === 'booker') {
    return isOwner && from === 'submitted' && to === 'cancelled';
  }
  if (role === 'dispatcher') {
    return assignedDispatcher && from === 'dispatched' && (to === 'delivered' || to === 'failed_delivery');
  }
  return false;
}

/** Sentence-case label for any order status, including the local "queued" state. */
export function orderStatusLabel(status: string): string {
  if (status === 'queued') return 'Waiting to send';
  const words = status.split('_').filter(Boolean);
  const plain = words.map((w) => w.toLowerCase()).join(' ');
  return plain ? plain.charAt(0).toUpperCase() + plain.slice(1) : status;
}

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

function optionalText(max: number) {
  return z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v === undefined ? undefined : v && v.length > 0 ? v : null));
}

export const createOrderSchema = z.object({
  id: z.string().uuid(),
  customerName: optionalText(120),
  deliveryDate: z.string().datetime().optional().nullable(),
  paymentMethod: z.enum(PAYMENT_METHODS).default('cash_on_delivery'),
  remarks: optionalText(500),
  deliveryAddress: optionalText(300),
  contactPhone: optionalText(40),
  deliveryNotes: optionalText(500),
  clientCreatedAt: z.string().datetime(),
  lines: z.array(orderLineInputSchema).min(1).max(200),
});

export const updateOrderSchema = z.object({
  customerName: optionalText(120),
  deliveryDate: z.string().datetime().optional().nullable(),
  paymentMethod: z.enum(PAYMENT_METHODS).optional(),
  remarks: optionalText(500),
  deliveryAddress: optionalText(300),
  contactPhone: optionalText(40),
  deliveryNotes: optionalText(500),
  codAmount: z.number().min(0).max(1_000_000).optional().nullable(),
  lines: z.array(orderLineInputSchema).min(1).max(200).optional(),
  expectedVersion: z.number().int().positive().optional(),
  expectedUpdatedAt: z.string().datetime().optional(),
});

export const assignDispatcherSchema = z.object({
  dispatcherId: z.string().uuid().nullable(),
  expectedVersion: z.number().int().positive().optional(),
});

export const updateOrderStatusSchema = z.object({
  status: z.enum(SERVER_ORDER_STATUSES),
  note: z.string().trim().max(240).optional(),
  deliveryPhoto: z.string().max(600_000).optional().nullable(),
  expectedVersion: z.number().int().positive().optional(),
});

export const createUserSchema = z.object({
  username: z.string().trim().min(3).max(40).regex(/^[a-zA-Z0-9._-]+$/),
  password: z.string().min(6).max(128),
  name: z.string().trim().min(2).max(80),
  email: z
    .string()
    .trim()
    .email()
    .max(120)
    .optional()
    .nullable()
    .or(z.literal(''))
    .transform((v) => (v && v.length > 0 ? v : null)),
  role: z.enum(ROLES),
  active: z.boolean().default(true),
});

export const updateUserSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  email: z
    .string()
    .trim()
    .email()
    .max(120)
    .optional()
    .nullable()
    .or(z.literal(''))
    .transform((v) => (v === undefined ? undefined : v && v.length > 0 ? v : null)),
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
  email?: string | null;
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
  listPrice?: number;
  rate?: number;
  lineTotal?: number;
}

export interface StatusEventDTO {
  id: string;
  fromStatus?: string | null;
  status: string;
  actorId: string;
  actorName?: string;
  note: string | null;
  photoData?: string | null;
  at: string;
}

export interface OrderDTO {
  id: string;
  orderNo: string | null;
  bookerId: string;
  bookerName?: string;
  dispatcherId?: string | null;
  dispatcherName?: string | null;
  status: ClientOrderStatus;
  subtotal?: number;
  grandTotal?: number;
  customerName?: string | null;
  deliveryDate?: string | null;
  paymentMethod?: PaymentMethod;
  remarks: string | null;
  deliveryAddress?: string | null;
  contactPhone?: string | null;
  deliveryNotes?: string | null;
  codAmount?: number | null;
  cancelReason?: string | null;
  failedReason?: string | null;
  deliveryPhoto?: string | null;
  version?: number;
  updatedAt?: string;
  clientCreatedAt: string;
  syncedAt: string | null;
  lines: OrderLineDTO[];
  statusEvents?: StatusEventDTO[];
}

export interface NotificationDTO {
  id: string;
  userId: string;
  title: string;
  body: string;
  url: string | null;
  orderId: string | null;
  readAt: string | null;
  createdAt: string;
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
