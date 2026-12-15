import { Prisma } from '@prisma/client';
import { Router } from 'express';
import { auditChanges, summarizeAudit } from '../../../shared/audit.ts';
import { cashAtDelivery } from '../../../shared/collections.ts';
import {
  ALLOWED_STATUS_TRANSITIONS,
  assignDispatcherSchema,
  canChangeOrderStatus,
  createOrderSchema,
  formatPKR,
  hasPermission,
  isRateWithinLimit,
  roundMoney,
  updateOrderSchema,
  updateOrderStatusSchema,
  type OrderDTO,
  type PaymentMethod,
  type ServerOrderStatus,
} from '../../../shared/contracts.ts';
import { writeAuditLog } from '../../lib/audit.ts';
import { requireAuth, requireRole } from '../../lib/auth.ts';
import { prisma } from '../../lib/prisma.ts';
import { getSettings } from '../../lib/settings.ts';
import { notifyAdmins, notifyUser } from '../push/push.service.ts';

export const ordersRouter = Router();

const orderInclude = {
  booker: { select: { id: true, name: true, username: true } },
  dispatcher: { select: { id: true, name: true, username: true } },
  lines: true,
  statusEvents: {
    orderBy: { at: 'asc' as const },
    include: { actor: { select: { name: true } } },
  },
};

// Explicit dispatcher select: the database never loads per-item price columns
// (subtotal, listPrice, rate, lineTotal). Only the order grand total is loaded,
// so the dispatcher can see the delivery amount when there is no cash to collect.
const dispatcherOrderSelect = {
  id: true,
  orderNo: true,
  bookerId: true,
  booker: { select: { id: true, name: true, username: true } },
  dispatcherId: true,
  dispatcher: { select: { id: true, name: true, username: true } },
  status: true,
  grandTotal: true,
  customerName: true,
  deliveryDate: true,
  paymentMethod: true,
  remarks: true,
  deliveryAddress: true,
  contactPhone: true,
  deliveryNotes: true,
  codAmount: true,
  cancelReason: true,
  failedReason: true,
  deliveryPhoto: true,
  version: true,
  updatedAt: true,
  clientCreatedAt: true,
  syncedAt: true,
  lines: {
    select: {
      id: true,
      itemId: true,
      itemName: true,
      packLabel: true,
      qty: true,
    },
  },
  statusEvents: {
    orderBy: { at: 'asc' as const },
    select: {
      id: true,
      fromStatus: true,
      status: true,
      actorId: true,
      note: true,
      photoData: true,
      at: true,
      actor: { select: { name: true } },
    },
  },
} satisfies Prisma.OrderSelect;

type FullOrderRecord = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;
type DispatcherOrderRecord = Prisma.OrderGetPayload<{ select: typeof dispatcherOrderSelect }>;

function toFullOrderDTO(order: FullOrderRecord): OrderDTO {
  return {
    id: order.id,
    orderNo: order.orderNo,
    bookerId: order.bookerId,
    bookerName: order.booker?.name,
    dispatcherId: order.dispatcherId ?? null,
    dispatcherName: order.dispatcher?.name ?? null,
    status: order.status as ServerOrderStatus,
    subtotal: order.subtotal,
    grandTotal: order.grandTotal,
    customerName: order.customerName ?? null,
    deliveryDate: order.deliveryDate ? order.deliveryDate.toISOString() : null,
    paymentMethod: (order.paymentMethod as PaymentMethod) || 'cash_on_delivery',
    remarks: order.remarks,
    deliveryAddress: order.deliveryAddress ?? null,
    contactPhone: order.contactPhone ?? null,
    deliveryNotes: order.deliveryNotes ?? null,
    codAmount: order.codAmount ?? null,
    cancelReason: order.cancelReason ?? null,
    failedReason: order.failedReason ?? null,
    deliveryPhoto: order.deliveryPhoto ?? null,
    version: order.version,
    updatedAt: order.updatedAt.toISOString(),
    clientCreatedAt: order.clientCreatedAt.toISOString(),
    syncedAt: order.syncedAt.toISOString(),
    lines: order.lines.map((l) => ({
      id: l.id,
      itemId: l.itemId,
      itemName: l.itemName,
      packLabel: l.packLabel,
      qty: l.qty,
      listPrice: l.listPrice,
      rate: l.rate,
      lineTotal: l.lineTotal,
    })),
    statusEvents: order.statusEvents.map((e) => ({
      id: e.id,
      fromStatus: e.fromStatus ?? null,
      status: e.status,
      actorId: e.actorId,
      actorName: e.actor?.name,
      note: e.note,
      photoData: e.photoData ?? null,
      at: e.at.toISOString(),
    })),
  };
}

