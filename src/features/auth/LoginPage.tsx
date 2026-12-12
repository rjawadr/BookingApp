import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Lock, User, WifiOff } from 'lucide-react';
import { ApiError } from '../../lib/api.ts';
import { hapticSuccess, hapticTap } from '../../lib/haptics.ts';
import { useAuthStore } from './auth.store.ts';

export function LoginPage() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const { login, offlineExpired } = useAuthStore();
  const navigate = useNavigate();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    hapticTap();
    setError(null);
    if (!navigator.onLine) {
      setError('You are offline. Sign in once while online to unlock offline booking.');
      return;
    }
    setLoading(true);
    try {
      const user = await login(username.trim(), password);
      hapticSuccess();
      navigate(user.role === 'admin' ? '/admin' : user.role === 'dispatcher' ? '/dispatch' : '/', {
        replace: true,
      });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not connect. Check your internet and try again.');
    } finally {
      setLoading(false);
    }
  };

  const quickFill = (u: string, p: string) => {
    hapticTap();
    setUsername(u);
    setPassword(p);
    setError(null);
  };

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center px-4 py-8">
      <div className="animate-spring-in w-full max-w-md space-y-5">
        <div className="px-1 text-center">
          <img
            src="/brand/instabook-logo.png"
            alt="InstaBook"
            className="mx-auto h-14 w-auto object-contain"
          />
          <p className="mt-2.5 text-sm font-medium leading-relaxed text-[var(--gf-ink-muted)]">
            Book orders even without internet. They are sent automatically when the signal returns.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="card-surface space-y-4 rounded-[28px] p-6">
          <div>
            <h2 className="type-heading text-lg font-extrabold text-[var(--gf-ink)]">Sign in</h2>
            <p className="mt-0.5 text-xs text-[var(--gf-ink-muted)]">
              You need internet only for the first sign-in. After that, the app works without internet for 14 days.
            </p>
          </div>

          {offlineExpired && (
            <div className="rounded-2xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-semibold text-amber-900">
              Your 14 days without internet have ended. Please sign in again while connected.
            </div>
          )}

          {typeof navigator !== 'undefined' && !navigator.onLine && (
            <div className="flex items-center gap-2 rounded-2xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-semibold text-amber-900">
              <WifiOff className="h-4 w-4 shrink-0" />
              <span>This phone has no internet. Connect to sign in.</span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-2xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs font-bold text-red-900"
            >
              {error}
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="username" className="block text-xs font-bold text-[var(--gf-ink)]">
              Username
            </label>
            <div className="relative">
              <User className="pointer-events-none absolute start-3.5 top-3.5 h-4 w-4 text-[var(--gf-ink-muted)]" />
              <input
                id="username"
                type="text"
                autoComplete="username"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="e.g. ali.raza"
                className="min-h-12 w-full rounded-2xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] ps-10 pe-3.5 text-sm font-medium text-[var(--gf-ink)]"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="password" className="block text-xs font-bold text-[var(--gf-ink)]">
              Password
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute start-3.5 top-3.5 h-4 w-4 text-[var(--gf-ink-muted)]" />
              <input
                id="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="min-h-12 w-full rounded-2xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] ps-10 pe-3.5 text-sm font-medium text-[var(--gf-ink)]"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="tap-press min-h-12 w-full rounded-2xl bg-[var(--gf-brand)] px-4 text-sm font-extrabold text-white shadow-sm hover:bg-[var(--gf-brand-dark)] disabled:opacity-60"
          >
            {loading ? 'Signing in…' : 'Sign in'}
          </button>
        </form>

        {import.meta.env.DEV && (
          <div className="card-surface rounded-2xl p-4 text-xs text-[var(--gf-ink-muted)]">
            <p className="mb-2.5 font-bold text-[var(--gf-ink)]">Demo accounts (development only)</p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => quickFill('ali.raza', 'booker123')}
                className="tap-press min-h-10 rounded-full border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3.5 font-semibold text-[var(--gf-ink)] hover:border-[var(--gf-brand)]"
              >
                Booker: ali.raza
              </button>
              <button
                type="button"
                onClick={() => quickFill('bilal.khan', 'booker123')}
                className="tap-press min-h-10 rounded-full border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3.5 font-semibold text-[var(--gf-ink)] hover:border-[var(--gf-brand)]"
              >
                Booker: bilal.khan
              </button>
              <button
                type="button"
                onClick={() => quickFill('usman.dispatch', 'dispatch123')}
                className="tap-press min-h-10 rounded-full border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3.5 font-semibold text-[var(--gf-ink)] hover:border-[var(--gf-brand)]"
              >
                Dispatcher: usman.dispatch
              </button>
              <button
                type="button"
                onClick={() => quickFill('admin', 'admin123')}
                className="tap-press min-h-10 rounded-full border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3.5 font-semibold text-[var(--gf-ink)] hover:border-[var(--gf-brand)]"
              >
                Admin: admin
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
