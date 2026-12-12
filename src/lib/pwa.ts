import { registerSW } from 'virtual:pwa-register';
import { create } from 'zustand';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface PwaState {
  needRefresh: boolean;
  offlineReady: boolean;
  installPrompt: BeforeInstallPromptEvent | null;
  dismissedInstall: boolean;
  storagePersisted: boolean | null;
  init: () => void;
  applyUpdate: () => Promise<void>;
  triggerInstall: () => Promise<void>;
  dismissInstall: () => void;
}

let updateFn: ((reloadPage?: boolean) => Promise<void>) | null = null;
let initialized = false;

export const usePwaStore = create<PwaState>((set, get) => ({
  needRefresh: false,
  offlineReady: false,
  installPrompt: null,
  dismissedInstall: false,
  storagePersisted: null,

  init: () => {
    if (initialized || typeof window === 'undefined') return;
    initialized = true;

    updateFn = registerSW({
      immediate: true,
      onNeedRefresh() {
        set({ needRefresh: true });
      },
      onOfflineReady() {
        set({ offlineReady: true });
      },
    });

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      set({ installPrompt: e as BeforeInstallPromptEvent });
    });

    window.addEventListener('appinstalled', () => {
      set({ installPrompt: null });
    });

    if (navigator.storage?.persisted) {
      void navigator.storage.persisted().then((persisted) => set({ storagePersisted: persisted }));
    }
  },

  applyUpdate: async () => {
    if (updateFn) {
      await updateFn(true);
    }
  },

  triggerInstall: async () => {
    const evt = get().installPrompt;
    if (!evt) return;
    await evt.prompt();
    const res = await evt.userChoice;
    if (res.outcome === 'accepted') {
      set({ installPrompt: null });
    }
  },

  dismissInstall: () => set({ dismissedInstall: true }),
}));
