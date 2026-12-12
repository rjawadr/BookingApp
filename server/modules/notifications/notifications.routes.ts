import { Router } from 'express';
import { requireAuth } from '../../lib/auth.ts';
import { prisma } from '../../lib/prisma.ts';

export const notificationsRouter = Router();

notificationsRouter.use(requireAuth);

notificationsRouter.get('/', async (req, res) => {
  const [rows, unreadCount] = await Promise.all([
    prisma.notification.findMany({
      where: { userId: req.user!.id },
      orderBy: { createdAt: 'desc' },
      take: 50,
    }),
    prisma.notification.count({
      where: { userId: req.user!.id, readAt: null },
    }),
  ]);

  res.json({
    notifications: rows.map((n) => ({
      id: n.id,
      userId: n.userId,
      title: n.title,
      body: n.body,
      url: n.url,
      orderId: n.orderId,
      readAt: n.readAt ? n.readAt.toISOString() : null,
      createdAt: n.createdAt.toISOString(),
    })),
    unreadCount,
  });
});

notificationsRouter.post('/read-all', async (req, res) => {
  const result = await prisma.notification.updateMany({
    where: { userId: req.user!.id, readAt: null },
    data: { readAt: new Date() },
  });
  res.json({ ok: true, count: result.count });
});

notificationsRouter.post('/:id/read', async (req, res) => {
  const id = String(req.params.id);
  const existing = await prisma.notification.findUnique({ where: { id } });
  if (!existing) {
    res.status(404).json({ error: 'Notification not found' });
    return;
  }
  if (existing.userId !== req.user!.id) {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }
  const updated = await prisma.notification.update({
    where: { id },
    data: { readAt: existing.readAt ?? new Date() },
  });
  res.json({
    notification: {
      id: updated.id,
      userId: updated.userId,
      title: updated.title,
      body: updated.body,
      url: updated.url,
      orderId: updated.orderId,
      readAt: updated.readAt ? updated.readAt.toISOString() : null,
      createdAt: updated.createdAt.toISOString(),
    },
  });
});
