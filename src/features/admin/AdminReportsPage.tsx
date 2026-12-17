import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Download, RefreshCw, WifiOff } from 'lucide-react';
import { formatPKR, orderStatusLabel } from '../../../shared/contracts.ts';
import { apiFetch } from '../../lib/api.ts';
import { downloadCsv } from '../../lib/csv.ts';
import { ADMIN_REPORT_META_KEY, db } from '../../lib/db.ts';
import { hapticTap } from '../../lib/haptics.ts';
import { useToastStore } from '../../ui/Toast.tsx';
import { AdminLayout } from './AdminLayout.tsx';

interface AdminReport {
  range: { from: string; to: string };
  salesSummary: {
    orderCount: number;
    cancelledCount: number;
    grossSales: number;
    avgOrderValue: number;
    deliverySuccessRate: number;
    dailyTrend: Array<{ date: string; orders: number; sales: number }>;
  };
  statusCounts: Record<string, number>;
  itemWise: Array<{
    itemId: string;
    itemName: string;
    sku: string;
    packLabel: string;
    qty: number;
    revenue: number;
  }>;
  bookerWise: Array<{
    bookerId: string;
    bookerName: string;
    username: string;
    orderCount: number;
    deliveredCount: number;
    sales: number;
  }>;
  dispatcherWise: Array<{
    dispatcherId: string;
    dispatcherName: string;
    username: string;
    assignedCount: number;
    deliveredCount: number;
    failedCount: number;
    activeCount?: number;
    inTransitCount?: number;
  }>;
}

function defaultFromDate() {
  const d = new Date(Date.now() - 29 * 86_400_000);
  return d.toISOString().slice(0, 10);
}

function defaultToDate() {
  return new Date().toISOString().slice(0, 10);
}

