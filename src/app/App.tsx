import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Suspense, lazy, useEffect, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import type { Role } from '../../shared/contracts.ts';
import { usePwaStore } from '../lib/pwa.ts';
import { startForegroundSync } from '../lib/sync-fallback.ts';
import { AboutPage } from '../features/about/AboutPage.tsx';
import { LoginPage } from '../features/auth/LoginPage.tsx';
import { useAuthStore } from '../features/auth/auth.store.ts';
import { CartPage } from '../features/booking/CartPage.tsx';
import { DashboardPage } from '../features/booking/DashboardPage.tsx';
import { OrderReviewPage } from '../features/booking/OrderReviewPage.tsx';
import { OrderSubmittedPage } from '../features/booking/OrderSubmittedPage.tsx';
import { SelectItemsPage } from '../features/booking/SelectItemsPage.tsx';
import { useCartStore } from '../features/booking/cart.store.ts';
import { DispatchOrderDetailPage } from '../features/dispatch/DispatchOrderDetailPage.tsx';
import { DispatchPage } from '../features/dispatch/DispatchPage.tsx';
import { OrderDetailPage } from '../features/orders/OrderDetailPage.tsx';
import { OrdersPage } from '../features/orders/OrdersPage.tsx';
import { BookerReportsPage } from '../features/reports/BookerReportsPage.tsx';
import { ToastHost } from '../ui/Toast.tsx';

// Admin routes are lazy-loaded so Booker devices never load admin JS bundles.
const AdminRoutes = lazy(() => import('../features/admin/AdminRoutes.tsx'));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

function LoadingScreen() {
  return (
    <div className="flex min-h-dvh items-center justify-center p-6 text-sm font-bold text-[var(--gf-ink-muted)]">
      Loading InstaBook…
    </div>
  );
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { user, initialized } = useAuthStore();
  if (!initialized) return <LoadingScreen />;
  if (!user) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

function RequireRole({ roles, children }: { roles: Role[]; children: ReactNode }) {
  const { user, initialized } = useAuthStore();
  if (!initialized) return <LoadingScreen />;
  if (!user) return <Navigate to="/login" replace />;
  if (!roles.includes(user.role)) return <Navigate to="/" replace />;
  return <>{children}</>;
}

function RoleHome() {
  const user = useAuthStore((s) => s.user);
  if (user?.role === 'dispatcher') return <Navigate to="/dispatch" replace />;
  return <DashboardPage />;
}

export function App() {
  const hydrateAuth = useAuthStore((s) => s.hydrate);
  const hydrateCart = useCartStore((s) => s.hydrate);
  const user = useAuthStore((s) => s.user);
  const initPwa = usePwaStore((s) => s.init);

  useEffect(() => {
    initPwa();
    void hydrateAuth();
    void hydrateCart();
  }, [initPwa, hydrateAuth, hydrateCart]);

  useEffect(() => {
    if (!user) return;
    return startForegroundSync(() => {
      void queryClient.invalidateQueries({ queryKey: ['orders'] });
      void queryClient.invalidateQueries({ queryKey: ['booker-report'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-orders'] });
    });
  }, [user]);

  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={user ? <Navigate to="/" replace /> : <LoginPage />} />
          <Route
            path="/"
            element={
              <RequireAuth>
                <RoleHome />
              </RequireAuth>
            }
          />
          <Route
            path="/book/items"
            element={
              <RequireAuth>
                <SelectItemsPage />
              </RequireAuth>
            }
          />
          <Route
            path="/book/cart"
            element={
              <RequireAuth>
                <CartPage />
              </RequireAuth>
            }
          />
          <Route
            path="/book/review"
            element={
              <RequireAuth>
                <OrderReviewPage />
              </RequireAuth>
            }
          />
          <Route
            path="/book/done/:id"
            element={
              <RequireAuth>
                <OrderSubmittedPage />
              </RequireAuth>
            }
          />
          <Route
            path="/orders"
            element={
              <RequireRole roles={['booker', 'admin']}>
                <OrdersPage />
              </RequireRole>
            }
          />
          <Route
            path="/orders/:id"
            element={
              <RequireRole roles={['booker', 'admin']}>
                <OrderDetailPage />
              </RequireRole>
            }
          />
          <Route
            path="/reports"
            element={
              <RequireRole roles={['booker', 'admin']}>
                <BookerReportsPage />
              </RequireRole>
            }
          />
          <Route
            path="/about"
            element={
              <RequireAuth>
                <AboutPage />
              </RequireAuth>
            }
          />
          <Route
            path="/dispatch"
            element={
              <RequireRole roles={['dispatcher', 'admin']}>
                <DispatchPage />
              </RequireRole>
            }
          />
          <Route
            path="/dispatch/orders/:id"
            element={
              <RequireRole roles={['dispatcher', 'admin']}>
                <DispatchOrderDetailPage />
              </RequireRole>
            }
          />
          <Route
            path="/admin/*"
            element={
              <RequireRole roles={['admin']}>
                <Suspense fallback={<LoadingScreen />}>
                  <AdminRoutes />
                </Suspense>
              </RequireRole>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        <ToastHost />
      </BrowserRouter>
    </QueryClientProvider>
  );
}
