import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { ArrowRight, Save } from 'lucide-react';
import { Link } from 'react-router-dom';
import { humanizeAuditAction, humanizeAuditEntity } from '../../../shared/audit.ts';
import type { SettingsDTO } from '../../../shared/contracts.ts';
import { apiFetch, ApiError } from '../../lib/api.ts';
import { useToastStore } from '../../ui/Toast.tsx';
import { AdminLayout } from './AdminLayout.tsx';

interface AuditRow {
  id: string;
  actorName: string;
  actorUsername: string;
  action: string;
  entity: string;
  entityId: string;
  diff: string;
  summary: string;
  at: string;
}

export function AdminSettingsPage() {
  const queryClient = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const [rateLimitDelta, setRateLimitDelta] = useState(20);
  const [orderPrefix, setOrderPrefix] = useState('GF');
  const [cutoffTime, setCutoffTime] = useState('18:00');

  const { data: settingsData } = useQuery({
    queryKey: ['settings'],
    queryFn: () => apiFetch<{ settings: SettingsDTO }>('/settings'),
  });

  const { data: auditData } = useQuery({
    queryKey: ['admin-audit'],
    queryFn: () => apiFetch<{ logs: AuditRow[] }>('/audit'),
  });

  useEffect(() => {
    if (settingsData?.settings) {
      setRateLimitDelta(settingsData.settings.rateLimitDelta);
      setOrderPrefix(settingsData.settings.orderPrefix);
      setCutoffTime(settingsData.settings.cutoffTime);
    }
  }, [settingsData]);

  const saveMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ settings: SettingsDTO }>('/settings', {
        method: 'PUT',
        body: JSON.stringify({
          rateLimitDelta: Number(rateLimitDelta),
          orderPrefix: orderPrefix.trim().toUpperCase(),
          cutoffTime,
        }),
      }),
    onSuccess: () => {
      pushToast('Settings saved', 'success');
      void queryClient.invalidateQueries({ queryKey: ['settings'] });
      void queryClient.invalidateQueries({ queryKey: ['catalog'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-audit'] });
    },
    onError: (err) => pushToast(err instanceof ApiError ? err.message : 'Could not save settings. Please try again.', 'error'),
  });

  return (
    <AdminLayout>
      <div className="space-y-5">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveMutation.mutate();
          }}
          className="card-surface space-y-4 rounded-[22px] p-5"
        >
          <h1 className="text-base font-extrabold">Business Settings</h1>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor="rate-delta" className="block text-xs font-bold">
                Booker price change limit (±Rs.)
              </label>
              <select
                id="rate-delta"
                value={rateLimitDelta}
                onChange={(e) => setRateLimitDelta(Number(e.target.value))}
                className="mt-1 min-h-11 w-full rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3 text-sm font-bold"
              >
                <option value={0}>±Rs. 0 (Fixed list price)</option>
                <option value={10}>±Rs. 10</option>
                <option value={20}>±Rs. 20</option>
                <option value={50}>±Rs. 50</option>
              </select>
            </div>

            <div>
              <label htmlFor="order-prefix" className="block text-xs font-bold">
                Order Number Prefix
              </label>
              <input
                id="order-prefix"
                required
                maxLength={6}
                value={orderPrefix}
                onChange={(e) => setOrderPrefix(e.target.value.toUpperCase())}
                className="mt-1 min-h-11 w-full rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3 font-mono-code text-sm font-bold"
              />
            </div>

            <div>
              <label htmlFor="cutoff-time" className="block text-xs font-bold">
                Daily Order Cutoff
              </label>
              <input
                id="cutoff-time"
                type="time"
                required
                value={cutoffTime}
                onChange={(e) => setCutoffTime(e.target.value)}
                className="mt-1 min-h-11 w-full rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3 text-sm font-bold"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={saveMutation.isPending}
            className="tap-press inline-flex min-h-11 items-center gap-2 rounded-full bg-[var(--gf-brand)] px-5 text-xs font-extrabold text-white"
          >
            <Save className="h-4 w-4" />
            Save Settings
          </button>
        </form>

        <section className="card-surface rounded-[22px] p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-extrabold">Recent Activity</h2>
            <Link
              to="/admin/audit"
              className="inline-flex items-center gap-1 text-xs font-bold text-[var(--gf-brand-dark)] underline-offset-2 hover:underline"
            >
              View all activity
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          <div className="mt-3 divide-y divide-[var(--gf-surface-muted)]">
            {(auditData?.logs ?? []).map((log) => (
              <div key={log.id} className="py-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-[var(--gf-ink)]">{humanizeAuditAction(log.action)}</span>
                  <span className="text-[var(--gf-ink-muted)]">{new Date(log.at).toLocaleString()}</span>
                </div>
                {log.summary && <p className="mt-0.5 font-semibold text-[var(--gf-ink)]">{log.summary}</p>}
                <p className="mt-0.5 text-[var(--gf-ink-muted)]">
                  By <strong>{log.actorName}</strong> · {humanizeAuditEntity(log.entity)} #{log.entityId.slice(0, 8)}
                </p>
              </div>
            ))}
          </div>
        </section>
      </div>
    </AdminLayout>
  );
}
