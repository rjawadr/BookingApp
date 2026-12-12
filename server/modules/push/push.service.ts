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

async function sendEmailFallback(email: string, payload: PushPayload): Promise<boolean> {
  const webhookUrl = process.env.EMAIL_WEBHOOK_URL;
  if (!webhookUrl) {
    console.info(`[Email fallback] To: ${email} | ${payload.title}: ${payload.body}`);
    return false;
  }
  try {
    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: process.env.EMAIL_FROM || 'noreply@instabook.local',
        to: email,
        subject: payload.title,
        text: payload.body,
        url: payload.url,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function notifyUser(userId: string, payload: PushPayload): Promise<{ sent: number; emailed?: boolean }> {
  // Always record in-app notification so the user inbox stays up to date even without push.
  await prisma.notification
    .create({
      data: {
        userId,
        title: payload.title,
        body: payload.body,
        url: payload.url ?? null,
        orderId: payload.orderId ?? null,
      },
    })
    .catch(() => undefined);

  let sent = 0;
  if (ensureVapid()) {
    const subs = await prisma.pushSubscription.findMany({ where: { userId } });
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
          const status =
            typeof err === 'object' && err && 'statusCode' in err ? (err as { statusCode: number }).statusCode : 0;
          if (status === 404 || status === 410) {
            await prisma.pushSubscription.delete({ where: { id: s.id } }).catch(() => undefined);
          }
        }
      }),
    );
  }

  let emailed = false;
  if (sent === 0) {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } }).catch(() => null);
    if (user?.email) {
      emailed = await sendEmailFallback(user.email, payload);
    }
  }

  return { sent, emailed };
}

export async function notifyAdmins(payload: PushPayload): Promise<void> {
  const admins = await prisma.user.findMany({
    where: { role: 'admin', active: true },
    select: { id: true },
  });
  await Promise.all(admins.map((a) => notifyUser(a.id, payload)));
}
