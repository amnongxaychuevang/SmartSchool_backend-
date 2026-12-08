import webpush from 'web-push';
import prisma from '../database/PrismaClient';
import { PUSH_EVENTS, pushMessageFor, type PushLang, type PushPortal } from '../../domain/pushMessage';

/**
 * Notifications on the phone while EduSmart is closed (Web Push, works for the installed app on
 * Android and on iPhone from iOS 16.4). Needs VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY; without them
 * push is off and the app still gets its notifications in the bell.
 * Generate the keys once with: npx web-push generate-vapid-keys
 */
class WebPushService {
  private readonly enabled: boolean;

  constructor() {
    const publicKey = process.env.VAPID_PUBLIC_KEY?.trim();
    const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
    this.enabled = !!(publicKey && privateKey);
    if (this.enabled) {
      webpush.setVapidDetails(process.env.VAPID_SUBJECT?.trim() || 'mailto:admin@localhost', publicKey!, privateKey!);
    } else if (process.env.NODE_ENV === 'production') {
      console.warn('[WebPush] VAPID keys are not set: phone notifications are off.');
    }
  }

  /** The key browsers need to subscribe; null when push is off. */
  publicKey(): string | null {
    return this.enabled ? process.env.VAPID_PUBLIC_KEY!.trim() : null;
  }

  isPushEvent(event: string): boolean {
    return this.enabled && (PUSH_EVENTS as readonly string[]).includes(event);
  }

  /** Sends one socket event to the phones of these users. Never throws. */
  async notifyUsers(userIds: number[], event: string, payload: unknown): Promise<void> {
    if (!this.isPushEvent(event) || userIds.length === 0) return;
    await this.send({ userId: { in: userIds } }, event, payload);
  }

  /** Sends one socket event to every signed-up phone (school-wide notices). Never throws. */
  async notifyAll(event: string, payload: unknown): Promise<void> {
    if (!this.isPushEvent(event)) return;
    await this.send({}, event, payload);
  }

  private async send(where: { userId?: { in: number[] } }, event: string, payload: unknown) {
    try {
      const users = await prisma.user.findMany({
        where: { ...where, isActive: true, pushSubscriptions: { some: {} } },
        select: {
          langPref: true,
          role: { select: { portal: true } },
          pushSubscriptions: { select: { subscriptionId: true, endpoint: true, p256dh: true, auth: true } },
        },
      });
      const jobs: Promise<void>[] = [];
      for (const user of users) {
        const message = pushMessageFor(event, payload, user.langPref as PushLang, (user.role?.portal ?? null) as PushPortal | null);
        if (!message) continue;
        const body = JSON.stringify(message);
        for (const sub of user.pushSubscriptions) jobs.push(this.deliver(sub, body));
      }
      await Promise.all(jobs);
    } catch (err: any) {
      console.error('[WebPush] send failed:', err?.message);
    }
  }

  private async deliver(sub: { subscriptionId: number; endpoint: string; p256dh: string; auth: string }, body: string) {
    try {
      // urgency high: wake the phone (arrivals, bus, chat); TTL 12 h: an old notice is no longer news.
      await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, body, { TTL: 12 * 3600, urgency: 'high' });
      await prisma.pushSubscription.update({ where: { subscriptionId: sub.subscriptionId }, data: { lastSentAt: new Date() } }).catch(() => null);
    } catch (err: any) {
      // 404/410: the phone unsubscribed or the app was removed; forget it.
      if (err?.statusCode === 404 || err?.statusCode === 410) {
        await prisma.pushSubscription.delete({ where: { subscriptionId: sub.subscriptionId } }).catch(() => null);
      } else {
        console.warn(`[WebPush] subscription ${sub.subscriptionId}: ${err?.statusCode ?? ''} ${err?.message ?? err}`);
      }
    }
  }
}

export default new WebPushService();