function toDispatcherOrderDTO(order: DispatcherOrderRecord): OrderDTO {
  const paymentMethod = (order.paymentMethod as PaymentMethod) || 'cash_on_delivery';
  return {
    id: order.id,
    orderNo: order.orderNo,
    bookerId: order.bookerId,
    bookerName: order.booker?.name,
    dispatcherId: order.dispatcherId ?? null,
    dispatcherName: order.dispatcher?.name ?? null,
    status: order.status as ServerOrderStatus,
    // Delivery amount fallback: cash to collect when set, otherwise the order total.
    grandTotal: order.grandTotal,
    customerName: order.customerName ?? null,
    deliveryDate: order.deliveryDate ? order.deliveryDate.toISOString() : null,
    paymentMethod,
    remarks: order.remarks,
    deliveryAddress: order.deliveryAddress ?? null,
    contactPhone: order.contactPhone ?? null,
    deliveryNotes: order.deliveryNotes ?? null,
    // COD collect amount only when cash_on_delivery; zero/null for prepaid.
    // Per-item prices and subtotal are never exposed.
    codAmount: paymentMethod === 'cash_on_delivery' ? (order.codAmount ?? null) : null,
    cancelReason: order.cancelReason ?? null,
    failedReason: order.failedReason ?? null,
    deliveryPhoto: order.deliveryPhoto ?? null,
    version: order.version,
    updatedAt: order.updatedAt.toISOString(),
    clientCreatedAt: order.clientCreatedAt.toISOString(),
    syncedAt: order.syncedAt.toISOString(),
    lines: order.lines.map((l) => ({
      id: l.id,
      itemId: l.itemId,
      itemName: l.itemName,
      packLabel: l.packLabel,
      qty: l.qty,
    })),
    statusEvents: order.statusEvents.map((e) => ({
      id: e.id,
      fromStatus: e.fromStatus ?? null,
      status: e.status,
      actorId: e.actorId,
      actorName: e.actor?.name,
      note: e.note,
      photoData: e.photoData ?? null,
      at: e.at.toISOString(),
    })),
  };
}

interface ComputedLine {
  itemId: string;
  itemName: string;
  packLabel: string;
  qty: number;
  listPrice: number;
  rate: number;
  lineTotal: number;
}

async function computeLines(
  input: Array<{ itemId: string; qty: number; rate: number }>,
): Promise<{ ok: true; lines: ComputedLine[]; subtotal: number } | { ok: false; error: string }> {
  const settings = await getSettings();
  const itemIds = [...new Set(input.map((l) => l.itemId))];
  const dbItems = await prisma.item.findMany({ where: { id: { in: itemIds } } });
  const itemMap = new Map(dbItems.map((i) => [i.id, i]));
  const lines: ComputedLine[] = [];

  for (const line of input) {
    const item = itemMap.get(line.itemId);
    if (!item) return { ok: false, error: `Item ${line.itemId} not found` };
    if (!item.active) return { ok: false, error: `${item.name} is inactive and cannot be ordered` };
    if (!isRateWithinLimit(line.rate, item.listPrice, settings.rateLimitDelta)) {
      return {
        ok: false,
        error: `Rate for ${item.name} must stay within Rs. ${item.listPrice} ± ${settings.rateLimitDelta}`,
      };
    }
    const cleanRate = roundMoney(line.rate);
    lines.push({
      itemId: item.id,
      itemName: item.name,
      packLabel: item.packLabel,
      qty: line.qty,
      listPrice: item.listPrice,
      rate: cleanRate,
      lineTotal: roundMoney(line.qty * cleanRate),
    });
  }

  return { ok: true, lines, subtotal: roundMoney(lines.reduce((acc, l) => acc + l.lineTotal, 0)) };
}

