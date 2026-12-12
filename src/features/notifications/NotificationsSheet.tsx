import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CheckCheck, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { NotificationDTO } from '../../../shared/contracts.ts';
import { apiFetch } from '../../lib/api.ts';
import { hapticTap } from '../../lib/haptics.ts';
import { Sheet } from '../../ui/Sheet.tsx';
import { useAuthStore } from '../auth/auth.store.ts';

interface NotificationsResponse {
  notifications: NotificationDTO[];
  unreadCount: number;
}

export function NotificationBellButton() {
  const user = useAuthStore((s) => s.user);
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const { data, refetch } = useQuery<NotificationsResponse>({
    queryKey: ['notifications', user?.id],
    enabled: Boolean(user),
    refetchInterval: 30_000,
    queryFn: () => apiFetch<NotificationsResponse>('/notifications'),
  });

  const markReadMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/notifications/${id}/read`, { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notifications', user?.id] });
    },
  });

  const markAllMutation = useMutation({
    mutationFn: () => apiFetch('/notifications/read-all', { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notifications', user?.id] });
    },
  });

  const unreadCount = data?.unreadCount ?? 0;
  const notifications = data?.notifications ?? [];

  const handleOpenItem = (item: NotificationDTO) => {
    hapticTap();
    if (!item.readAt) {
      markReadMutation.mutate(item.id);
    }
    setOpen(false);
    if (item.url) {
      navigate(item.url);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => {
          hapticTap();
          setOpen(true);
          void refetch();
        }}
        aria-label={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : 'Notifications'}
        className="tap-press relative inline-flex min-h-10 min-w-10 items-center justify-center rounded-full border border-[var(--gf-border)] bg-white/80 text-[var(--gf-ink)] hover:bg-white"
      >
        <Bell className="h-4 w-4" />
        {unreadCount > 0 && (
          <span className="absolute -end-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-extrabold text-white tabular-nums shadow-xs">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} title="Notifications">
        <div className="space-y-3">
          {unreadCount > 0 && (
            <div className="flex justify-end">
              <button
                type="button"
                disabled={markAllMutation.isPending}
                onClick={() => markAllMutation.mutate()}
                className="tap-press inline-flex min-h-9 items-center gap-1.5 rounded-full border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3 text-xs font-bold text-[var(--gf-brand-dark)] disabled:opacity-50"
              >
                <CheckCheck className="h-3.5 w-3.5" />
                Mark all read
              </button>
            </div>
          )}

          {notifications.length === 0 ? (
            <div className="rounded-2xl bg-[var(--gf-canvas)] p-6 text-center text-xs font-semibold text-[var(--gf-ink-muted)]">
              No notifications yet. Order updates and delivery alerts appear here.
            </div>
          ) : (
            <div className="max-h-[60dvh] space-y-2 overflow-y-auto pe-1">
              {notifications.map((item) => {
                const unread = !item.readAt;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleOpenItem(item)}
                    className={`tap-press flex w-full items-start justify-between gap-2 rounded-2xl border p-3 text-start transition-colors ${
                      unread
                        ? 'border-[var(--gf-brand-border)] bg-[var(--gf-brand-soft)]/70'
                        : 'border-[var(--gf-border)] bg-[var(--gf-canvas)]/60'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        {unread && <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--gf-brand)]" />}
                        <p className="truncate text-xs font-extrabold text-[var(--gf-ink)]">{item.title}</p>
                      </div>
                      <p className="mt-0.5 text-xs text-[var(--gf-ink)]">{item.body}</p>
                      <p className="mt-1 text-[10px] font-semibold text-[var(--gf-ink-muted)]">
                        {new Date(item.createdAt).toLocaleString()}
                      </p>
                    </div>
                    {item.url && <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-[var(--gf-ink-muted)]" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </Sheet>
    </>
  );
}
