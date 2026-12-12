import { Router } from 'express';
import { createUserSchema, updateUserSchema } from '../../../shared/contracts.ts';
import { writeAuditLog } from '../../lib/audit.ts';
import { hashPassword, requireAuth, requireRole } from '../../lib/auth.ts';
import { prisma } from '../../lib/prisma.ts';

export const usersRouter = Router();

usersRouter.use(requireAuth, requireRole('admin'));

usersRouter.get('/', async (_req, res) => {
  const now = new Date();
  const users = await prisma.user.findMany({
    orderBy: [{ role: 'asc' }, { name: 'asc' }],
    select: {
      id: true,
      username: true,
      name: true,
      email: true,
      role: true,
      active: true,
      createdAt: true,
      _count: {
        select: {
          orders: true,
          refreshTokens: { where: { revokedAt: null, expiresAt: { gt: now } } },
        },
      },
    },
  });

  res.json({
    users: users.map((u) => ({
      id: u.id,
      username: u.username,
      name: u.name,
      email: u.email,
      role: u.role,
      active: u.active,
      createdAt: u.createdAt.toISOString(),
      orderCount: u._count.orders,
      activeDeviceCount: u._count.refreshTokens,
    })),
  });
});

usersRouter.post('/', async (req, res) => {
  const parsed = createUserSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid user payload' });
    return;
  }

  try {
    const passwordHash = await hashPassword(parsed.data.password);
    const created = await prisma.user.create({
      data: {
        username: parsed.data.username,
        passwordHash,
        name: parsed.data.name,
        email: parsed.data.email ?? null,
        role: parsed.data.role,
        active: parsed.data.active,
      },
      select: { id: true, username: true, name: true, email: true, role: true, active: true, createdAt: true },
    });

    await writeAuditLog({
      actorId: req.user!.id,
      action: 'USER_CREATED',
      entity: 'User',
      entityId: created.id,
      diff: { username: created.username, name: created.name, role: created.role, active: created.active },
    });

    res.status(201).json({
      user: { ...created, createdAt: created.createdAt.toISOString(), orderCount: 0, activeDeviceCount: 0 },
    });
  } catch (err: unknown) {
    if (typeof err === 'object' && err && 'code' in err && err.code === 'P2002') {
      res.status(409).json({ error: 'Username already exists' });
      return;
    }
    throw err;
  }
});

usersRouter.patch('/:id', async (req, res) => {
  const id = String(req.params.id);
  const existing = await prisma.user.findUnique({ where: { id } });
  if (!existing) {
    res.status(404).json({ error: 'User not found' });
    return;
  }

  const parsed = updateUserSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid user update' });
    return;
  }

  if (id === req.user!.id && (parsed.data.active === false || (parsed.data.role !== undefined && parsed.data.role !== 'admin'))) {
    res.status(400).json({ error: 'You cannot deactivate or demote your own admin account' });
    return;
  }

  const data: Record<string, unknown> = {};
  if (parsed.data.name !== undefined) data.name = parsed.data.name;
  if (parsed.data.email !== undefined) data.email = parsed.data.email;
  if (parsed.data.role !== undefined) data.role = parsed.data.role;
  if (parsed.data.active !== undefined) data.active = parsed.data.active;
  if (parsed.data.password !== undefined) data.passwordHash = await hashPassword(parsed.data.password);

  const updated = await prisma.user.update({
    where: { id },
    data,
    select: { id: true, username: true, name: true, email: true, role: true, active: true, createdAt: true },
  });

  if (parsed.data.active === false) {
    await prisma.refreshToken.updateMany({
      where: { userId: id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  await writeAuditLog({
    actorId: req.user!.id,
    action: 'USER_UPDATED',
    entity: 'User',
    entityId: id,
    diff: {
      before: { name: existing.name, role: existing.role, active: existing.active },
      after: {
        ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
        ...(parsed.data.role !== undefined ? { role: parsed.data.role } : {}),
        ...(parsed.data.active !== undefined ? { active: parsed.data.active } : {}),
        ...(parsed.data.password !== undefined ? { passwordReset: true } : {}),
      },
    },
  });

  res.json({ user: { ...updated, createdAt: updated.createdAt.toISOString() } });
});

usersRouter.post('/:id/revoke-devices', async (req, res) => {
  const id = String(req.params.id);
  const existing = await prisma.user.findUnique({ where: { id }, select: { id: true } });
  if (!existing) {
    res.status(404).json({ error: 'User not found' });
    return;
  }

  const [result] = await prisma.$transaction([
    prisma.refreshToken.updateMany({
      where: { userId: id, revokedAt: null },
      data: { revokedAt: new Date() },
    }),
    prisma.pushSubscription.deleteMany({
      where: { userId: id },
    }),
  ]);

  await writeAuditLog({
    actorId: req.user!.id,
    action: 'DEVICES_REVOKED',
    entity: 'User',
    entityId: id,
    diff: { revokedCount: result.count },
  });

  res.json({ revokedCount: result.count });
});