function formatDateStamp(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

function sortDispatchOrders(orders: DispatcherOrderRecord[]): DispatcherOrderRecord[] {
  return [...orders].sort((a, b) => {
    const aDue = a.deliveryDate ? a.deliveryDate.getTime() : null;
    const bDue = b.deliveryDate ? b.deliveryDate.getTime() : null;
    if (aDue !== null && bDue !== null && aDue !== bDue) return aDue - bDue;
    if (aDue !== null && bDue === null) return -1;
    if (aDue === null && bDue !== null) return 1;
    return b.clientCreatedAt.getTime() - a.clientCreatedAt.getTime();
  });
}

ordersRouter.get('/', requireAuth, async (req, res) => {
  const role = req.user!.role;
  const baseWhere: Prisma.OrderWhereInput = {};

  if (role === 'booker') {
    baseWhere.bookerId = req.user!.id;
  } else if (role === 'dispatcher') {
    baseWhere.dispatcherId = req.user!.id;
    baseWhere.status = { in: ['dispatched', 'failed_delivery', 'delivered'] };
  } else {
    if (typeof req.query.bookerId === 'string' && req.query.bookerId) {
      baseWhere.bookerId = req.query.bookerId;
    }
    if (typeof req.query.dispatcherId === 'string' && req.query.dispatcherId) {
      if (req.query.dispatcherId === 'unassigned') {
        baseWhere.dispatcherId = null;
      } else {
        baseWhere.dispatcherId = req.query.dispatcherId;
      }
    }
  }

  const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
  if (search) {
    baseWhere.OR = [
      { orderNo: { contains: search } },
      { customerName: { contains: search } },
      { remarks: { contains: search } },
      { booker: { name: { contains: search } } },
      { booker: { username: { contains: search } } },
      { lines: { some: { itemName: { contains: search } } } },
    ];
  }

  const from = typeof req.query.from === 'string' && req.query.from ? new Date(req.query.from) : null;
  const to = typeof req.query.to === 'string' && req.query.to ? new Date(req.query.to) : null;
  if (from || to) {
    baseWhere.clientCreatedAt = {
      ...(from && !Number.isNaN(from.valueOf()) ? { gte: from } : {}),
      ...(to && !Number.isNaN(to.valueOf()) ? { lte: new Date(to.getTime() + 86_399_999) } : {}),
    };
  }

  const where: Prisma.OrderWhereInput = { ...baseWhere };
  const requestedStatus = typeof req.query.status === 'string' ? req.query.status : '';
  if (requestedStatus) {
    if (role === 'dispatcher') {
      where.status = ['dispatched', 'failed_delivery', 'delivered'].includes(requestedStatus)
        ? requestedStatus
        : '__none__';
    } else {
      where.status = requestedStatus;
    }
  }

  if (role === 'dispatcher') {
    const [orders, groupedCounts] = await Promise.all([
      prisma.order.findMany({
        where,
        select: dispatcherOrderSelect,
        orderBy: [{ deliveryDate: 'asc' }, { clientCreatedAt: 'desc' }],
        take: 300,
      }),
      prisma.order.groupBy({
        by: ['status'],
        where: baseWhere,
        _count: { _all: true },
      }),
    ]);

    const counts: Record<string, number> = {};
    for (const row of groupedCounts) {
      counts[row.status] = row._count._all;
    }

    res.json({ orders: sortDispatchOrders(orders).map(toDispatcherOrderDTO), counts });
    return;
  }

  const [orders, groupedCounts] = await Promise.all([
    prisma.order.findMany({
      where,
      include: orderInclude,
      orderBy: { clientCreatedAt: 'desc' },
      take: 300,
    }),
    prisma.order.groupBy({
      by: ['status'],
      where: baseWhere,
      _count: { _all: true },
    }),
  ]);

  const counts: Record<string, number> = {};
  for (const row of groupedCounts) {
    counts[row.status] = row._count._all;
  }

  res.json({ orders: orders.map(toFullOrderDTO), counts });
});

ordersRouter.get('/:id/audit', requireAuth, requireRole('admin'), async (req, res) => {
  const id = String(req.params.id);
  const existing = await prisma.order.findUnique({ where: { id }, select: { id: true } });
  if (!existing) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }

  const logs = await prisma.auditLog.findMany({
    where: { entity: 'Order', entityId: id },
    orderBy: { at: 'desc' },
    take: 100,
    include: { actor: { select: { name: true, username: true } } },
  });

  res.json({
    logs: logs.map((l) => ({
      id: l.id,
      actorName: l.actor.name,
      actorUsername: l.actor.username,
      action: l.action,
      entity: l.entity,
      entityId: l.entityId,
      diff: l.diff,
      summary: summarizeAudit(l.action, l.diff),
      changes: auditChanges(l.action, l.diff),
      at: l.at.toISOString(),
    })),
  });
});