export function AdminReportsPage() {
  const [from, setFrom] = useState(defaultFromDate);
  const [to, setTo] = useState(defaultToDate);
  const [tab, setTab] = useState<'sales' | 'items' | 'bookers' | 'dispatchers'>('sales');
  const [usingCache, setUsingCache] = useState(false);
  const pushToast = useToastStore((s) => s.push);

  const { data, isLoading, isFetching, isError, error, refetch } = useQuery<AdminReport>({
    queryKey: ['admin-reports', from, to],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const cached = await db.meta.get(ADMIN_REPORT_META_KEY);
      if (!navigator.onLine && cached?.value) {
        setUsingCache(true);
        return cached.value as AdminReport;
      }
      try {
        const res = await apiFetch<AdminReport>(`/reports/admin?from=${from}&to=${to}`);
        setUsingCache(false);
        await db.meta.put({ key: ADMIN_REPORT_META_KEY, value: res });
        return res;
      } catch (err) {
        if (cached?.value) {
          setUsingCache(true);
          return cached.value as AdminReport;
        }
        throw err;
      }
    },
  });

  const handleExport = () => {
    if (!data) return;
    hapticTap();
    const stamp = `${data.range.from}_to_${data.range.to}`;
    if (tab === 'sales') {
      downloadCsv(
        `instabook-sales-${stamp}.csv`,
        ['Date', 'Orders', 'Sales (PKR)'],
        data.salesSummary.dailyTrend.map((row) => [row.date, row.orders, row.sales]),
      );
    } else if (tab === 'items') {
      downloadCsv(
        `instabook-item-wise-${stamp}.csv`,
        ['Item', 'Item Code', 'Pack', 'Qty', 'Revenue (PKR)'],
        data.itemWise.map((row) => [row.itemName, row.sku, row.packLabel, row.qty, row.revenue]),
      );
    } else if (tab === 'bookers') {
      downloadCsv(
        `instabook-booker-wise-${stamp}.csv`,
        ['Booker', 'Username', 'Orders', 'Delivered', 'Sales (PKR)'],
        data.bookerWise.map((row) => [row.bookerName, row.username, row.orderCount, row.deliveredCount, row.sales]),
      );
    } else {
      downloadCsv(
        `instabook-dispatcher-wise-${stamp}.csv`,
        ['Dispatcher', 'Username', 'Assigned', 'Delivered', 'Failed', 'In Transit'],
        data.dispatcherWise.map((row) => [
          row.dispatcherName,
          row.username,
          row.assignedCount,
          row.deliveredCount,
          row.failedCount,
          row.activeCount ?? row.inTransitCount ?? 0,
        ]),
      );
    }
    pushToast(
      `${tab === 'sales' ? 'Daily sales' : tab === 'items' ? 'Item' : tab === 'bookers' ? 'Booker' : 'Dispatcher'} report downloaded`,
      'success',
    );
  };

  const canExport =
    Boolean(data) &&
    ((tab === 'sales' && data!.salesSummary.dailyTrend.length > 0) ||
      (tab === 'items' && data!.itemWise.length > 0) ||
      (tab === 'bookers' && data!.bookerWise.length > 0) ||
      (tab === 'dispatchers' && data!.dispatcherWise.length > 0));

  return (
    <AdminLayout>
      <div className="space-y-4">
        <div className="card-surface flex flex-wrap items-end justify-between gap-3 rounded-[22px] p-4">
          <div className="flex flex-wrap gap-3">
            <div>
              <label htmlFor="report-from" className="block text-[11px] font-bold text-[var(--gf-ink-muted)]">
                From
              </label>
              <input
                id="report-from"
                type="date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                className="mt-1 min-h-10 rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3 text-xs font-bold"
              />
            </div>
            <div>
              <label htmlFor="report-to" className="block text-[11px] font-bold text-[var(--gf-ink-muted)]">
                To
              </label>
              <input
                id="report-to"
                type="date"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                className="mt-1 min-h-10 rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3 text-xs font-bold"
              />
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExport}
              disabled={!canExport}
              className="tap-press inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[var(--gf-border)] bg-white px-4 text-xs font-bold disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              Download Report
            </button>
            <button
              type="button"
              onClick={() => void refetch()}
              className="tap-press inline-flex min-h-10 items-center gap-1.5 rounded-full bg-[var(--gf-brand)] px-4 text-xs font-extrabold text-white"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
              Refresh Report
            </button>
          </div>
        </div>

        {usingCache && (
          <div className="flex items-center gap-2 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-semibold text-amber-900">
            <WifiOff className="h-4 w-4 shrink-0" />
            Showing a saved copy of this report ({data?.range.from} to {data?.range.to}). Connect to the internet to get
            the latest numbers.
          </div>
        )}

        {isLoading && !data && (
          <div className="card-surface rounded-2xl p-6 text-center text-xs font-bold text-[var(--gf-ink-muted)]">
            Loading report…
          </div>
        )}

        {isError && !data && (
          <div className="rounded-2xl border border-red-300 bg-red-50 px-4 py-3 text-xs font-semibold text-red-900">
            Could not load report: {error instanceof Error ? error.message : 'Unknown error'}
          </div>
        )}

        {data && (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              <div className="card-surface rounded-2xl p-4">
                <p className="text-xs font-semibold text-[var(--gf-ink-muted)]">Gross Sales</p>
                <p className="type-display mt-1 text-lg font-extrabold text-[var(--gf-brand-dark)] tabular-nums">
                  {formatPKR(data.salesSummary.grossSales)}
                </p>
              </div>
              <div className="card-surface rounded-2xl p-4">
                <p className="text-xs font-semibold text-[var(--gf-ink-muted)]">Active Orders</p>
                <p className="type-display mt-1 text-lg font-extrabold tabular-nums">{data.salesSummary.orderCount}</p>
              </div>
              <div className="card-surface rounded-2xl p-4">
                <p className="text-xs font-semibold text-[var(--gf-ink-muted)]">Average Order</p>
                <p className="type-display mt-1 text-lg font-extrabold tabular-nums">
                  {formatPKR(data.salesSummary.avgOrderValue)}
                </p>
              </div>
              <div className="card-surface rounded-2xl p-4">
                <p className="text-xs font-semibold text-[var(--gf-ink-muted)]">Delivery Success</p>
                <p className="type-display mt-1 text-lg font-extrabold text-[var(--gf-brand-dark)] tabular-nums">
                  {data.salesSummary.deliverySuccessRate ?? 0}%
                </p>
              </div>
              <div className="card-surface rounded-2xl p-4">
                <p className="text-xs font-semibold text-[var(--gf-ink-muted)]">Cancelled</p>
                <p className="type-display mt-1 text-lg font-extrabold text-red-700 tabular-nums">
                  {data.salesSummary.cancelledCount}
                </p>
              </div>
            </div>

            {data.statusCounts && (
              <div className="card-surface rounded-2xl p-4">
                <p className="mb-2 text-xs font-extrabold text-[var(--gf-ink-muted)]">Orders by Status</p>
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                  {Object.entries(data.statusCounts).map(([status, count]) => (
                    <div key={status} className="rounded-xl bg-[var(--gf-canvas)] px-3 py-2">
                      <p className="text-[11px] font-semibold text-[var(--gf-ink-muted)]">
                        {orderStatusLabel(status)}
                      </p>
                      <p className="text-sm font-extrabold text-[var(--gf-ink)] tabular-nums">{count}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              {(
                [
                  ['sales', 'Sales Trend'],
                  ['items', 'By Item'],
                  ['bookers', 'By Booker'],
                  ['dispatchers', 'By Dispatcher'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTab(id)}
                  className={`tap-press min-h-10 rounded-full px-4 text-xs font-extrabold ${
                    tab === id
                      ? 'bg-[var(--gf-ink)] text-white'
                      : 'border border-[var(--gf-border)] bg-white text-[var(--gf-ink-muted)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {tab === 'sales' && (
              <div className="rounded-2xl border border-[var(--gf-border)] bg-white p-4">
                <h2 className="mb-3 text-sm font-extrabold">Daily Sales</h2>
                {data.salesSummary.dailyTrend.length === 0 ? (
                  <p className="text-xs text-[var(--gf-ink-muted)]">No sales in the selected dates.</p>
                ) : (
                  <div className="divide-y divide-[var(--gf-surface-muted)]">
                    {data.salesSummary.dailyTrend.map((d) => (
                      <div key={d.date} className="flex items-center justify-between py-2.5 text-sm">
                        <div>
                          <span className="font-mono-code text-xs font-bold">{d.date}</span>
                          <span className="ms-2 text-xs text-[var(--gf-ink-muted)]">{d.orders} order(s)</span>
                        </div>
                        <span className="font-extrabold text-[var(--gf-brand-dark)] tabular-nums">
                          {formatPKR(d.sales)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {tab === 'items' && (
              <div className="overflow-x-auto rounded-2xl border border-[var(--gf-border)] bg-white">
                <div className="divide-y divide-[var(--gf-surface-muted)] sm:hidden">
                  {data.itemWise.map((row) => (
                    <div key={row.itemId} className="flex items-center justify-between p-4">
                      <div>
                        <p className="text-sm font-bold">{row.itemName}</p>
                        <p className="font-mono-code text-xs text-[var(--gf-ink-muted)]">
                          {row.sku} · {row.qty} units
                        </p>
                      </div>
                      <p className="font-extrabold text-[var(--gf-brand-dark)] tabular-nums">
                        {formatPKR(row.revenue)}
                      </p>
                    </div>
                  ))}
                </div>
                <table className="hidden w-full text-start text-sm sm:table">
                  <thead className="border-b border-[var(--gf-border)] bg-[var(--gf-canvas)] text-xs font-extrabold text-[var(--gf-ink-muted)]">
                    <tr>
                      <th className="px-4 py-3 text-start">Item</th>
                      <th className="px-4 py-3 text-start">Item Code</th>
                      <th className="px-4 py-3 text-end">Qty</th>
                      <th className="px-4 py-3 text-end">Revenue</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--gf-surface-muted)]">
                    {data.itemWise.map((row) => (
                      <tr key={row.itemId}>
                        <td className="px-4 py-3 font-bold">
                          {row.itemName}{' '}
                          <span className="text-xs font-normal text-[var(--gf-ink-muted)]">({row.packLabel})</span>
                        </td>
                        <td className="px-4 py-3 font-mono-code text-xs text-[var(--gf-ink-muted)]">{row.sku}</td>
                        <td className="px-4 py-3 text-end font-bold tabular-nums">{row.qty}</td>
                        <td className="px-4 py-3 text-end font-extrabold text-[var(--gf-brand-dark)] tabular-nums">
                          {formatPKR(row.revenue)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {tab === 'bookers' && (
              <div className="overflow-x-auto rounded-2xl border border-[var(--gf-border)] bg-white">
                <div className="divide-y divide-[var(--gf-surface-muted)] sm:hidden">
                  {data.bookerWise.map((row) => (
                    <div key={row.bookerId} className="flex items-center justify-between p-4">
                      <div>
                        <p className="text-sm font-bold">{row.bookerName}</p>
                        <p className="text-xs text-[var(--gf-ink-muted)]">
                          {row.orderCount} orders ({row.deliveredCount} delivered)
                        </p>
                      </div>
                      <p className="font-extrabold text-[var(--gf-brand-dark)] tabular-nums">
                        {formatPKR(row.sales)}
                      </p>
                    </div>
                  ))}
                </div>
                <table className="hidden w-full text-start text-sm sm:table">
                  <thead className="border-b border-[var(--gf-border)] bg-[var(--gf-canvas)] text-xs font-extrabold text-[var(--gf-ink-muted)]">
                    <tr>
                      <th className="px-4 py-3 text-start">Booker</th>
                      <th className="px-4 py-3 text-end">Orders</th>
                      <th className="px-4 py-3 text-end">Delivered</th>
                      <th className="px-4 py-3 text-end">Sales</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--gf-surface-muted)]">
                    {data.bookerWise.map((row) => (
                      <tr key={row.bookerId}>
                        <td className="px-4 py-3 font-bold">
                          {row.bookerName}{' '}
                          <span className="font-mono-code text-xs font-normal text-[var(--gf-ink-muted)]">
                            @{row.username}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-end font-bold tabular-nums">{row.orderCount}</td>
                        <td className="px-4 py-3 text-end tabular-nums">{row.deliveredCount}</td>
                        <td className="px-4 py-3 text-end font-extrabold text-[var(--gf-brand-dark)] tabular-nums">
                          {formatPKR(row.sales)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {tab === 'dispatchers' && (
              <div className="overflow-x-auto rounded-2xl border border-[var(--gf-border)] bg-white">
                {data.dispatcherWise.length === 0 ? (
                  <p className="p-4 text-xs text-[var(--gf-ink-muted)]">No dispatched deliveries in this period.</p>
                ) : (
                  <>
                    <div className="divide-y divide-[var(--gf-surface-muted)] sm:hidden">
                      {data.dispatcherWise.map((row) => (
                        <div key={row.dispatcherId} className="flex items-center justify-between p-4">
                          <div>
                            <p className="text-sm font-bold">{row.dispatcherName}</p>
                            <p className="text-xs text-[var(--gf-ink-muted)]">
                              {row.assignedCount} assigned · {row.deliveredCount} delivered · {row.failedCount} failed
                            </p>
                          </div>
                          <span className="font-extrabold text-[var(--gf-brand-dark)] tabular-nums">
                            {row.activeCount ?? row.inTransitCount ?? 0} active
                          </span>
                        </div>
                      ))}
                    </div>
                    <table className="hidden w-full text-start text-sm sm:table">
                      <thead className="border-b border-[var(--gf-border)] bg-[var(--gf-canvas)] text-xs font-extrabold text-[var(--gf-ink-muted)]">
                        <tr>
                          <th className="px-4 py-3 text-start">Dispatcher</th>
                          <th className="px-4 py-3 text-end">Assigned</th>
                          <th className="px-4 py-3 text-end">Delivered</th>
                          <th className="px-4 py-3 text-end">Failed</th>
                          <th className="px-4 py-3 text-end">In Transit</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--gf-surface-muted)]">
                        {data.dispatcherWise.map((row) => (
                          <tr key={row.dispatcherId}>
                            <td className="px-4 py-3 font-bold">
                              {row.dispatcherName}{' '}
                              <span className="font-mono-code text-xs font-normal text-[var(--gf-ink-muted)]">
                                @{row.username}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-end font-bold tabular-nums">{row.assignedCount}</td>
                            <td className="px-4 py-3 text-end font-bold text-emerald-700 tabular-nums">
                              {row.deliveredCount}
                            </td>
                            <td className="px-4 py-3 text-end font-bold text-red-700 tabular-nums">
                              {row.failedCount}
                            </td>
                            <td className="px-4 py-3 text-end tabular-nums">{row.activeCount ?? row.inTransitCount ?? 0}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </AdminLayout>
  );
}
