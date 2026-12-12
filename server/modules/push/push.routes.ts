import { Router } from 'express';
import { pushSubscribeSchema } from '../../../shared/contracts.ts';
import { requireAuth } from '../../lib/auth.ts';
import { prisma } from '../../lib/prisma.ts';
import { getVapidPublicKey, notifyUser } from './push.service.ts';

export const pushRouter = Router();

pushRouter.get('/vapid-public-key', requireAuth, (_req, res) => {
  res.json({ publicKey: getVapidPublicKey() });
});

pushRouter.post('/subscribe', requireAuth, async (req, res) => {
  const parsed = pushSubscribeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid push subscription' });
    return;
  }

  const sub = await prisma.pushSubscription.upsert({
    where: { endpoint: parsed.data.endpoint },
    update: {
      userId: req.user!.id,
      p256dh: parsed.data.keys.p256dh,
      auth: parsed.data.keys.auth,
      userAgent: req.get('user-agent')?.slice(0, 200) || null,
    },
    create: {
      userId: req.user!.id,
      endpoint: parsed.data.endpoint,
      p256dh: parsed.data.keys.p256dh,
      auth: parsed.data.keys.auth,
      userAgent: req.get('user-agent')?.slice(0, 200) || null,
    },
  });

  res.status(201).json({ id: sub.id });
});

pushRouter.delete('/subscribe', requireAuth, async (req, res) => {
  const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint : null;
  if (endpoint) {
    await prisma.pushSubscription.deleteMany({
      where: { userId: req.user!.id, endpoint },
    });
  } else {
    await prisma.pushSubscription.deleteMany({
      where: { userId: req.user!.id },
    });
  }
  res.json({ ok: true });
});

pushRouter.post('/test', requireAuth, async (req, res) => {
  const result = await notifyUser(req.user!.id, {
    title: 'InstaBook Alerts Active',
    body: 'Order dispatch and confirmation updates will arrive here.',
    url: '/orders',
  });
  res.json(result);
});
