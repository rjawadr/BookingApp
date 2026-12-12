import { Router } from 'express';
import { itemInputSchema } from '../../../shared/contracts.ts';
import { writeAuditLog } from '../../lib/audit.ts';
import { requireAuth, requireRole } from '../../lib/auth.ts';
import { prisma } from '../../lib/prisma.ts';
import { getSettings } from '../../lib/settings.ts';

export const itemsRouter = Router();

itemsRouter.get('/catalog', requireAuth, async (_req, res) => {
  const [items, settings] = await Promise.all([
    prisma.item.findMany({
      where: { active: true },
      orderBy: { name: 'asc' },
    }),
    getSettings(),
  ]);
  res.json({
    items: items.map((i) => ({ ...i, updatedAt: i.updatedAt.toISOString() })),
    settings,
  });
});

itemsRouter.get('/items', requireAuth, requireRole('admin'), async (_req, res) => {
  const items = await prisma.item.findMany({ orderBy: { name: 'asc' } });
  res.json({
    items: items.map((i) => ({ ...i, updatedAt: i.updatedAt.toISOString() })),
  });
});

itemsRouter.post('/items', requireAuth, requireRole('admin'), async (req, res) => {
  const parsed = itemInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid item data' });
    return;
  }

  try {
    const created = await prisma.item.create({ data: parsed.data });
    await writeAuditLog({
      actorId: req.user!.id,
      action: 'ITEM_CREATED',
      entity: 'Item',
      entityId: created.id,
      diff: parsed.data,
    });
    res.status(201).json({ item: { ...created, updatedAt: created.updatedAt.toISOString() } });
  } catch (err: unknown) {
    if (typeof err === 'object' && err && 'code' in err && err.code === 'P2002') {
      res.status(409).json({ error: 'SKU or barcode already exists' });
      return;
    }
    throw err;
  }
});

itemsRouter.patch('/items/:id', requireAuth, requireRole('admin'), async (req, res) => {
  const id = String(req.params.id);
  const existing = await prisma.item.findUnique({ where: { id } });
  if (!existing) {
    res.status(404).json({ error: 'Item not found' });
    return;
  }

  const parsed = itemInputSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid item update' });
    return;
  }

  try {
    const updated = await prisma.item.update({
      where: { id },
      data: parsed.data,
    });
    await writeAuditLog({
      actorId: req.user!.id,
      action: 'ITEM_UPDATED',
      entity: 'Item',
      entityId: id,
      diff: {
        before: {
          name: existing.name,
          sku: existing.sku,
          barcode: existing.barcode,
          packLabel: existing.packLabel,
          listPrice: existing.listPrice,
          active: existing.active,
        },
        after: parsed.data,
      },
    });
    res.json({ item: { ...updated, updatedAt: updated.updatedAt.toISOString() } });
  } catch (err: unknown) {
    if (typeof err === 'object' && err && 'code' in err && err.code === 'P2002') {
      res.status(409).json({ error: 'SKU or barcode already exists' });
      return;
    }
    throw err;
  }
});
