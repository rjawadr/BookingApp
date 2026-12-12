import { useQuery } from '@tanstack/react-query';
import { Download, RefreshCw } from 'lucide-react';
import { formatPKR, roundMoney } from '../../../shared/contracts.ts';
import { apiFetch } from '../../lib/api.ts';
import { downloadCsv } from '../../lib/csv.ts';
import { dateStamp } from '../../lib/dates.ts';
import { BOOKER_REPORT_META_KEY, db } from '../../lib/db.ts';
import { hapticTap } from '../../lib/haptics.ts';
import { AppShell } from '../../ui/AppShell.tsx';
import { useAuthStore } from '../auth/auth.store.ts';
import { useLocalOrders } from '../orders/useOrders.ts';

interface BookerReport {
  todaySummary: { date: string; orders: number; sales: number; units: number };
  overall: { orders: number; sales: number };
  statusCounts: Record<string, number>;
  dailyTrend: Array<{ date: string; orders: number; sales: number }>;
}

export function BookerReportsPage() {
  const user = useAuthStore((s) => s.user)!;
  const localOrders = useLocalOrders(user.role === 'booker' ? user.id : undefined);
  const queuedOrders = localOrders.filter((o) => o.status === 'queued');
  const queuedTotal = roundMoney(queuedOrders.reduce((s, o) => s + (o.grandTotal ?? 0), 0));

  const { data, isFetching, refetch } = useQuery<BookerReport>({
    queryKey: ['booker-report'],
    queryFn: async () => {
      const cached = await db.meta.get(BOOKER_REPORT_META_KEY);
      if (!navigator.onLine && cached?.value) {
        return cached.value as BookerReport;
      }
      try {
        const res = await apiFetch<BookerReport>('/reports/booker');
        await db.meta.put({ key: BOOKER_REPORT_META_KEY, value: res });
        return res;
      } catch (err) {
        if (cached?.value) return cached.value as BookerReport;
        throw err;
      }
    },
  });

  const exportStatusBreakdown = () => {
    if (!data) return;
    hapticTap();
    downloadCsv(
      `instabook-my-status-${dateStamp()}.csv`,
      ['Status', 'Orders'],
      Object.entries(data.statusCounts),
    );
  };

  const exportDailyTotals = () => {
    if (!data) return;
    hapticTap();
    downloadCsv(
      `instabook-my-daily-${dateStamp()}.csv`,
      ['Date', 'Orders', 'Sales (PKR)'],
      data.dailyTrend.map((row) => [row.date, row.orders, row.sales]),
    );
  };

  return (
    <AppShell title="My Reports">
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h1 className="type-heading text-base font-extrabold text-[var(--gf-ink)]">My Sales Summary</h1>
          <button
            type="button"
            onClick={() => {
              hapticTap();
              void refetch();
            }}
            className="tap-press inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[var(--gf-border)] bg-white px-3.5 text-xs font-bold text-[var(--gf-ink)]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="card-surface animate-spring-in rounded-[22px] p-4">
            <p className="text-xs font-semibold text-[var(--gf-ink-muted)]">Today (Sent to Office)</p>
            <p className="type-display mt-1 text-xl font-extrabold text-[var(--gf-brand-dark)] tabular-nums">
              {formatPKR(data?.todaySummary.sales ?? 0)}
            </p>
            <p className="mt-0.5 text-xs text-[var(--gf-ink-muted)]">
              {data?.todaySummary.orders ?? 0} orders · {data?.todaySummary.units ?? 0} units
            </p>
          </div>
          <div className="card-surface animate-spring-in rounded-[22px] p-4">
            <p className="text-xs font-semibold text-[var(--gf-ink-muted)]">All Time (Sent to Office)</p>
            <p className="type-display mt-1 text-xl font-extrabold text-[var(--gf-ink)] tabular-nums">
              {formatPKR(data?.overall.sales ?? 0)}
            </p>
            <p className="mt-0.5 text-xs text-[var(--gf-ink-muted)]">{data?.overall.orders ?? 0} orders</p>
          </div>
        </div>

        {queuedOrders.length > 0 && (
          <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950">
            <span className="font-extrabold">Waiting on this phone:</span> {queuedOrders.length} order(s) totaling{' '}
            <span className="font-bold tabular-nums">{formatPKR(queuedTotal)}</span> will be added once sent.
          </div>
        )}

        {data && (
          <>
            <section className="card-surface rounded-[24px] p-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="type-heading text-sm font-extrabold text-[var(--gf-ink)]">Order Status Breakdown</h2>
                <button
                  type="button"
                  onClick={exportStatusBreakdown}
                  className="tap-press inline-flex min-h-9 items-center gap-1 rounded-full border border-[var(--gf-border)] bg-white px-3 text-[11px] font-bold text-[var(--gf-ink)]"
                >
                  <Download className="h-3 w-3" />
                  Download
                </button>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
                {Object.entries(data.statusCounts).map(([status, count]) => (
                  <div key={status} className="rounded-2xl bg-[var(--gf-canvas)] p-3 text-center">
                    <p className="text-[11px] font-semibold capitalize text-[var(--gf-ink-muted)]">{status}</p>
                    <p className="type-display mt-0.5 text-lg font-extrabold text-[var(--gf-ink)] tabular-nums">
                      {count}
                    </p>
                  </div>
                ))}
              </div>
            </section>

            <section className="card-surface rounded-[24px] p-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="type-heading text-sm font-extrabold text-[var(--gf-ink)]">Recent Daily Totals</h2>
                <button
                  type="button"
                  onClick={exportDailyTotals}
                  disabled={data.dailyTrend.length === 0}
                  className="tap-press inline-flex min-h-9 items-center gap-1 rounded-full border border-[var(--gf-border)] bg-white px-3 text-[11px] font-bold text-[var(--gf-ink)] disabled:opacity-50"
                >
                  <Download className="h-3 w-3" />
                  Download
                </button>
              </div>
              {data.dailyTrend.length === 0 ? (
                <p className="mt-2 text-xs text-[var(--gf-ink-muted)]">No orders sent to the office yet.</p>
              ) : (
                <div className="mt-3 divide-y divide-[var(--gf-surface-muted)]">
                  {data.dailyTrend.map((row) => (
                    <div key={row.date} className="flex items-center justify-between py-2.5 text-sm">
                      <div>
                        <span className="font-mono-code text-xs font-bold text-[var(--gf-ink)]">{row.date}</span>
                        <span className="ms-2 text-xs text-[var(--gf-ink-muted)]">{row.orders} order(s)</span>
                      </div>
                      <span className="font-extrabold text-[var(--gf-brand-dark)] tabular-nums">
                        {formatPKR(row.sales)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </AppShell>
  );
}
