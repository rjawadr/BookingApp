import type { ClientOrderStatus } from '../../shared/contracts.ts';

const STATUS_STYLES: Record<string, { label: string; cls: string }> = {
  queued: { label: 'Waiting to send', cls: 'bg-amber-100 text-amber-900 border-amber-300' },
  failed: { label: 'Not sent', cls: 'bg-red-100 text-red-900 border-red-300' },
  submitted: { label: 'Submitted', cls: 'bg-emerald-100 text-emerald-900 border-emerald-300' },
  confirmed: { label: 'Confirmed', cls: 'bg-sky-100 text-sky-900 border-sky-300' },
  dispatched: { label: 'Dispatched', cls: 'bg-indigo-100 text-indigo-900 border-indigo-300' },
  delivered: { label: 'Delivered', cls: 'bg-[#079458] text-white border-[#057746]' },
  failed_delivery: { label: 'Failed delivery', cls: 'bg-red-100 text-red-900 border-red-300' },
  cancelled: { label: 'Cancelled', cls: 'bg-stone-200 text-stone-800 border-stone-300' },
};

export function StatusPill({ status, failed }: { status: ClientOrderStatus; failed?: boolean }) {
  const key = failed ? 'failed' : status;
  const info = STATUS_STYLES[key] ?? { label: status, cls: 'bg-stone-100 text-stone-800 border-stone-300' };
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold tracking-tight ${info.cls}`}
    >
      {info.label}
    </span>
  );
}
