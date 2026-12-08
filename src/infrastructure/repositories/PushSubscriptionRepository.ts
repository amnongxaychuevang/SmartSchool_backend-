import prisma from '../database/PrismaClient';

export interface PushSubscriptionInput {
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string | null;
}

class PushSubscriptionRepository {
  /** One row per device: a phone that signs in as someone else moves to that user. */
  async save(userId: number, sub: PushSubscriptionInput) {
    const data = { userId, p256dh: sub.p256dh, auth: sub.auth, userAgent: sub.userAgent?.slice(0, 255) ?? null };
    await prisma.pushSubscription.upsert({
      where: { endpoint: sub.endpoint },
      create: { endpoint: sub.endpoint, ...data },
      update: data,
    });
  }

  /** Only the user's own device: one user cannot switch off another's phone. */
  async remove(userId: number, endpoint: string) {
    await prisma.pushSubscription.deleteMany({ where: { userId, endpoint } });
  }
}

export default new PushSubscriptionRepository();
