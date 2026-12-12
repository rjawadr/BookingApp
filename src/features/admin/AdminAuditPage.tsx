import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Download, FilterX, RefreshCw, Search } from 'lucide-react';
import {
  auditChanges,
  humanizeAuditAction,
  humanizeAuditEntity,
  type AuditChange,
} from '../../../shared/audit.ts';
import { apiFetch } from '../../lib/api.ts';
import { downloadCsv } from '../../lib/csv.ts';
import { dateStamp, formatLocalDateTime, inputDateToLocalStartIso } from '../../lib/dates.ts';
import { hapticTap } from '../../lib/haptics.ts';
import { useDebouncedValue } from '../../lib/useDebouncedValue.ts';
import { useToastStore } from '../../ui/Toast.tsx';
import { AdminLayout } from './AdminLayout.tsx';

interface AuditActor {
  id: string;
  name: string;
  username: string;
}

interface AuditLogRow {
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

interface AuditResponse {
  logs: AuditLogRow[];
  total: number;
  facets: {
    actions: string[];
    entities: string[];
    actors: AuditActor[];
  };
}

function changeText(change: AuditChange): string {
  if (change.before !== null && change.after !== null) {
    return `${change.label}: ${change.before} → ${change.after}`;
  }
  return `${change.label}: ${change.after ?? change.before ?? '—'}`;
}

function actionTone(action: string): string {
  if (action.startsWith('ORDER')) return 'border-emerald-200 bg-emerald-50 text-emerald-800';
  if (action.startsWith('USER') || action.startsWith('DEVICES')) return 'border-blue-200 bg-blue-50 text-blue-800';
  if (action.startsWith('ITEM')) return 'border-amber-200 bg-amber-50 text-amber-900';
  if (action.startsWith('SETTINGS')) return 'border-violet-200 bg-violet-50 text-violet-800';
  return 'border-[var(--gf-border)] bg-[var(--gf-canvas)] text-[var(--gf-ink-muted)]';
}

export function AdminAuditPage() {
  const [search, setSearch] = useState('');
  const [action, setAction] = useState('');
  const [entity, setEntity] = useState('');
  const [actorId, setActorId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const debouncedSearch = useDebouncedValue(search, 250).trim();
  const pushToast = useToastStore((state) => state.push);

  const { data, isFetching, refetch } = useQuery<AuditResponse>({
    queryKey: ['admin-audit', debouncedSearch, action, entity, actorId, from, to],
    queryFn: () => {
      const params = new URLSearchParams();
      if (debouncedSearch) params.set('q', debouncedSearch);
      if (action) params.set('action', action);
      if (entity) params.set('entity', entity);
      if (actorId) params.set('actorId', actorId);
      const fromIso = from ? inputDateToLocalStartIso(from) : null;
      const toIso = to ? inputDateToLocalStartIso(to) : null;
      if (fromIso) params.set('from', fromIso);
      if (toIso) params.set('to', toIso);
      params.set('limit', '200');
      return apiFetch<AuditResponse>(`/audit?${params.toString()}`);
    },
  });

  const logs = data?.logs ?? [];
  const facets = data?.facets ?? { actions: [], entities: [], actors: [] };
  const hasFilters = Boolean(debouncedSearch || action || entity || actorId || from || to);

  const clearFilters = () => {
    setSearch('');
    setAction('');
    setEntity('');
    setActorId('');
    setFrom('');
    setTo('');
  };

  const handleExport = () => {
    if (logs.length === 0) return;
    hapticTap();
    downloadCsv(
      `instabook-activity-${dateStamp()}.csv`,
      ['When', 'Person', 'Username', 'Action', 'Type', 'Record ID', 'Summary', 'Details'],
      logs.map((log) => [
        formatLocalDateTime(log.at),
        log.actorName,
        log.actorUsername,
        humanizeAuditAction(log.action),
        humanizeAuditEntity(log.entity),
        log.entityId,
        log.summary,
        auditChanges(log.action, log.diff).map(changeText).join('; '),
      ]),
    );
    pushToast(`${logs.length} activity ${logs.length === 1 ? 'entry' : 'entries'} downloaded`, 'success');
  };

  return (
    <AdminLayout onSynced={() => void refetch()}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-base font-extrabold">Activity Log</h1>
            <p className="text-xs text-[var(--gf-ink-muted)]">
              {data?.total ?? 0} matching {data?.total === 1 ? 'entry' : 'entries'}, showing the latest {logs.length}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExport}
              disabled={logs.length === 0}
              className="tap-press inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[var(--gf-border)] bg-white px-3.5 text-xs font-bold disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              Download
            </button>
            <button
              type="button"
              onClick={() => void refetch()}
              className="tap-press inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[var(--gf-border)] bg-white px-3.5 text-xs font-bold"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        <section className="card-surface space-y-3 rounded-[22px] p-4">
          <div className="relative">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--gf-ink-muted)]" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search by person, action, type, or record number…"
              aria-label="Search activity"
              className="min-h-11 w-full rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] ps-9 text-sm"
            />
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <label className="text-[11px] font-bold text-[var(--gf-ink-muted)]">
              Action
              <select
                value={action}
                onChange={(event) => setAction(event.target.value)}
                className="mt-1 min-h-10 w-full rounded-xl border border-[var(--gf-border)] bg-white px-2.5 text-xs font-bold text-[var(--gf-ink)]"
              >
                <option value="">All actions</option>
                {facets.actions.map((value) => (
                  <option key={value} value={value}>
                    {humanizeAuditAction(value)}
                  </option>
                ))}
              </select>
            </label>

