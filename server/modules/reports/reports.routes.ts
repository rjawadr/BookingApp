import { Router } from 'express';
import { cashAtDelivery, collectedCash, type DispatcherCollectionsDTO } from '../../../shared/collections.ts';
import { roundMoney } from '../../../shared/contracts.ts';
import { requireAuth, requireRole } from '../../lib/auth.ts';
import { prisma } from '../../lib/prisma.ts';

export const reportsRouter = Router();

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function dayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

reportsRouter.get('/booker', requireAuth, requireRole('booker', 'admin'), async (req, res) => {
  const targetBookerId =
    req.user!.role === 'admin' && typeof req.query.bookerId === 'string' && req.query.bookerId
      ? req.query.bookerId
      : req.user!.id;

  const orders = await prisma.order.findMany({
    where: { bookerId: targetBookerId },
    include: { lines: true },
    orderBy: { clientCreatedAt: 'desc' },
  });

  const todayKey = dayKey(new Date());
  let todayOrders = 0;
  let todayTotal = 0;
  let todayUnits = 0;
  let totalOrders = 0;
  let totalSales = 0;

  const statusCounts: Record<string, number> = {
    submitted: 0,
    confirmed: 0,
    dispatched: 0,
    delivered: 0,
    failed_delivery: 0,
    cancelled: 0,
  };
  const dailyMap = new Map<string, { date: string; orders: number; sales: number }>();

  for (const order of orders) {
    statusCounts[order.status] = (statusCounts[order.status] || 0) + 1;
    const isCancelled = order.status === 'cancelled';
    const dKey = dayKey(order.clientCreatedAt);

    if (!isCancelled) {
      totalOrders += 1;
      totalSales = roundMoney(totalSales + order.grandTotal);
      if (dKey === todayKey) {
        todayOrders += 1;
        todayTotal = roundMoney(todayTotal + order.grandTotal);
        todayUnits += order.lines.reduce((s, l) => s + l.qty, 0);
      }
      const prev = dailyMap.get(dKey) ?? { date: dKey, orders: 0, sales: 0 };
      prev.orders += 1;
      prev.sales = roundMoney(prev.sales + order.grandTotal);
      dailyMap.set(dKey, prev);
    }
  }

  const dailyTrend = [...dailyMap.values()].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 14);

  res.json({
    todaySummary: { date: todayKey, orders: todayOrders, sales: todayTotal, units: todayUnits },
    overall: { orders: totalOrders, sales: totalSales },
    statusCounts,
    dailyTrend,
  });
});

// Cash for the signed-in dispatcher only. No item prices are loaded.
reportsRouter.get('/dispatcher', requireAuth, requireRole('dispatcher'), async (req, res) => {
  const orders = await prisma.order.findMany({
    where: { dispatcherId: req.user!.id, status: { in: ['dispatched', 'delivered'] } },
    select: {
      id: true,
      orderNo: true,
      status: true,
      customerName: true,
      deliveryAddress: true,
      paymentMethod: true,
      codAmount: true,
      collectedAmount: true,
      grandTotal: true,
      updatedAt: true,
      statusEvents: { where: { status: 'delivered' }, select: { at: true }, orderBy: { at: 'desc' }, take: 1 },
    },
  });

  const report: DispatcherCollectionsDTO = { collections: [], outstanding: { orders: 0, amount: 0 } };
  for (const order of orders) {
    if (order.status === 'dispatched') {
      const due = cashAtDelivery(order);
      if (due > 0) {
        report.outstanding.orders += 1;
        report.outstanding.amount = roundMoney(report.outstanding.amount + due);
      }
      continue;
    }
    const amount = collectedCash(order);
    if (amount <= 0) continue;
    report.collections.push({
      orderId: order.id,
      orderNo: order.orderNo,
      customerName: order.customerName,
      deliveryAddress: order.deliveryAddress,
      amount,
      collectedAt: (order.statusEvents[0]?.at ?? order.updatedAt).toISOString(),
    });
  }
  report.collections.sort((a, b) => b.collectedAt.localeCompare(a.collectedAt));
  res.json(report);
});

