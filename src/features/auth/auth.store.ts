import { create } from 'zustand';
import type { UserDTO } from '../../../shared/contracts.ts';
import { apiFetch, updateSessionFromLogin } from '../../lib/api.ts';
import { clearDeviceStores, MAX_OFFLINE_DAYS_MS, readSessionFromIdb } from '../../lib/db.ts';
import { useCartStore } from '../booking/cart.store.ts';
import { disablePush } from '../push/push.ts';

interface AuthState {
  user: UserDTO | null;
  initialized: boolean;
  offlineExpired: boolean;
  hydrate: () => Promise<void>;
  login: (username: string, password: string) => Promise<UserDTO>;
  logout: () => Promise<void>;
}

async function requestPersistentStorage() {
  try {
    if (navigator.storage?.persist) {
      await navigator.storage.persist();
    }
  } catch {
    // ignore
  }
}

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  initialized: false,
  offlineExpired: false,

  hydrate: async () => {
    const session = await readSessionFromIdb();
    if (!session) {
      set({ user: null, initialized: true, offlineExpired: false });
      return;
    }

    if (Date.now() - session.lastLoginAt > MAX_OFFLINE_DAYS_MS) {
      await clearDeviceStores();
      set({ user: null, initialized: true, offlineExpired: true });
      return;
    }

    set({ user: session.user, initialized: true, offlineExpired: false });
    void requestPersistentStorage();

    if (navigator.onLine) {
      try {
        const res = await apiFetch<{ user: UserDTO }>('/auth/me');
        await updateSessionFromLogin({
          accessToken: (await readSessionFromIdb())?.accessToken ?? session.accessToken,
          expiresAt: (await readSessionFromIdb())?.expiresAt ?? session.expiresAt,
          user: res.user,
        });
        set({ user: res.user });
      } catch (err) {
        if (typeof err === 'object' && err && 'status' in err && (err as { status: number }).status === 401) {
          await clearDeviceStores();
          set({ user: null });
        }
      }
    }
  },

  login: async (username, password) => {
    const data = await apiFetch<{ accessToken: string; expiresAt: number; user: UserDTO }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    await updateSessionFromLogin(data);
    void requestPersistentStorage();
    set({ user: data.user, initialized: true, offlineExpired: false });
    return data.user;
  },

  logout: async () => {
    const session = await readSessionFromIdb().catch(() => null);
    await clearDeviceStores();
    useCartStore.getState().resetMemory();
    set({ user: null, initialized: true, offlineExpired: false });

    // Revoke server session & push subscription in the background so logout feels instant.
    void disablePush(session?.accessToken);
    if (navigator.onLine) {
      void fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }).catch(() => undefined);
    }
  },
}));
