import crypto from 'node:crypto';
import { Router } from 'express';
import { loginSchema, type Role } from '../../../shared/contracts.ts';
import { writeAuditLog } from '../../lib/audit.ts';
import {
  clearRefreshCookie,
  hashToken,
  REFRESH_COOKIE_NAME,
  requireAuth,
  setRefreshCookie,
  signAccessToken,
  signRefreshToken,
  verifyPassword,
  verifyRefreshToken,
} from '../../lib/auth.ts';
import { prisma } from '../../lib/prisma.ts';

export const authRouter = Router();

// ponytail: in-memory login rate limit map; swap for Redis store if running multiple API instances.
const loginAttempts = new Map<string, { count: number; resetAt: number }>();
const MAX_ATTEMPTS = 5;
const WINDOW_MS = 15 * 60 * 1000;

function getRateKeys(username: string, ip: string) {
  const normUser = username.toLowerCase();
  return [`u:${normUser}`, `ip:${ip}`, `ui:${normUser}:${ip}`];
}

function isRateLimited(keys: string[], now: number): boolean {
  for (const key of keys) {
    const entry = loginAttempts.get(key);
    if (entry && entry.resetAt > now && entry.count >= MAX_ATTEMPTS) return true;
  }
  return false;
}

function recordFailedAttempt(keys: string[], now: number) {
  for (const key of keys) {
    const entry = loginAttempts.get(key);
    if (!entry || entry.resetAt <= now) {
      loginAttempts.set(key, { count: 1, resetAt: now + WINDOW_MS });
    } else {
      entry.count += 1;
    }
  }
}

function clearAttempts(keys: string[]) {
  for (const key of keys) loginAttempts.delete(key);
}

authRouter.post('/login', async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid username or password' });
    return;
  }

  const { username, password } = parsed.data;
  const ip = req.ip || 'unknown';
  const keys = getRateKeys(username, ip);
  const now = Date.now();

  if (isRateLimited(keys, now)) {
    res.status(429).json({ error: 'Too many login attempts. Please wait 15 minutes.' });
    return;
  }

  const user = await prisma.user.findUnique({ where: { username } });
  if (!user || !user.active || !(await verifyPassword(user.passwordHash, password))) {
    recordFailedAttempt(keys, now);
    res.status(401).json({ error: 'Invalid username or password' });
    return;
  }

  clearAttempts(keys);

  const authUser = {
    id: user.id,
    username: user.username,
    name: user.name,
    role: user.role as Role,
  };

  const tokenId = crypto.randomUUID();
  const refresh = signRefreshToken(user.id, tokenId);
  await prisma.refreshToken.create({
    data: {
      id: tokenId,
      userId: user.id,
      tokenHash: hashToken(refresh.token),
      userAgent: req.get('user-agent')?.slice(0, 200) || null,
      expiresAt: refresh.expiresAt,
    },
  });

  await writeAuditLog({
    actorId: user.id,
    action: 'USER_LOGIN',
    entity: 'User',
    entityId: user.id,
    diff: { username: user.username, role: user.role },
  });

  setRefreshCookie(res, req, refresh.token, refresh.expiresAt);
  const access = signAccessToken(authUser);

  res.json({
    accessToken: access.token,
    expiresAt: access.expiresAt,
    user: { ...authUser, email: user.email, active: user.active },
  });
});

authRouter.post('/refresh', async (req, res) => {
  const rawToken = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
  if (!rawToken) {
    res.status(401).json({ error: 'Refresh token missing' });
    return;
  }

  try {
    const { sub, jti } = verifyRefreshToken(rawToken);
    const existing = await prisma.refreshToken.findUnique({
      where: { id: jti },
      include: { user: true },
    });

    if (
      !existing ||
      existing.userId !== sub ||
      existing.tokenHash !== hashToken(rawToken) ||
      existing.revokedAt !== null ||
      existing.expiresAt <= new Date() ||
      !existing.user.active
    ) {
      clearRefreshCookie(res, req);
      res.status(401).json({ error: 'Session expired. Please log in again.' });
      return;
    }

    // Rotate refresh token atomically
    const newId = crypto.randomUUID();
    const nextRefresh = signRefreshToken(existing.userId, newId);

    await prisma.$transaction([
      prisma.refreshToken.update({
        where: { id: existing.id },
        data: { revokedAt: new Date() },
      }),
      prisma.refreshToken.create({
        data: {
          id: newId,
          userId: existing.userId,
          tokenHash: hashToken(nextRefresh.token),
          userAgent: req.get('user-agent')?.slice(0, 200) || existing.userAgent,
          expiresAt: nextRefresh.expiresAt,
        },
      }),
    ]);

    const authUser = {
      id: existing.user.id,
      username: existing.user.username,
      name: existing.user.name,
      role: existing.user.role as Role,
    };
    setRefreshCookie(res, req, nextRefresh.token, nextRefresh.expiresAt);
    const access = signAccessToken(authUser);

    res.json({
      accessToken: access.token,
      expiresAt: access.expiresAt,
      user: { ...authUser, email: existing.user.email, active: existing.user.active },
    });
  } catch {
    clearRefreshCookie(res, req);
    res.status(401).json({ error: 'Invalid refresh token' });
  }
});

authRouter.post('/logout', async (req, res) => {
  const rawToken = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
  if (rawToken) {
    await prisma.refreshToken
      .updateMany({
        where: { tokenHash: hashToken(rawToken), revokedAt: null },
        data: { revokedAt: new Date() },
      })
      .catch(() => undefined);
  }
  clearRefreshCookie(res, req);
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, async (req, res) => {
  const [userRecord, devices] = await Promise.all([
    prisma.user.findUnique({
      where: { id: req.user!.id },
      select: { id: true, username: true, name: true, email: true, role: true, active: true },
    }),
    prisma.refreshToken.findMany({
      where: {
        userId: req.user!.id,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      select: { id: true, userAgent: true, createdAt: true, expiresAt: true },
      orderBy: { createdAt: 'desc' },
    }),
  ]);
  res.json({ user: userRecord ?? { ...req.user, email: null, active: true }, devices });
});

authRouter.delete('/devices/:tokenId', requireAuth, async (req, res) => {
  const token = await prisma.refreshToken.findUnique({
    where: { id: String(req.params.tokenId) },
  });
  if (!token) {
    res.status(404).json({ error: 'Device session not found' });
    return;
  }
  if (token.userId !== req.user!.id && req.user!.role !== 'admin') {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }
  await prisma.refreshToken.update({
    where: { id: token.id },
    data: { revokedAt: new Date() },
  });
  res.json({ ok: true });
});
