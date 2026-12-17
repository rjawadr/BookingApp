import crypto from 'node:crypto';
import argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import type { NextFunction, Request, Response } from 'express';
import type { Role } from '../../shared/contracts.ts';
import { prisma } from './prisma.ts';

export interface AuthUser {
  id: string;
  username: string;
  name: string;
  role: Role;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

const ACCESS_TTL_SECONDS = 15 * 60;
const REFRESH_TTL_DAYS = 30;
export const REFRESH_COOKIE_NAME = 'gf_refresh';

// ponytail: in-memory 60s auth user cache to avoid a DB round-trip per API request; swap for Redis if running multiple API instances.
const AUTH_CACHE_TTL_MS = 60_000;
const authUserCache = new Map<string, { user: AuthUser & { active: boolean }; expiresAt: number }>();

function accessSecret() {
  return process.env.JWT_ACCESS_SECRET || 'greenfood-dev-access-secret-do-not-use-in-prod-32chars';
}

function refreshSecret() {
  return process.env.JWT_REFRESH_SECRET || 'greenfood-dev-refresh-secret-do-not-use-in-prod-32chars';
}

export async function hashPassword(plain: string): Promise<string> {
  return argon2.hash(plain, { type: argon2.argon2id });
}

export async function verifyPassword(hash: string, plain: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, plain);
  } catch {
    return false;
  }
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function signAccessToken(user: AuthUser): { token: string; expiresAt: number } {
  const expiresAt = Date.now() + ACCESS_TTL_SECONDS * 1000;
  const token = jwt.sign(
    { sub: user.id, username: user.username, name: user.name, role: user.role },
    accessSecret(),
    { expiresIn: ACCESS_TTL_SECONDS },
  );
  return { token, expiresAt };
}

export function signRefreshToken(userId: string, tokenId: string): { token: string; expiresAt: Date } {
  const expiresAt = new Date(Date.now() + REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000);
  const token = jwt.sign({ sub: userId, jti: tokenId }, refreshSecret(), {
    expiresIn: `${REFRESH_TTL_DAYS}d`,
  });
  return { token, expiresAt };
}

export function verifyRefreshToken(token: string): { sub: string; jti: string } {
  const decoded = jwt.verify(token, refreshSecret());
  if (typeof decoded !== 'object' || !decoded || !decoded.sub || !decoded.jti) {
    throw new Error('Invalid refresh token');
  }
  return { sub: String(decoded.sub), jti: String(decoded.jti) };
}

export function setRefreshCookie(res: Response, req: Request, token: string, expiresAt: Date) {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.cookie(REFRESH_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: isHttps ? 'none' : 'lax',
    secure: isHttps,
    path: '/api/auth',
    expires: expiresAt,
  });
}

export function clearRefreshCookie(res: Response, req: Request) {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    sameSite: isHttps ? 'none' : 'lax',
    secure: isHttps,
    path: '/api/auth',
  });
}

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  try {
    const payload = jwt.verify(token, accessSecret()) as jwt.JwtPayload;
    const userId = String(payload.sub || '');
    const now = Date.now();
    const cached = authUserCache.get(userId);
    let user: (AuthUser & { active: boolean }) | null = null;
    if (cached && cached.expiresAt > now) {
      user = cached.user;
    } else {
      const dbUser = await prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, username: true, name: true, role: true, active: true },
      });
      if (dbUser) {
        user = {
          id: dbUser.id,
          username: dbUser.username,
          name: dbUser.name,
          role: dbUser.role as Role,
          active: dbUser.active,
        };
        authUserCache.set(userId, { user, expiresAt: now + AUTH_CACHE_TTL_MS });
      }
    }
    if (!user || !user.active) {
      res.status(401).json({ error: 'Session no longer valid' });
      return;
    }
    req.user = {
      id: user.id,
      username: user.username,
      name: user.name,
      role: user.role,
    };
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired token' });
  }
}

export function requireRole(...roles: Role[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user || !roles.includes(req.user.role)) {
      res.status(403).json({ error: 'Insufficient permissions' });
      return;
    }
    next();
  };
}
