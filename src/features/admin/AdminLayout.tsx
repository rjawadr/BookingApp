import type { ReactNode } from 'react';
import { BarChart3, ClipboardCheck, History, Package, Settings, Users } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { hapticTap } from '../../lib/haptics.ts';
import { AppShell } from '../../ui/AppShell.tsx';

export function AdminLayout({ children, onSynced }: { children: ReactNode; onSynced?: () => void }) {
  const { pathname } = useLocation();
  const links = [
    { to: '/admin', label: 'Orders', icon: ClipboardCheck, active: pathname === '/admin' || pathname === '/admin/orders' },
    { to: '/admin/reports', label: 'Reports', icon: BarChart3, active: pathname === '/admin/reports' },
    { to: '/admin/audit', label: 'Activity', icon: History, active: pathname === '/admin/audit' },
    { to: '/admin/items', label: 'Items', icon: Package, active: pathname === '/admin/items' },
    { to: '/admin/users', label: 'People', icon: Users, active: pathname === '/admin/users' },
    { to: '/admin/settings', label: 'Settings', icon: Settings, active: pathname === '/admin/settings' },
  ];

  return (
    <AppShell title="InstaBook Admin" wide onSynced={onSynced}>
      <div className="space-y-4">
        <nav aria-label="Admin sections" className="grid grid-cols-3 gap-2 sm:flex sm:flex-wrap">
          {links.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.to}
                to={item.to}
                onClick={hapticTap}
                aria-current={item.active ? 'page' : undefined}
                className={`tap-press inline-flex min-h-11 min-w-0 items-center justify-center gap-1 rounded-full px-1.5 text-xs font-extrabold sm:shrink-0 sm:gap-1.5 sm:px-4 ${
                  item.active
                    ? 'bg-[var(--gf-brand)] text-white shadow-sm'
                    : 'card-surface text-[var(--gf-ink-muted)] hover:text-[var(--gf-ink)]'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </Link>
            );
          })}
        </nav>
        {children}
      </div>
    </AppShell>
  );
}
