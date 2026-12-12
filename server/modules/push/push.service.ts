import * as webpush from 'web-push';
import { prisma } from '../../lib/prisma.ts';

export interface PushPayload {
  title: string;
  body: string;
  orderId?: string;
  url?: string;
}

let vapidConfigured = false;

export function getVapidPublicKey(): string | null {
  return process.env.VAPID_PUBLIC || process.env.VITE_VAPID_PUBLIC_KEY || null;
}

function ensureVapid(): boolean {
  if (vapidConfigured) return true;
  const pub = getVapidPublicKey();
  const priv = process.env.VAPID_PRIVATE;
  if (!pub || !priv) return false;
  const subject = process.env.VAPID_SUBJECT || 'mailto:admin@instabook.local';
  webpush.setVapidDetails(subject, pub, priv);
  vapidConfigured = true;
  return true;
}

export async function notifyUser(userId: string, payload: PushPayload): Promise<{ sent: number }> {
  if (!ensureVapid()) return { sent: 0 };
  const subs = await prisma.pushSubscription.findMany({ where: { userId } });
  let sent = 0;

  await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify(payload),
          { TTL: 60 * 60 * 24, urgency: 'high' },
        );
        sent += 1;
      } catch (err: unknown) {
        const status = typeof err === 'object' && err && 'statusCode' in err ? (err as { statusCode: number }).statusCode : 0;
        if (status === 404 || status === 410) {
          await prisma.pushSubscription.delete({ where: { id: s.id } }).catch(() => undefined);
        }
      }
    }),
  );

  return { sent };
}

export async function notifyAdmins(payload: PushPayload): Promise<void> {
  const admins = await prisma.user.findMany({
    where: { role: 'admin', active: true },
    select: { id: true },
  });
  await Promise.all(admins.map((a) => notifyUser(a.id, payload)));
}