ordersRouter.get('/:id', requireAuth, async (req, res) => {
  const id = String(req.params.id);
  const role = req.user!.role;

  if (role === 'dispatcher') {
    const order = await prisma.order.findUnique({
      where: { id },
      select: dispatcherOrderSelect,
    });
    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    if (
      order.dispatcherId !== req.user!.id ||
      !['dispatched', 'failed_delivery', 'delivered'].includes(order.status)
    ) {
      res.status(403).json({ error: 'This order is not assigned to you' });
      return;
    }
    res.json({ order: toDispatcherOrderDTO(order) });
    return;
  }

  const order = await prisma.order.findUnique({
    where: { id },
    include: orderInclude,
  });
  if (!order) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }
  if (role === 'booker' && order.bookerId !== req.user!.id) {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }
  res.json({ order: toFullOrderDTO(order) });
});

ordersRouter.post('/', requireAuth, async (req, res) => {
  if (!hasPermission(req.user!.role, 'order:create')) {
    res.status(403).json({ error: 'Dispatchers cannot create orders' });
    return;
  }

  const parsed = createOrderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid order payload' });
    return;
  }

  const idempotencyHeader = req.get('Idempotency-Key');
  if (idempotencyHeader && idempotencyHeader !== parsed.data.id) {
    res.status(400).json({ error: 'Idempotency-Key header does not match order id' });
    return;
  }

  const existing = await prisma.order.findUnique({
    where: { id: parsed.data.id },
    include: orderInclude,
  });
  if (existing) {
    if (existing.bookerId !== req.user!.id && req.user!.role !== 'admin') {
      res.status(403).json({ error: 'Order id belongs to another booker' });
      return;
    }
    res.status(200).json(toFullOrderDTO(existing));
    return;
  }

  const settings = await getSettings();
  const computed = await computeLines(parsed.data.lines);
  if (!computed.ok) {
    res.status(400).json({ error: computed.error });
    return;
  }

  const computedLines = computed.lines;
  const subtotal = computed.subtotal;
  const grandTotal = subtotal;
  const paymentMethod = parsed.data.paymentMethod ?? 'cash_on_delivery';
  const codAmount = paymentMethod === 'cash_on_delivery' ? grandTotal : null;
  const dateStamp = formatDateStamp(new Date());
  const prefix = `${settings.orderPrefix}-${dateStamp}-`;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const created = await prisma.$transaction(async (tx) => {
        const latest = await tx.order.findFirst({
          where: { orderNo: { startsWith: prefix } },
          orderBy: { orderNo: 'desc' },
          select: { orderNo: true },
        });
        const prevSeq = latest?.orderNo ? Number(latest.orderNo.slice(prefix.length)) || 0 : 0;
        const orderNo = `${prefix}${String(prevSeq + 1).padStart(3, '0')}`;

        return tx.order.create({
          data: {
            id: parsed.data.id,
            orderNo,
            bookerId: req.user!.id,
            status: 'submitted',
            subtotal,
            grandTotal,
            customerName: parsed.data.customerName ?? null,
            deliveryDate: parsed.data.deliveryDate ? new Date(parsed.data.deliveryDate) : null,
            paymentMethod,
            codAmount,
            remarks: parsed.data.remarks ?? null,
            deliveryAddress: parsed.data.deliveryAddress ?? null,
            contactPhone: parsed.data.contactPhone ?? null,
            deliveryNotes: parsed.data.deliveryNotes ?? null,
            clientCreatedAt: new Date(parsed.data.clientCreatedAt),
            lines: { create: computedLines },
            statusEvents: {
              create: {
                fromStatus: null,
                status: 'submitted',
                actorId: req.user!.id,
                note: 'Order submitted',
              },
            },
          },
          include: orderInclude,
        });
      });

      await writeAuditLog({
        actorId: req.user!.id,
        action: 'ORDER_CREATED',
        entity: 'Order',
        entityId: created.id,
        diff: {
          orderNo: created.orderNo,
          customerName: created.customerName,
          paymentMethod: created.paymentMethod,
          grandTotal: created.grandTotal,
        },
      });

      void notifyAdmins({
        title: 'New Order Submitted',
        body: `${req.user!.name} submitted ${created.orderNo ?? 'an order'} (${formatPKR(grandTotal)})`,
        orderId: created.id,
        url: `/admin/orders/${created.id}`,
      }).catch(() => undefined);

      res.status(201).json(toFullOrderDTO(created));
      return;
    } catch (err: unknown) {
      if (typeof err === 'object' && err && 'code' in err && err.code === 'P2002' && attempt < 2) {
        continue;
      }
      throw err;
    }
  }
});

