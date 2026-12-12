import { readSessionFromIdb, writeSessionToIdb } from './db.ts';
import { refreshSessionToken } from './flush.ts';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function getValidAccessToken(): Promise<string | null> {
  const session = await readSessionFromIdb();
  if (!session) return null;
  if (Date.now() < session.expiresAt - 10_000) {
    return session.accessToken;
  }
  try {
    return await refreshSessionToken();
  } catch {
    return session.accessToken;
  }
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const token = await getValidAccessToken();
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  let res = await fetch(`/api${path}`, {
    ...init,
    credentials: 'include',
    headers,
  });

  if (res.status === 401 && path !== '/auth/login' && path !== '/auth/refresh') {
    const fresh = await refreshSessionToken().catch(() => null);
    if (fresh) {
      headers.set('Authorization', `Bearer ${fresh}`);
      res = await fetch(`/api${path}`, {
        ...init,
        credentials: 'include',
        headers,
      });
    }
  }

  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const errBody = (await res.json()) as { error?: string };
      if (errBody.error) msg = errBody.error;
    } catch {
      // ignore parse error
    }
    throw new ApiError(res.status, msg);
  }

  return res.json() as Promise<T>;
}

export async function updateSessionFromLogin(data: {
  accessToken: string;
  expiresAt: number;
  user: NonNullable<Awaited<ReturnType<typeof readSessionFromIdb>>>['user'];
}) {
  await writeSessionToIdb({
    accessToken: data.accessToken,
    expiresAt: data.expiresAt,
    lastLoginAt: Date.now(),
    user: data.user,
  });
}
