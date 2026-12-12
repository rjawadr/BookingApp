import { Prisma } from '@prisma/client';
import { Router } from 'express';
import { summarizeAudit } from '../../../shared/audit.ts';
import { updateSettingsSchema } from '../../../shared/contracts.ts';
import { writeAuditLog } from '../../lib/audit.ts';
import { requireAuth, requireRole } from '../../lib/auth.ts';
import { prisma } from '../../lib/prisma.ts';
import { getSettings } from '../../lib/settings.ts';

export const settingsRouter = Router();

settingsRouter.get('/settings', requireAuth, async (_req, res) => {
  res.json({ settings: await getSettings() });
});

settingsRouter.put('/settings', requireAuth, requireRole('admin'), async (req, res) => {
  const parsed = updateSettingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid settings' });
    return;
  }

  const before = await getSettings();
  const updates = [
    { key: 'rate_limit_delta', value: String(parsed.data.rateLimitDelta) },
    { key: 'order_prefix', value: parsed.data.orderPrefix },
    { key: 'cutoff_time', value: parsed.data.cutoffTime },
  ];

  await prisma.$transaction(
    updates.map((u) =>
      prisma.setting.upsert({
        where: { key: u.key },
        update: { value: u.value },
        create: { key: u.key, value: u.value },
      }),
    ),
  );

  await writeAuditLog({
    actorId: req.user!.id,
    action: 'SETTINGS_UPDATED',
    entity: 'Setting',
    entityId: 'global',
    diff: { before, after: parsed.data },
  });

  res.json({ settings: parsed.data });
});

settingsRouter.get('/audit', requireAuth, requireRole('admin'), async (req, res) => {
  const queryString = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
  const search = queryString(req.query.q).slice(0, 120);
  const action = queryString(req.query.action);
  const entity = queryString(req.query.entity);
  const actorId = queryString(req.query.actorId);
  const limitRaw = Number(req.query.limit);
  const limit = Number.isFinite(limitRaw) ? Math.min(500, Math.max(1, Math.floor(limitRaw))) : 100;

  const where: Prisma.AuditLogWhereInput = {};
  if (action) where.action = action;
  if (entity) where.entity = entity;
  if (actorId) where.actorId = actorId;

  const from = queryString(req.query.from);
  const to = queryString(req.query.to);
  const fromDate = from ? new Date(from) : null;
  const toDate = to ? new Date(to) : null;
  if (fromDate || toDate) {
    where.at = {
      ...(fromDate && !Number.isNaN(fromDate.valueOf()) ? { gte: fromDate } : {}),
      ...(toDate && !Number.isNaN(toDate.valueOf()) ? { lte: new Date(toDate.getTime() + 86_399_999) } : {}),
    };
  }

  if (search) {
    where.OR = [
      { action: { contains: search } },
      { entity: { contains: search } },
      { entityId: { contains: search } },
      { actor: { name: { contains: search } } },
      { actor: { username: { contains: search } } },
    ];
  }

  const [logs, total, actionRows, entityRows, actors] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      orderBy: { at: 'desc' },
      take: limit,
      include: { actor: { select: { name: true, username: true } } },
    }),
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({
      distinct: ['action'],
      select: { action: true },
      orderBy: { action: 'asc' },
    }),
    prisma.auditLog.findMany({
      distinct: ['entity'],
      select: { entity: true },
      orderBy: { entity: 'asc' },
    }),
    prisma.user.findMany({
      where: { auditLogs: { some: {} } },
      select: { id: true, name: true, username: true },
      orderBy: { name: 'asc' },
    }),
  ]);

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
      at: l.at.toISOString(),
    })),
    total,
    facets: {
      actions: actionRows.map((row) => row.action),
      entities: entityRows.map((row) => row.entity),
      actors,
    },
  });
});