ordersRouter.patch('/:id/status', requireAuth, async (req, res) => {
  const id = String(req.params.id);
  const parsed = updateOrderStatusSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid status update' });
    return;
  }

  const existing = await prisma.order.findUnique({ where: { id }, include: orderInclude });
  if (!existing) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }

  if (parsed.data.expectedVersion !== undefined && existing.version !== parsed.data.expectedVersion) {
    res.status(409).json({
      error: 'Concurrency conflict: this order was updated by someone else. Refresh to see the latest state.',
      currentOrder: req.user!.role === 'dispatcher' ? toDispatcherOrderDTO(existing) : toFullOrderDTO(existing),
    });
    return;
  }

  const currentStatus = existing.status as ServerOrderStatus;
  const nextStatus = parsed.data.status;
  const assigned = existing.dispatcherId === req.user!.id;
  const isOwner = existing.bookerId === req.user!.id;

  if (!ALLOWED_STATUS_TRANSITIONS[currentStatus]?.includes(nextStatus)) {
    res.status(409).json({
      error: `Cannot transition order from ${currentStatus} to ${nextStatus}`,
    });
    return;
  }

  if (!canChangeOrderStatus(req.user!.role, currentStatus, nextStatus, assigned, isOwner)) {
    res.status(403).json({ error: 'You are not allowed to make this status change' });
    return;
  }

  if (nextStatus === 'dispatched' && !existing.dispatcherId) {
    res.status(400).json({ error: 'Assign a dispatcher before dispatching this order' });
    return;
  }

  const trimmedNote = parsed.data.note?.trim() ?? '';
  if (nextStatus === 'failed_delivery' && !trimmedNote) {
    res.status(400).json({ error: 'Please write the reason the delivery failed' });
    return;
  }
  if (nextStatus === 'cancelled' && !trimmedNote) {
    res.status(400).json({ error: 'Please provide a reason for cancelling this order' });
    return;
  }

  const deliveryPhoto = nextStatus === 'delivered' ? parsed.data.deliveryPhoto ?? null : null;

  const updated = await prisma.$transaction(async (tx) => {
    await tx.order.update({
      where: { id },
      data: {
        status: nextStatus,
        version: { increment: 1 },
        ...(nextStatus === 'cancelled' ? { cancelReason: trimmedNote } : {}),
        ...(nextStatus === 'failed_delivery' ? { failedReason: trimmedNote } : {}),
        ...(nextStatus === 'delivered' ? { collectedAmount: cashAtDelivery(existing), codAmount: null, deliveryPhoto } : {}),
      },
    });
    await tx.statusEvent.create({
      data: {
        orderId: id,
        fromStatus: currentStatus,
        status: nextStatus,
        actorId: req.user!.id,
        note: trimmedNote || null,
        photoData: deliveryPhoto,
      },
    });
    return tx.order.findUniqueOrThrow({ where: { id }, include: orderInclude });
  });

  await writeAuditLog({
    actorId: req.user!.id,
    action: 'ORDER_STATUS_CHANGED',
    entity: 'Order',
    entityId: id,
    diff: { from: currentStatus, to: nextStatus, note: trimmedNote || null },
  });

  const orderRef = updated.orderNo ?? updated.id.slice(0, 8);
  const pushText: Record<ServerOrderStatus, { title: string; body: string } | null> = {
    submitted: null,
    confirmed: { title: 'Order Confirmed', body: `${orderRef} confirmed by the office` },
    dispatched: { title: 'Order Dispatched', body: `${orderRef} is out for delivery` },
    delivered: { title: 'Order Delivered', body: `${orderRef} was delivered` },
    failed_delivery: {
      title: 'Delivery Failed',
      body: `${orderRef} delivery failed: ${trimmedNote}`,
    },
    cancelled: { title: 'Order Cancelled', body: `${orderRef} cancelled: ${trimmedNote}` },
  };

  if (nextStatus === 'failed_delivery') {
    void notifyAdmins({
      title: 'Delivery Failed',
      body: `${orderRef} was not delivered (${trimmedNote}). Reschedule or cancel.`,
      orderId: updated.id,
      url: `/admin/orders/${updated.id}`,
    }).catch(() => undefined);

    void notifyUser(updated.bookerId, {
      title: 'Delivery Failed',
      body: `${orderRef} delivery failed: ${trimmedNote}`,
      orderId: updated.id,
      url: `/orders/${updated.id}`,
    }).catch(() => undefined);
  } else if (nextStatus === 'cancelled' && req.user!.id === updated.bookerId) {
    void notifyAdmins({
      title: 'Order Cancelled by Booker',
      body: `${req.user!.name} cancelled ${orderRef}: ${trimmedNote}`,
      orderId: updated.id,
      url: `/admin/orders/${updated.id}`,
    }).catch(() => undefined);
  } else {
    const msg = pushText[nextStatus];
    if (msg) {
      void notifyUser(updated.bookerId, {
        title: msg.title,
        body: msg.body,
        orderId: updated.id,
        url: `/orders/${updated.id}`,
      }).catch(() => undefined);
    }
  }

  res.json({
    order: req.user!.role === 'dispatcher' ? toDispatcherOrderDTO(updated) : toFullOrderDTO(updated),
  });
});

