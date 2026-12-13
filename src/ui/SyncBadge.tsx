import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { AlertCircle, Check, RefreshCw, WifiOff } from 'lucide-react';
import { db } from '../lib/db.ts';
import { flushOutbox } from '../lib/flush.ts';
import { hapticSuccess, hapticTap } from '../lib/haptics.ts';
import { useToastStore } from './Toast.tsx';

export function SyncBadge({ onSynced }: { onSynced?: () => void }) {
  const [online, setOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const [syncing, setSyncing] = useState(false);
  const pushToast = useToastStore((s) => s.push);

  const counts = useLiveQuery(async () => {
    const all = await db.outbox.toArray();
    const pending = all.filter((i) => i.status === 'pending' || i.status === 'sending').length;
    const failed = all.filter((i) => i.status === 'failed').length;
    return { pending, failed };
  }, [], { pending: 0, failed: 0 });

  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);

  const handleSyncNow = async () => {
    hapticTap();
    if (!online) {
      pushToast('No internet. Your orders are safe on this phone.', 'info');
      return;
    }
    setSyncing(true);
    try {
      const res = await flushOutbox();
      if (res.sent > 0) {
        hapticSuccess();
        pushToast(`${res.sent} order${res.sent > 1 ? 's' : ''} sent to the office`, 'success');
        onSynced?.();
      } else if (res.failed > 0) {
        pushToast(`${res.failed} order${res.failed > 1 ? 's' : ''} could not be sent. Open Orders to fix them.`, 'error');
      } else if (res.authRequired) {
        pushToast('You have been signed out. Sign in again to send your waiting orders.', 'error');
      } else {
        pushToast('All orders have been sent', 'success');
      }
    } finally {
      setSyncing(false);
    }
  };

  if (counts.failed > 0) {
    return (
      <button
        type="button"
        onClick={handleSyncNow}
        aria-live="polite"
        className="tap-press inline-flex min-h-10 items-center gap-1.5 rounded-full border border-red-300 bg-red-100/90 px-3 text-xs font-extrabold text-red-900"
      >
        <AlertCircle className="h-3.5 w-3.5" />
        <span>Not sent ({counts.failed})</span>
      </button>
    );
  }

  if (!online) {
    return (
      <span
        aria-live="polite"
        className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-amber-300 bg-amber-100/90 px-3 text-xs font-extrabold text-amber-900"
      >
        <WifiOff className="h-3.5 w-3.5" />
        <span>{counts.pending > 0 ? `No internet · ${counts.pending} waiting` : 'No internet'}</span>
      </span>
    );
  }

  if (counts.pending > 0) {
    return (
      <button
        type="button"
        onClick={handleSyncNow}
        disabled={syncing}
        aria-live="polite"
        className="tap-press inline-flex min-h-10 items-center gap-1.5 rounded-full border border-amber-300 bg-amber-100/90 px-3 text-xs font-extrabold text-amber-900"
      >
        <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
        <span>Sending ({counts.pending})</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={handleSyncNow}
      disabled={syncing}
      aria-live="polite"
      title="Tap to send waiting orders now"
      className="tap-press inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[var(--gf-brand-border)] bg-[var(--gf-brand-soft)] px-3 text-xs font-extrabold text-[var(--gf-brand-dark)]"
    >
      {syncing ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
      <span className="whitespace-nowrap max-[399px]:sr-only">All sent</span>
    </button>
  );
}
