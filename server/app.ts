import compression from 'compression';
import cookieParser from 'cookie-parser';
import express, { type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { authRouter } from './modules/auth/auth.routes.ts';
import { itemsRouter } from './modules/items/items.routes.ts';
import { notificationsRouter } from './modules/notifications/notifications.routes.ts';
import { ordersRouter } from './modules/orders/orders.routes.ts';
import { pushRouter } from './modules/push/push.routes.ts';
import { reportsRouter } from './modules/reports/reports.routes.ts';
import { settingsRouter } from './modules/settings/settings.routes.ts';
import { usersRouter } from './modules/users/users.routes.ts';

export function createApp(options?: { viteMiddleware?: RequestHandler }) {
  const app = express();
  const appOrigin = process.env.APP_ORIGIN || 'http://localhost:3000';

  app.set('trust proxy', 1);
  app.use(compression());
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  // Security headers + scoped CORS (iframe-friendly for AI Studio preview)
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    const host = req.get('host');
    const sameHostOrigins = host ? [`https://${host}`, `http://${host}`] : [];
    if (origin && (origin === appOrigin || sameHostOrigins.includes(origin))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,Idempotency-Key');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (process.env.NODE_ENV === 'production') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    if (req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, time: new Date().toISOString() });
  });

  app.use('/api/auth', authRouter);
  app.use('/api', itemsRouter);
  app.use('/api/orders', ordersRouter);
  app.use('/api/users', usersRouter);
  app.use('/api/reports', reportsRouter);
  app.use('/api/push', pushRouter);
  app.use('/api/notifications', notificationsRouter);
  app.use('/api', settingsRouter);

  if (options?.viteMiddleware) {
    app.use(options.viteMiddleware);
  } else {
    const distDir = join(process.cwd(), 'dist');
    if (existsSync(distDir)) {
      // Hashed build files never change, so cache them for a year.
      app.use('/assets', express.static(join(distDir, 'assets'), { immutable: true, maxAge: '1y' }));
      // Everything else (index.html, sw.js, manifest) revalidates so updates arrive.
      app.use(express.static(distDir));
      app.get('*', (req, res, next) => {
        if (req.path.startsWith('/api/')) return next();
        res.sendFile(join(distDir, 'index.html'));
      });
    }
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}