ordersRouter.patch('/:id/assign', requireAuth, requireRole('admin'), async (req, res) => {
  const id = String(req.params.id);
  const parsed = assignDispatcherSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid dispatcher' });
    return;
  }

  const existing = await prisma.order.findUnique({ where: { id }, include: orderInclude });
  if (!existing) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }
  if (parsed.data.expectedVersion !== undefined && existing.version !== parsed.data.expectedVersion) {
    res.status(409).json({
      error: 'Concurrency conflict: this order was updated by someone else. Refresh before assigning.',
      currentOrder: toFullOrderDTO(existing),
    });
    return;
  }
  if (existing.status === 'delivered' || existing.status === 'cancelled') {
    res.status(409).json({ error: 'This order is already closed' });
    return;
  }
  if (existing.status === 'submitted') {
    res.status(409).json({ error: 'Confirm the order before assigning a dispatcher' });
    return;
  }

  let dispatcher: { id: string; name: string } | null = null;
  if (parsed.data.dispatcherId) {
    const found = await prisma.user.findUnique({ where: { id: parsed.data.dispatcherId } });
    if (!found || found.role !== 'dispatcher' || !found.active) {
      res.status(400).json({ error: 'Choose an active dispatcher' });
      return;
    }
    dispatcher = { id: found.id, name: found.name };
  } else if (existing.status === 'dispatched' || existing.status === 'failed_delivery') {
    res.status(400).json({ error: 'Select a dispatcher for a dispatched order' });
    return;
  }

  const shouldMoveToDispatched =
    dispatcher !== null && (existing.status === 'confirmed' || existing.status === 'failed_delivery');
  const nextStatus = shouldMoveToDispatched ? 'dispatched' : (existing.status as ServerOrderStatus);

  const updated = await prisma.$transaction(async (tx) => {
    await tx.order.update({
      where: { id },
      data: {
        dispatcherId: dispatcher?.id ?? null,
        status: nextStatus,
        version: { increment: 1 },
      },
    });
    if (shouldMoveToDispatched) {
      await tx.statusEvent.create({
        data: {
          orderId: id,
          fromStatus: existing.status,
          status: 'dispatched',
          actorId: req.user!.id,
          note: dispatcher ? `Assigned to ${dispatcher.name}` : null,
        },
      });
    }
    return tx.order.findUniqueOrThrow({ where: { id }, include: orderInclude });
  });

  await writeAuditLog({
    actorId: req.user!.id,
    action: 'ORDER_DISPATCHER_ASSIGNED',
    entity: 'Order',
    entityId: id,
    diff: {
      before: { dispatcherId: existing.dispatcherId, dispatcherName: existing.dispatcher?.name ?? null },
      after: { dispatcherId: updated.dispatcherId, dispatcherName: updated.dispatcher?.name ?? null },
    },
  });

  if (shouldMoveToDispatched) {
    await writeAuditLog({
      actorId: req.user!.id,
      action: 'ORDER_STATUS_CHANGED',
      entity: 'Order',
      entityId: id,
      diff: {
        from: existing.status,
        to: 'dispatched',
        note: dispatcher ? `Assigned to ${dispatcher.name}` : null,
      },
    });
  }

  const orderRef = updated.orderNo ?? updated.id.slice(0, 8);
  if (dispatcher) {
    void notifyUser(dispatcher.id, {
      title: 'New Delivery Assigned',
      body: `${orderRef} has been assigned to you`,
      orderId: updated.id,
      url: `/dispatch/orders/${updated.id}`,
    }).catch(() => undefined);
  }
  if (shouldMoveToDispatched) {
    void notifyUser(updated.bookerId, {
      title: 'Order Dispatched',
      body: `${orderRef} assigned to ${dispatcher?.name ?? 'dispatcher'} and out for delivery`,
      orderId: updated.id,
      url: `/orders/${updated.id}`,
    }).catch(() => undefined);
  }

  res.json({ order: toFullOrderDTO(updated) });
});

