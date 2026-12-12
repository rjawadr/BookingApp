import { Prisma } from '@prisma/client';
import { Router } from 'express';
import {
  ALLOWED_STATUS_TRANSITIONS,
  assignDispatcherSchema,
  canChangeOrderStatus,
  createOrderSchema,
  formatPKR,
  isRateWithinLimit,
  roundMoney,
  updateOrderSchema,
  updateOrderStatusSchema,
  type OrderDTO,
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

function toOrderDTO(
  order: {
    id: string;
    orderNo: string | null;
    bookerId: string;
    booker?: { name: string } | null;
    dispatcherId?: string | null;
    dispatcher?: { name: string } | null;
    status: string;
    subtotal: number;
    grandTotal: number;
    remarks: string | null;
    deliveryAddress?: string | null;
    contactPhone?: string | null;
    deliveryNotes?: string | null;
    codAmount?: number | null;
    clientCreatedAt: Date;
    syncedAt: Date;
    lines: Array<{
      id: string;
      itemId: string;
      itemName: string;
      packLabel: string;
      qty: number;
      listPrice: number;
      rate: number;
      lineTotal: number;
    }>;
    statusEvents?: Array<{
      id: string;
      status: string;
      actorId: string;
      actor?: { name: string } | null;
      note: string | null;
      at: Date;
    }>;
  },
  hidePrices = false,
): OrderDTO {
  return {
    id: order.id,
    orderNo: order.orderNo,
    bookerId: order.bookerId,
    bookerName: order.booker?.name,
    dispatcherId: order.dispatcherId ?? null,
    dispatcherName: order.dispatcher?.name ?? null,
    status: order.status as ServerOrderStatus,
    subtotal: hidePrices ? 0 : order.subtotal,
    // Dispatchers need the delivery amount (cash to collect, or the order value).
    // Only per-item prices, rates and totals stay hidden for them.
    grandTotal: order.grandTotal,
    remarks: order.remarks,
    deliveryAddress: order.deliveryAddress ?? null,
    contactPhone: order.contactPhone ?? null,
    deliveryNotes: order.deliveryNotes ?? null,
    codAmount: order.codAmount ?? null,
    clientCreatedAt: order.clientCreatedAt.toISOString(),
    syncedAt: order.syncedAt.toISOString(),
    lines: order.lines.map((l) => ({
      id: l.id,
      itemId: l.itemId,
      itemName: l.itemName,
      packLabel: l.packLabel,
      qty: l.qty,
      listPrice: hidePrices ? 0 : l.listPrice,
      rate: hidePrices ? 0 : l.rate,
      lineTotal: hidePrices ? 0 : l.lineTotal,
    })),
    statusEvents: order.statusEvents?.map((e) => ({
      id: e.id,
      status: e.status,
      actorId: e.actorId,
      actorName: e.actor?.name,
      note: e.note,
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

ordersRouter.get('/', requireAuth, async (req, res) => {
  const baseWhere: Prisma.OrderWhereInput = {};
  if (req.user!.role === 'booker') {
    baseWhere.bookerId = req.user!.id;
  } else if (req.user!.role === 'dispatcher') {
    baseWhere.dispatcherId = req.user!.id;
  } else if (typeof req.query.bookerId === 'string' && req.query.bookerId) {
    baseWhere.bookerId = req.query.bookerId;
  }

  const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
  if (search) {
    baseWhere.OR = [
      { orderNo: { contains: search } },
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
  if (typeof req.query.status === 'string' && req.query.status) {
    where.status = req.query.status;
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

  res.json({ orders: orders.map((order) => toOrderDTO(order, req.user!.role === 'dispatcher')), counts });
});

ordersRouter.get('/:id', requireAuth, async (req, res) => {
  const order = await prisma.order.findUnique({
    where: { id: String(req.params.id) },
    include: orderInclude,
  });
  if (!order) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }
  if (req.user!.role === 'booker' && order.bookerId !== req.user!.id) {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }
  if (req.user!.role === 'dispatcher' && order.dispatcherId !== req.user!.id) {
    res.status(403).json({ error: 'This order is not assigned to you' });
    return;
  }
  res.json({ order: toOrderDTO(order, req.user!.role === 'dispatcher') });
});

ordersRouter.post('/', requireAuth, async (req, res) => {
  const parsed = createOrderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid order payload' });
    return;
  }
  if (req.user!.role === 'dispatcher') {
    res.status(403).json({ error: 'Dispatchers cannot create orders' });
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
    res.status(200).json(toOrderDTO(existing));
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
            remarks: parsed.data.remarks,
            deliveryAddress: parsed.data.deliveryAddress,
            contactPhone: parsed.data.contactPhone,
            deliveryNotes: parsed.data.deliveryNotes,
            clientCreatedAt: new Date(parsed.data.clientCreatedAt),
            lines: { create: computedLines },
            statusEvents: {
              create: {
                status: 'submitted',
                actorId: req.user!.id,
                note: 'Order submitted',
              },
            },
          },
          include: orderInclude,
        });
      });

      void notifyAdmins({
        title: 'New Order Submitted',
        body: `${req.user!.name} submitted ${formatPKR(grandTotal)}`,
        orderId: created.id,
        url: '/admin/orders',
      }).catch(() => undefined);

      res.status(201).json(toOrderDTO(created));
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

  const existing = await prisma.order.findUnique({ where: { id } });
  if (!existing) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }

  const currentStatus = existing.status as ServerOrderStatus;
  const nextStatus = parsed.data.status;
  if (!ALLOWED_STATUS_TRANSITIONS[currentStatus]?.includes(nextStatus)) {
    res.status(400).json({
      error: `Cannot transition order from ${currentStatus} to ${nextStatus}`,
    });
    return;
  }

  const assigned = existing.dispatcherId === req.user!.id;
  if (!canChangeOrderStatus(req.user!.role, currentStatus, nextStatus, assigned)) {
    res.status(403).json({ error: 'You are not allowed to make this status change' });
    return;
  }

  if (nextStatus === 'failed_delivery' && !parsed.data.note?.trim()) {
    res.status(400).json({ error: 'Please write the reason the delivery failed' });
    return;
  }

  const updated = await prisma.$transaction(async (tx) => {
    const order = await tx.order.update({
      where: { id },
      data: {
        status: nextStatus,
        ...(nextStatus === 'delivered' ? { codAmount: null } : {}),
      },
      include: orderInclude,
    });
    await tx.statusEvent.create({
      data: {
        orderId: id,
        status: nextStatus,
        actorId: req.user!.id,
        note: parsed.data.note || null,
      },
    });
    return tx.order.findUniqueOrThrow({ where: { id: order.id }, include: orderInclude });
  });

  await writeAuditLog({
    actorId: req.user!.id,
    action: 'ORDER_STATUS_CHANGED',
    entity: 'Order',
    entityId: id,
    diff: { from: currentStatus, to: nextStatus, note: parsed.data.note || null },
  });

  const orderRef = updated.orderNo ?? updated.id.slice(0, 8);
  const pushText: Record<ServerOrderStatus, { title: string; body: string } | null> = {
    submitted: null,
    confirmed: { title: 'Order Confirmed', body: `${orderRef} confirmed` },
    dispatched: { title: 'Order Dispatched', body: 'Your order is on the way' },
    delivered: { title: 'Order Delivered', body: `${orderRef} delivered` },
    failed_delivery: null,
    cancelled: { title: 'Order Cancelled', body: `${orderRef} cancelled` },
  };

  if (nextStatus === 'failed_delivery') {
    void notifyAdmins({
      title: 'Delivery Failed',
      body: `${orderRef} was not delivered. Decide whether to reschedule or cancel.`,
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

  res.json({ order: toOrderDTO(updated, req.user!.role === 'dispatcher') });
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
  if (existing.status === 'delivered' || existing.status === 'cancelled') {
    res.status(400).json({ error: 'This order is already closed' });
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
  }

  const updated = await prisma.order.update({
    where: { id },
    data: { dispatcherId: dispatcher?.id ?? null },
    include: orderInclude,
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

  if (dispatcher) {
    void notifyUser(dispatcher.id, {
      title: 'New Delivery Assigned',
      body: `${updated.orderNo ?? 'Order'} is ready for you`,
      orderId: updated.id,
      url: `/dispatch/orders/${updated.id}`,
    }).catch(() => undefined);
  }

  res.json({ order: toOrderDTO(updated) });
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
  if (role === 'admin' && (existing.status === 'delivered' || existing.status === 'cancelled')) {
    res.status(400).json({ error: 'This order is already closed' });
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

  const updated = await prisma.$transaction(async (tx) => {
    if (computedLines) {
      await tx.orderLine.deleteMany({ where: { orderId: id } });
      await tx.orderLine.createMany({ data: computedLines.map((line) => ({ ...line, orderId: id })) });
    }
    return tx.order.update({
      where: { id },
      data: {
        ...(parsed.data.remarks !== undefined ? { remarks: parsed.data.remarks } : {}),
        ...(parsed.data.deliveryAddress !== undefined ? { deliveryAddress: parsed.data.deliveryAddress } : {}),
        ...(parsed.data.contactPhone !== undefined ? { contactPhone: parsed.data.contactPhone } : {}),
        ...(parsed.data.deliveryNotes !== undefined ? { deliveryNotes: parsed.data.deliveryNotes } : {}),
        ...(parsed.data.codAmount !== undefined ? { codAmount: parsed.data.codAmount } : {}),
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
        remarks: existing.remarks,
        deliveryAddress: existing.deliveryAddress,
        contactPhone: existing.contactPhone,
        deliveryNotes: existing.deliveryNotes,
        codAmount: existing.codAmount,
        grandTotal: existing.grandTotal,
      },
      after: {
        remarks: updated.remarks,
        deliveryAddress: updated.deliveryAddress,
        contactPhone: updated.contactPhone,
        deliveryNotes: updated.deliveryNotes,
        codAmount: updated.codAmount,
        grandTotal: updated.grandTotal,
      },
    },
  });

  res.json({ order: toOrderDTO(updated) });
});
