import { Prisma } from '@prisma/client';
import { Router } from 'express';
import {
  ALLOWED_STATUS_TRANSITIONS,
  createOrderSchema,
  formatPKR,
  isRateWithinLimit,
  roundMoney,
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
  lines: true,
  statusEvents: {
    orderBy: { at: 'asc' as const },
    include: { actor: { select: { name: true } } },
  },
};

function toOrderDTO(order: {
  id: string;
  orderNo: string | null;
  bookerId: string;
  booker?: { name: string } | null;
  status: string;
  subtotal: number;
  grandTotal: number;
  remarks: string | null;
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
}): OrderDTO {
  return {
    id: order.id,
    orderNo: order.orderNo,
    bookerId: order.bookerId,
    bookerName: order.booker?.name,
    status: order.status as ServerOrderStatus,
    subtotal: order.subtotal,
    grandTotal: order.grandTotal,
    remarks: order.remarks,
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

  res.json({ orders: orders.map(toOrderDTO), counts });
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
  res.json({ order: toOrderDTO(order) });
});

ordersRouter.post('/', requireAuth, async (req, res) => {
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
    res.status(200).json(toOrderDTO(existing));
    return;
  }

  const settings = await getSettings();
  const itemIds = [...new Set(parsed.data.lines.map((l) => l.itemId))];
  const dbItems = await prisma.item.findMany({ where: { id: { in: itemIds } } });
  const itemMap = new Map(dbItems.map((i) => [i.id, i]));

  const computedLines: Array<{
    itemId: string;
    itemName: string;
    packLabel: string;
    qty: number;
    listPrice: number;
    rate: number;
    lineTotal: number;
  }> = [];

  for (const line of parsed.data.lines) {
    const item = itemMap.get(line.itemId);
    if (!item) {
      res.status(400).json({ error: `Item ${line.itemId} not found` });
      return;
    }
    if (!item.active) {
      res.status(400).json({ error: `${item.name} is inactive and cannot be ordered` });
      return;
    }
    if (!isRateWithinLimit(line.rate, item.listPrice, settings.rateLimitDelta)) {
      res.status(400).json({
        error: `Rate for ${item.name} must stay within Rs. ${item.listPrice} ± ${settings.rateLimitDelta}`,
      });
      return;
    }
    const cleanRate = roundMoney(line.rate);
    const lineTotal = roundMoney(line.qty * cleanRate);
    computedLines.push({
      itemId: item.id,
      itemName: item.name,
      packLabel: item.packLabel,
      qty: line.qty,
      listPrice: item.listPrice,
      rate: cleanRate,
      lineTotal,
    });
  }

  const subtotal = roundMoney(computedLines.reduce((acc, l) => acc + l.lineTotal, 0));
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

ordersRouter.patch('/:id/status', requireAuth, requireRole('admin'), async (req, res) => {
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

  const updated = await prisma.$transaction(async (tx) => {
    const order = await tx.order.update({
      where: { id },
      data: { status: nextStatus },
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
    cancelled: { title: 'Order Cancelled', body: `${orderRef} cancelled` },
  };
  const msg = pushText[nextStatus];
  if (msg) {
    void notifyUser(updated.bookerId, {
      title: msg.title,
      body: msg.body,
      orderId: updated.id,
      url: `/orders/${updated.id}`,
    }).catch(() => undefined);
  }

  res.json({ order: toOrderDTO(updated) });
});