ordersRouter.patch('/:id', requireAuth, async (req, res) => {
  const id = String(req.params.id);
  const parsed = updateOrderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid order update' });
    return;
  }

  const existing = await prisma.order.findUnique({ where: { id }, include: orderInclude });
  if (!existing) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }

  const role = req.user!.role;
  if (role === 'dispatcher') {
    res.status(403).json({ error: 'Dispatchers cannot edit orders' });
    return;
  }
  if (role === 'booker' && (existing.bookerId !== req.user!.id || existing.status !== 'submitted')) {
    res.status(403).json({ error: 'You can only edit your own order before the office confirms it' });
    return;
  }
  if (existing.status === 'delivered' || existing.status === 'cancelled') {
    res.status(409).json({ error: 'This order is already closed' });
    return;
  }
  if (
    (parsed.data.expectedVersion !== undefined && existing.version !== parsed.data.expectedVersion) ||
    (parsed.data.expectedUpdatedAt !== undefined &&
      existing.updatedAt.toISOString() !== parsed.data.expectedUpdatedAt)
  ) {
    res.status(409).json({
      error: 'Concurrency conflict: this order was modified by someone else. Refresh to see the latest changes.',
      currentOrder: toFullOrderDTO(existing),
    });
    return;
  }
  if (parsed.data.codAmount !== undefined && role !== 'admin') {
    res.status(403).json({ error: 'Only the office can set the cash amount' });
    return;
  }
  if (parsed.data.lines && existing.status !== 'submitted' && existing.status !== 'confirmed') {
    res.status(400).json({ error: 'Items cannot be changed after the order is dispatched' });
    return;
  }

  let computedLines: ComputedLine[] | null = null;
  let newSubtotal: number | null = null;
  if (parsed.data.lines) {
    const computed = await computeLines(parsed.data.lines);
    if (!computed.ok) {
      res.status(400).json({ error: computed.error });
      return;
    }
    computedLines = computed.lines;
    newSubtotal = computed.subtotal;
  }

  const nextPaymentMethod = parsed.data.paymentMethod ?? (existing.paymentMethod as PaymentMethod);
  const nextGrandTotal = newSubtotal ?? existing.grandTotal;
  let nextCodAmount = parsed.data.codAmount;
  if (nextCodAmount === undefined) {
    if (parsed.data.paymentMethod === 'prepaid') {
      nextCodAmount = null;
    } else if (
      nextPaymentMethod === 'cash_on_delivery' &&
      (parsed.data.paymentMethod === 'cash_on_delivery' || newSubtotal !== null)
    ) {
      nextCodAmount = nextGrandTotal;
    }
  }

  const updated = await prisma.$transaction(async (tx) => {
    if (computedLines) {
      await tx.orderLine.deleteMany({ where: { orderId: id } });
      await tx.orderLine.createMany({ data: computedLines.map((line) => ({ ...line, orderId: id })) });
    }
    return tx.order.update({
      where: { id },
      data: {
        version: { increment: 1 },
        ...(parsed.data.customerName !== undefined ? { customerName: parsed.data.customerName } : {}),
        ...(parsed.data.deliveryDate !== undefined
          ? { deliveryDate: parsed.data.deliveryDate ? new Date(parsed.data.deliveryDate) : null }
          : {}),
        ...(parsed.data.paymentMethod !== undefined ? { paymentMethod: parsed.data.paymentMethod } : {}),
        ...(parsed.data.remarks !== undefined ? { remarks: parsed.data.remarks } : {}),
        ...(parsed.data.deliveryAddress !== undefined ? { deliveryAddress: parsed.data.deliveryAddress } : {}),
        ...(parsed.data.contactPhone !== undefined ? { contactPhone: parsed.data.contactPhone } : {}),
        ...(parsed.data.deliveryNotes !== undefined ? { deliveryNotes: parsed.data.deliveryNotes } : {}),
        ...(nextCodAmount !== undefined ? { codAmount: nextCodAmount } : {}),
        ...(newSubtotal !== null ? { subtotal: newSubtotal, grandTotal: newSubtotal } : {}),
      },
      include: orderInclude,
    });
  });

  await writeAuditLog({
    actorId: req.user!.id,
    action: 'ORDER_UPDATED',
    entity: 'Order',
    entityId: id,
    diff: {
      before: {
        customerName: existing.customerName,
        deliveryDate: existing.deliveryDate ? existing.deliveryDate.toISOString() : null,
        paymentMethod: existing.paymentMethod,
        remarks: existing.remarks,
        deliveryAddress: existing.deliveryAddress,
        contactPhone: existing.contactPhone,
        deliveryNotes: existing.deliveryNotes,
        codAmount: existing.codAmount,
        grandTotal: existing.grandTotal,
      },
      after: {
        customerName: updated.customerName,
        deliveryDate: updated.deliveryDate ? updated.deliveryDate.toISOString() : null,
        paymentMethod: updated.paymentMethod,
        remarks: updated.remarks,
        deliveryAddress: updated.deliveryAddress,
        contactPhone: updated.contactPhone,
        deliveryNotes: updated.deliveryNotes,
        codAmount: updated.codAmount,
        grandTotal: updated.grandTotal,
      },
    },
  });

  res.json({ order: toFullOrderDTO(updated) });
});
