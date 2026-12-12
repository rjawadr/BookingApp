import { flushOutbox } from './flush.ts';

export function startForegroundSync(onFlushed?: () => void): () => void {
  const trigger = async () => {
    if (!navigator.onLine) return;
    const res = await flushOutbox();
    if (res.sent > 0 || res.failed > 0) {
      onFlushed?.();
    }
  };

  const onVisibility = () => {
    if (document.visibilityState === 'visible') void trigger();
  };

  window.addEventListener('online', trigger);
  document.addEventListener('visibilitychange', onVisibility);
  const timer = window.setInterval(() => {
    if (navigator.onLine) void trigger();
  }, 30_000);

  let channel: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel('gf-sync');
    channel.onmessage = () => {
      onFlushed?.();
    };
  }

  void trigger();

  return () => {
    window.removeEventListener('online', trigger);
    document.removeEventListener('visibilitychange', onVisibility);
    window.clearInterval(timer);
    channel?.close();
  };
}
