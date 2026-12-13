import { useLiveQuery } from 'dexie-react-hooks';
import {
  BarChart3,
  ClipboardList,
  Download,
  Info,
  LayoutGrid,
  PlusCircle,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  Truck,
  Wallet,
} from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { db } from '../lib/db.ts';
import { usePwaStore } from '../lib/pwa.ts';
import { useAuthStore } from '../features/auth/auth.store.ts';
import { useCartStore } from '../features/booking/cart.store.ts';
import { NotificationBellButton } from '../features/notifications/NotificationsSheet.tsx';
import { SyncBadge } from './SyncBadge.tsx';

export function AppShell({
  title,
  children,
  wide = false,
  onSynced,
}: {
  title?: string;
  children: ReactNode;
  wide?: boolean;
  onSynced?: () => void;
}) {
  const user = useAuthStore((s) => s.user);
  const cartLines = useCartStore((s) => s.lines);
  const { needRefresh, applyUpdate, installPrompt, dismissedInstall, triggerInstall, dismissInstall, storagePersisted } =
    usePwaStore();
  const location = useLocation();
  const headerRef = useRef<HTMLElement>(null);

  // Publish the live header height so sticky page elements (catalog search,
  // banners, etc.) can sit directly below it on every screen size.
  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const root = document.documentElement;
    const sync = () => root.style.setProperty('--app-header-height', `${el.offsetHeight}px`);
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--app-header-height');
    };
  }, []);

  const outboxCount = useLiveQuery(() => db.outbox.count(), [], 0);
  const cartCount = cartLines.reduce((sum, l) => sum + l.qty, 0);
  const widthClass = wide ? 'max-w-5xl' : 'max-w-2xl lg:max-w-4xl';

  const navItems =
    user?.role === 'dispatcher'
      ? [
          {
            to: '/dispatch',
            label: 'Deliveries',
            icon: Truck,
            match: (p: string) => p.startsWith('/dispatch') && p !== '/dispatch/cash',
          },
          { to: '/dispatch/cash', label: 'Cash', icon: Wallet, match: (p: string) => p === '/dispatch/cash' },
          { to: '/about', label: 'Account', icon: Info, match: (p: string) => p === '/about' },
        ]
      : [
          { to: '/', label: 'Dashboard', icon: LayoutGrid, match: (p: string) => p === '/' },
          { to: '/book/items', label: 'Catalog', icon: PlusCircle, match: (p: string) => p.startsWith('/book') },
          { to: '/orders', label: 'Orders', icon: ClipboardList, match: (p: string) => p.startsWith('/orders') },
          { to: '/reports', label: 'Reports', icon: BarChart3, match: (p: string) => p === '/reports' },
          ...(user?.role === 'admin'
            ? [{ to: '/admin', label: 'Admin', icon: ShieldCheck, match: (p: string) => p.startsWith('/admin') }]
            : []),
        ];

  const roleLabel = user?.role === 'admin' ? 'Admin' : user?.role === 'dispatcher' ? 'Dispatcher' : 'Booker';

  return (
    <div className="min-h-dvh pb-28 md:pb-12">
      <header ref={headerRef} className="chrome-glass sticky top-0 z-30 border-b">
        <div
          className={`mx-auto flex items-center justify-between gap-2 px-4 py-2.5 sm:gap-3 ${widthClass}`}
        >
          <div className="flex min-w-0 items-center gap-3">
            <Link
              to="/"
              className="tap-press flex h-10 w-12 shrink-0 items-center justify-center rounded-xl"
              aria-label="InstaBook Dashboard"
            >
              <img
                src="/brand/instabook-mark.png"
                alt="InstaBook"
                className="h-9 w-auto object-contain"
              />
            </Link>
            <div className="min-w-0">
              <p className="type-heading truncate text-[15px] font-extrabold text-[var(--gf-ink)]">
                {title || 'InstaBook'}
              </p>
              <p className="truncate text-[11px] font-semibold text-[var(--gf-ink-muted)]">
                {user?.name} · {roleLabel}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {cartCount > 0 && !location.pathname.startsWith('/book/cart') && (
              <Link
                to="/book/cart"
                aria-label={`Cart with ${cartCount} units`}
                className="tap-press inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[var(--gf-brand-border)] bg-[var(--gf-brand-soft)] px-3 text-xs font-extrabold text-[var(--gf-brand-dark)]"
              >
                <ShoppingBag className="h-3.5 w-3.5" />
                <span className="tabular-nums">{cartCount}</span>
              </Link>
            )}
            <SyncBadge onSynced={onSynced} />
            <NotificationBellButton />
            <Link
              to="/about"
              aria-label="Phone and alert settings"
              className="tap-press inline-flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-full border border-[var(--gf-border)] bg-white/70 text-[var(--gf-ink-muted)] hover:text-[var(--gf-ink)]"
            >
              <Info className="h-4 w-4" />
            </Link>
          </div>
        </div>

        {/* Desktop navigation strip */}
        <nav
          aria-label="Primary navigation"
          className={`mx-auto hidden gap-1.5 px-4 pb-2.5 md:flex ${widthClass}`}
        >
          {navItems.map((item) => {
            const active = item.match(location.pathname);
            const Icon = item.icon;
            return (
              <Link
                key={item.to}
                to={item.to}
                className={`tap-press inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 text-xs font-bold ${
                  active
                    ? 'bg-[var(--gf-brand)] text-white shadow-sm'
                    : 'text-[var(--gf-ink-muted)] hover:bg-black/[0.04] hover:text-[var(--gf-ink)]'
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </header>

      {/* Safe PWA update banner */}
      {needRefresh && (
        <div
          role="status"
          className="border-b border-blue-200 bg-blue-50/95 px-4 py-2.5 text-blue-950 backdrop-blur"
        >
          <div
            className={`mx-auto flex items-center justify-between gap-3 ${widthClass}`}
          >
            <p className="text-xs font-semibold">
              A new InstaBook update is ready. Reload when you finish your current booking.
            </p>
            <button
              type="button"
              onClick={() => void applyUpdate()}
              className="tap-press inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full bg-[var(--gf-brand)] px-3.5 text-xs font-bold text-white"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Reload
            </button>
          </div>
        </div>
      )}

      {/* Storage persistence warning */}
      {outboxCount > 0 && storagePersisted === false && (
        <div className="border-b border-amber-300 bg-amber-50 px-4 py-2 text-amber-950">
          <div className={`mx-auto text-xs font-medium ${widthClass}`}>
            This phone may remove saved orders if storage runs low. Send your {outboxCount} waiting order(s) soon to
            keep them safe.
          </div>
        </div>
      )}

      {/* Optional install prompt */}
      {installPrompt && !dismissedInstall && (
        <div className={`mx-auto mt-3 px-4 ${widthClass}`}>
          <div className="card-surface animate-spring-in flex items-center justify-between gap-3 rounded-2xl p-3.5">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--gf-brand-soft)] text-[var(--gf-brand)]">
                <Download className="h-5 w-5" />
              </div>
              <div>
                <p className="text-xs font-extrabold text-[var(--gf-ink)]">Install InstaBook</p>
                <p className="text-[11px] text-[var(--gf-ink-muted)]">Opens fast and keeps orders safe without internet</p>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={dismissInstall}
                className="tap-press min-h-10 rounded-full px-3 text-xs font-semibold text-[var(--gf-ink-muted)]"
              >
                Later
              </button>
              <button
                type="button"
                onClick={() => void triggerInstall()}
                className="tap-press min-h-10 rounded-full bg-[var(--gf-brand)] px-4 text-xs font-bold text-white"
              >
                Install
              </button>
            </div>
          </div>
        </div>
      )}

      <main className={`mx-auto px-4 pt-4 sm:pt-5 ${widthClass}`}>{children}</main>

      {/* Translucent iOS-style bottom tab bar */}
      <nav
        aria-label="Mobile navigation"
        className="nav-glass pb-safe fixed inset-x-0 bottom-0 z-30 md:hidden"
      >
        <div className="mx-auto flex max-w-2xl items-stretch justify-around px-2 pt-1">
          {navItems.map((item) => {
            const active = item.match(location.pathname);
            const Icon = item.icon;
            return (
              <Link
                key={item.to}
                to={item.to}
                className={`tap-press relative flex min-h-12 min-w-12 flex-1 flex-col items-center justify-center gap-0.5 rounded-2xl px-1 text-[11px] font-bold ${
                  active ? 'text-[var(--gf-brand-dark)]' : 'text-[var(--gf-ink-muted)]'
                }`}
              >
                <span
                  className={`flex h-7 w-11 items-center justify-center rounded-full transition-colors ${
                    active ? 'bg-[var(--gf-brand-soft)]' : ''
                  }`}
                >
                  <Icon className="h-[19px] w-[19px]" />
                </span>
                <span className="max-w-full truncate">{item.label}</span>
                {item.to === '/book/items' && cartCount > 0 && (
                  <span className="absolute top-0.5 ms-7 rounded-full bg-[var(--gf-brand)] px-1.5 text-[10px] font-extrabold text-white tabular-nums shadow-xs">
                    {cartCount}
                  </span>
                )}
                {item.to === '/orders' && outboxCount > 0 && (
                  <span className="absolute top-0.5 ms-7 rounded-full bg-amber-500 px-1.5 text-[10px] font-extrabold text-white tabular-nums shadow-xs">
                    {outboxCount}
                  </span>
                )}
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