reportsRouter.get('/admin', requireAuth, requireRole('admin'), async (req, res) => {
  const now = new Date();
  const defaultFrom = new Date(startOfDay(now).getTime() - 29 * 86_400_000);
  const parsedFrom = typeof req.query.from === 'string' && req.query.from ? new Date(req.query.from) : defaultFrom;
  const parsedTo = typeof req.query.to === 'string' && req.query.to ? new Date(req.query.to) : now;
  const fromDate = Number.isNaN(parsedFrom.valueOf()) ? defaultFrom : startOfDay(parsedFrom);
  const toDate = Number.isNaN(parsedTo.valueOf())
    ? now
    : new Date(startOfDay(parsedTo).getTime() + 86_399_999);

  const orders = await prisma.order.findMany({
    where: {
      clientCreatedAt: { gte: fromDate, lte: toDate },
    },
    include: {
      booker: { select: { id: true, name: true, username: true } },
      dispatcher: { select: { id: true, name: true, username: true } },
      lines: { include: { item: { select: { sku: true } } } },
    },
    orderBy: { clientCreatedAt: 'desc' },
  });

  let orderCount = 0;
  let cancelledCount = 0;
  let deliveredCount = 0;
  let failedCount = 0;
  let grossSales = 0;
  const statusCounts: Record<string, number> = {
    submitted: 0,
    confirmed: 0,
    dispatched: 0,
    delivered: 0,
    failed_delivery: 0,
    cancelled: 0,
  };
  const dailyMap = new Map<string, { date: string; orders: number; sales: number }>();
  const itemMap = new Map<
    string,
    { itemId: string; itemName: string; sku: string; packLabel: string; qty: number; revenue: number }
  >();
  const bookerMap = new Map<
    string,
    { bookerId: string; bookerName: string; username: string; orderCount: number; deliveredCount: number; sales: number }
  >();
  const dispatcherMap = new Map<
    string,
    {
      dispatcherId: string;
      dispatcherName: string;
      username: string;
      assignedCount: number;
      deliveredCount: number;
      failedCount: number;
      activeCount: number;
    }
  >();

  for (const order of orders) {
    statusCounts[order.status] = (statusCounts[order.status] || 0) + 1;
    if (order.status === 'delivered') deliveredCount += 1;
    if (order.status === 'failed_delivery') failedCount += 1;

    if (order.dispatcherId && order.dispatcher) {
      const dispEntry = dispatcherMap.get(order.dispatcherId) ?? {
        dispatcherId: order.dispatcherId,
        dispatcherName: order.dispatcher.name,
        username: order.dispatcher.username,
        assignedCount: 0,
        deliveredCount: 0,
        failedCount: 0,
        activeCount: 0,
      };
      dispEntry.assignedCount += 1;
      if (order.status === 'delivered') dispEntry.deliveredCount += 1;
      else if (order.status === 'failed_delivery') dispEntry.failedCount += 1;
      else if (order.status === 'dispatched' || order.status === 'confirmed') dispEntry.activeCount += 1;
      dispatcherMap.set(order.dispatcherId, dispEntry);
    }

    if (order.status === 'cancelled') {
      cancelledCount += 1;
      continue;
    }

    orderCount += 1;
    grossSales = roundMoney(grossSales + order.grandTotal);

    const dKey = dayKey(order.clientCreatedAt);
    const dEntry = dailyMap.get(dKey) ?? { date: dKey, orders: 0, sales: 0 };
    dEntry.orders += 1;
    dEntry.sales = roundMoney(dEntry.sales + order.grandTotal);
    dailyMap.set(dKey, dEntry);

    const bEntry = bookerMap.get(order.bookerId) ?? {
      bookerId: order.bookerId,
      bookerName: order.booker.name,
      username: order.booker.username,
      orderCount: 0,
      deliveredCount: 0,
      sales: 0,
    };
    bEntry.orderCount += 1;
    if (order.status === 'delivered') bEntry.deliveredCount += 1;
    bEntry.sales = roundMoney(bEntry.sales + order.grandTotal);
    bookerMap.set(order.bookerId, bEntry);

    for (const line of order.lines) {
      const iEntry = itemMap.get(line.itemId) ?? {
        itemId: line.itemId,
        itemName: line.itemName,
        sku: line.item.sku,
        packLabel: line.packLabel,
        qty: 0,
        revenue: 0,
      };
      iEntry.qty += line.qty;
      iEntry.revenue = roundMoney(iEntry.revenue + line.lineTotal);
      itemMap.set(line.itemId, iEntry);
    }
  }

  const deliveryAttempts = deliveredCount + failedCount;
  const deliverySuccessRate = deliveryAttempts > 0 ? roundMoney((deliveredCount / deliveryAttempts) * 100) : null;

  res.json({
    range: { from: dayKey(fromDate), to: dayKey(toDate) },
    statusCounts,
    salesSummary: {
      orderCount,
      cancelledCount,
      deliveredCount,
      failedCount,
      deliverySuccessRate,
      grossSales,
      avgOrderValue: orderCount > 0 ? roundMoney(grossSales / orderCount) : 0,
      dailyTrend: [...dailyMap.values()].sort((a, b) => a.date.localeCompare(b.date)),
    },
    itemWise: [...itemMap.values()].sort((a, b) => b.revenue - a.revenue),
    bookerWise: [...bookerMap.values()].sort((a, b) => b.sales - a.sales),
    dispatcherWise: [...dispatcherMap.values()].sort((a, b) => b.assignedCount - a.assignedCount),
  });
});