            <label className="text-[11px] font-bold text-[var(--gf-ink-muted)]">
              Type
              <select
                value={entity}
                onChange={(event) => setEntity(event.target.value)}
                className="mt-1 min-h-10 w-full rounded-xl border border-[var(--gf-border)] bg-white px-2.5 text-xs font-bold text-[var(--gf-ink)]"
              >
                <option value="">All types</option>
                {facets.entities.map((value) => (
                  <option key={value} value={value}>
                    {humanizeAuditEntity(value)}
                  </option>
                ))}
              </select>
            </label>

            <label className="text-[11px] font-bold text-[var(--gf-ink-muted)]">
              Person
              <select
                value={actorId}
                onChange={(event) => setActorId(event.target.value)}
                className="mt-1 min-h-10 w-full rounded-xl border border-[var(--gf-border)] bg-white px-2.5 text-xs font-bold text-[var(--gf-ink)]"
              >
                <option value="">All people</option>
                {facets.actors.map((actor) => (
                  <option key={actor.id} value={actor.id}>
                    {actor.name} (@{actor.username})
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="text-[11px] font-bold text-[var(--gf-ink-muted)]">
              From
              <input
                type="date"
                value={from}
                onChange={(event) => setFrom(event.target.value)}
                className="mt-1 min-h-10 w-full rounded-xl border border-[var(--gf-border)] bg-white px-3 text-xs font-bold"
              />
            </label>
            <label className="text-[11px] font-bold text-[var(--gf-ink-muted)]">
              To
              <input
                type="date"
                value={to}
                onChange={(event) => setTo(event.target.value)}
                className="mt-1 min-h-10 w-full rounded-xl border border-[var(--gf-border)] bg-white px-3 text-xs font-bold"
              />
            </label>
          </div>

          {hasFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="tap-press inline-flex min-h-9 items-center gap-1.5 rounded-full border border-[var(--gf-border)] bg-white px-3 text-[11px] font-bold"
            >
              <FilterX className="h-3.5 w-3.5" />
              Clear filters
            </button>
          )}
        </section>

        {logs.length === 0 ? (
          <div className="card-surface rounded-2xl p-8 text-center text-sm text-[var(--gf-ink-muted)]">
            {hasFilters ? 'No activity matches these filters.' : 'No activity recorded yet.'}
          </div>
        ) : (
          <div className="space-y-3">
            {logs.map((log) => {
              const changes = auditChanges(log.action, log.diff);
              return (
                <article key={log.id} className="card-surface rounded-2xl p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide ${actionTone(
                            log.action,
                          )}`}
                        >
                          {humanizeAuditAction(log.action)}
                        </span>
                        <span className="text-[11px] font-semibold text-[var(--gf-ink-muted)]">
                          {humanizeAuditEntity(log.entity)} · #{log.entityId.slice(0, 8)}
                        </span>
                      </div>
                      {log.summary && (
                        <p className="mt-1.5 text-sm font-semibold text-[var(--gf-ink)]">{log.summary}</p>
                      )}
                      <p className="mt-1 text-xs text-[var(--gf-ink-muted)]">
                        {log.actorName} (@{log.actorUsername}) · {formatLocalDateTime(log.at)}
                      </p>
                    </div>
                  </div>

                  {changes.length > 0 && (
                    <details className="mt-2">
                      <summary className="cursor-pointer text-[11px] font-bold text-[var(--gf-brand-dark)]">
                        View details
                      </summary>
                      <ul className="mt-2 space-y-1.5 rounded-xl bg-[var(--gf-canvas)] p-3 text-[11px]">
                        {changes.map((change, index) => (
                          <li
                            key={`${change.label}-${index}`}
                            className="flex flex-wrap items-baseline gap-1.5"
                          >
                            <span className="font-bold text-[var(--gf-ink)]">{change.label}:</span>
                            {change.before !== null && (
                              <>
                                <span className="text-[var(--gf-ink-muted)]">{change.before}</span>
                                <span aria-hidden="true" className="text-[var(--gf-ink-muted)]">
                                  →
                                </span>
                              </>
                            )}
                            <span className="font-semibold text-[var(--gf-ink)]">{change.after ?? '—'}</span>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>
    </AdminLayout>
  );
}
