import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Plus, ShieldOff, UserCheck, UserX } from 'lucide-react';
import type { Role, UserDTO } from '../../../shared/contracts.ts';
import { apiFetch, ApiError } from '../../lib/api.ts';
import { useToastStore } from '../../ui/Toast.tsx';
import { AdminLayout } from './AdminLayout.tsx';

interface AdminUserRow extends UserDTO {
  orderCount: number;
  activeDeviceCount: number;
}

const ROLE_LABEL: Record<Role, string> = {
  booker: 'Booker',
  dispatcher: 'Dispatcher',
  admin: 'Admin',
};

export function AdminUsersPage() {
  const queryClient = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState({ username: '', name: '', email: '', password: '', role: 'booker' as Role });

  const { data } = useQuery({
    queryKey: ['admin-users'],
    queryFn: () => apiFetch<{ users: AdminUserRow[] }>('/users'),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch('/users', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          email: form.email.trim() || null,
        }),
      }),
    onSuccess: () => {
      pushToast('Account created', 'success');
      setShowAdd(false);
      setForm({ username: '', name: '', email: '', password: '', role: 'booker' });
      void queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    },
    onError: (err) => pushToast(err instanceof ApiError ? err.message : 'Could not create the account', 'error'),
  });

  const patchMutation = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: { active?: boolean; role?: Role } }) =>
      apiFetch(`/users/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }),
    onSuccess: () => {
      pushToast('Account updated', 'success');
      void queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    },
    onError: (err) => pushToast(err instanceof ApiError ? err.message : 'Could not update the account', 'error'),
  });

  const revokeMutation = useMutation({
    mutationFn: (id: string) => apiFetch<{ revokedCount: number }>(`/users/${id}/revoke-devices`, { method: 'POST' }),
    onSuccess: (res) => {
      pushToast(`Signed out ${res.revokedCount} phone(s)`, 'success');
      void queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    },
    onError: (err) => pushToast(err instanceof ApiError ? err.message : 'Could not sign out the phone(s)', 'error'),
  });

  const users = data?.users ?? [];

  return (
    <AdminLayout>
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h1 className="text-base font-extrabold">People &amp; Roles ({users.length})</h1>
          <button
            type="button"
            onClick={() => setShowAdd((v) => !v)}
            className="tap-press inline-flex min-h-11 items-center gap-1.5 rounded-full bg-[var(--gf-brand)] px-4 text-xs font-extrabold text-white"
          >
            <Plus className="h-4 w-4" />
            Add User
          </button>
        </div>

        {showAdd && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createMutation.mutate();
            }}
            className="grid grid-cols-1 gap-3 rounded-2xl border border-[var(--gf-brand)] bg-white p-4 sm:grid-cols-2"
          >
            <div>
              <label className="text-xs font-bold">Full Name</label>
              <input
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="mt-1 min-h-10 w-full rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-bold">Username</label>
              <input
                required
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value })}
                className="mt-1 min-h-10 w-full rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3 font-mono-code text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-bold">Email (optional, for notification fallback)</label>
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder="user@company.com"
                className="mt-1 min-h-10 w-full rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-bold">Password (at least 6 characters)</label>
              <input
                required
                minLength={6}
                type="password"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                className="mt-1 min-h-10 w-full rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-bold">Role</label>
              <select
                value={form.role}
                onChange={(e) => setForm({ ...form, role: e.target.value as Role })}
                className="mt-1 min-h-10 w-full rounded-xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3 text-sm font-bold"
              >
                <option value="booker">Booker</option>
                <option value="dispatcher">Dispatcher</option>
                <option value="admin">Admin</option>
              </select>
            </div>
            <div className="flex items-end sm:col-span-2">
              <button
                type="submit"
                disabled={createMutation.isPending}
                className="min-h-11 rounded-xl bg-[var(--gf-brand)] px-5 text-xs font-extrabold text-white"
              >
                Create Account
              </button>
            </div>
          </form>
        )}

        <div className="space-y-3">
          {users.map((u) => (
            <div
              key={u.id}
              className="card-surface flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4"
            >
              <div>
                <div className="flex items-center gap-2">
                  <p className="text-sm font-extrabold">{u.name}</p>
                  <span className="rounded-full bg-[var(--gf-canvas)] px-2 py-0.5 text-[11px] font-bold text-[var(--gf-ink-muted)]">
                    {ROLE_LABEL[u.role] ?? u.role}
                  </span>
                  {!u.active && (
                    <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-800">
                      Disabled
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-[var(--gf-ink-muted)]">
                  <span className="font-mono-code">@{u.username}</span>
                  {u.email ? ` · ${u.email}` : ''} · {u.orderCount} orders · {u.activeDeviceCount} phone(s) signed in
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label={`Role for ${u.name}`}
                  value={u.role}
                  onChange={(e) => patchMutation.mutate({ id: u.id, patch: { role: e.target.value as Role } })}
                  className="min-h-10 rounded-xl border border-[var(--gf-border)] bg-white px-2.5 text-xs font-bold"
                >
                  <option value="booker">Booker</option>
                  <option value="dispatcher">Dispatcher</option>
                  <option value="admin">Admin</option>
                </select>
                <button
                  type="button"
                  onClick={() => revokeMutation.mutate(u.id)}
                  className="inline-flex min-h-10 items-center gap-1 rounded-xl border border-[var(--gf-border)] px-3 text-xs font-bold text-[var(--gf-ink)]"
                >
                  <ShieldOff className="h-3.5 w-3.5" />
                  Sign Out Phones
                </button>
                <button
                  type="button"
                  onClick={() => patchMutation.mutate({ id: u.id, patch: { active: !u.active } })}
                  className={`inline-flex min-h-10 items-center gap-1 rounded-xl px-3 text-xs font-bold ${
                    u.active ? 'border border-red-200 text-red-700' : 'bg-[var(--gf-brand)] text-white'
                  }`}
                >
                  {u.active ? <UserX className="h-3.5 w-3.5" /> : <UserCheck className="h-3.5 w-3.5" />}
                  {u.active ? 'Disable' : 'Enable'}
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </AdminLayout>
  );
}
