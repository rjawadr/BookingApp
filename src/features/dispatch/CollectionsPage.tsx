import { useQuery } from '@tanstack/react-query';
import { RefreshCw, Wallet } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { CollectionDTO, DispatcherCollectionsDTO } from '../../../shared/collections.ts';
import { formatPKR, roundMoney } from '../../../shared/contracts.ts';
import { apiFetch } from '../../lib/api.ts';
import { dateStamp, localDayStartIso } from '../../lib/dates.ts';
import { AppShell } from '../../ui/AppShell.tsx';

const total = (rows: CollectionDTO[]) => roundMoney(rows.reduce((sum, r) => sum + r.amount, 0));

export function CollectionsPage() {
  const { data, isFetching, isError, refetch } = useQuery({
    queryKey: ['dispatcher-collections'],
    queryFn: () => apiFetch<DispatcherCollectionsDTO>('/reports/dispatcher'),
    refetchInterval: 30_000,
  });

  const rows = data?.collections ?? [];
  // Periods use the phone's local time, not the server's.
  const since = (iso: string) => rows.filter((r) => Date.parse(r.collectedAt) >= Date.parse(iso));
  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);

  const today = since(localDayStartIso());
  const periods = [
    { label: 'Last 7 days', rows: since(localDayStartIso(-6)) },
    { label: 'This month', rows: since(monthStart.toISOString()) },
    { label: 'All time', rows },
  ];

  const days = new Map<string, CollectionDTO[]>();
  for (const row of rows) {
    const key = dateStamp(new Date(row.collectedAt));
    days.set(key, [...(days.get(key) ?? []), row]);
  }

  return (
    <AppShell title="My Cash" onSynced={() => void refetch()}>
      <div className="space-y-4">
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => void refetch()}
            className="tap-press inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[var(--gf-border)] bg-white px-3.5 text-xs font-bold"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {!data ? (
          <div className="card-surface rounded-2xl p-8 text-center text-sm text-[var(--gf-ink-muted)]">
            {isError ? 'Could not load your cash. Check the internet and tap Refresh.' : 'Loading…'}
          </div>
        ) : (
          <>
            <section className="card-surface rounded-[24px] p-5">
              <p className="flex items-center gap-2 text-xs font-bold text-[var(--gf-ink-muted)]">
                <Wallet className="h-4 w-4 text-[var(--gf-brand)]" />
                Collected today
              </p>
              <p className="mt-1 text-3xl font-extrabold tabular-nums text-[var(--gf-ink)]">
                {formatPKR(total(today))}
              </p>
              <p className="text-[11px] font-semibold text-[var(--gf-ink-muted)]">Deliveries: {today.length}</p>
            </section>

            <div className="grid grid-cols-3 gap-2">
              {periods.map((p) => (
                <div key={p.label} className="card-surface rounded-2xl p-3">
                  <p className="text-[11px] font-semibold text-[var(--gf-ink-muted)]">{p.label}</p>
                  <p className="mt-1 text-sm font-extrabold tabular-nums text-[var(--gf-ink)]">
                    {formatPKR(total(p.rows))}
                  </p>
                </div>
              ))}
            </div>

            <div className="rounded-2xl bg-amber-100 p-3.5 text-xs font-bold text-amber-900">
              Still to collect: {formatPKR(data.outstanding.amount)} (orders: {data.outstanding.orders})
            </div>

            {rows.length === 0 ? (
              <div className="card-surface rounded-2xl p-8 text-center text-sm text-[var(--gf-ink-muted)]">
                No cash collected yet.
              </div>
            ) : (
              [...days].map(([day, dayRows]) => (
                <section key={day} className="space-y-2">
                  <div className="flex justify-between px-1 text-xs font-extrabold text-[var(--gf-ink)]">
                    <span>{new Date(dayRows[0].collectedAt).toLocaleDateString()}</span>
                    <span className="tabular-nums">{formatPKR(total(dayRows))}</span>
                  </div>
                  {dayRows.map((row) => (
                    <Link
                      key={row.orderId}
                      to={`/dispatch/orders/${row.orderId}`}
                      className="card-surface tap-press flex items-center justify-between gap-3 rounded-2xl p-3.5"
                    >
                      <div className="min-w-0">
                        <p className="font-mono-code text-xs font-extrabold text-[var(--gf-ink)]">
                          {row.orderNo ?? row.orderId.slice(0, 8).toUpperCase()}
                        </p>
                        <p className="truncate text-[11px] text-[var(--gf-ink-muted)]">
                          {row.customerName || row.deliveryAddress || 'No name given'}
                        </p>
                      </div>
                      <p className="shrink-0 text-sm font-extrabold tabular-nums text-[var(--gf-ink)]">
                        {formatPKR(row.amount)}
                      </p>
                    </Link>
                  ))}
                </section>
              ))
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}
