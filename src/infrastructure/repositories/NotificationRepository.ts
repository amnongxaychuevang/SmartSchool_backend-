import prisma from '../database/PrismaClient';

class NotificationRepository {
  async findMany({ recipientUserId, studentId, status, search, page = 1, limit = 30 }: any = {}) {
    const skip = (page - 1) * limit;
    const q = typeof search === 'string' ? search.trim() : undefined;
    const where = {
      ...(recipientUserId ? { recipientUserId: parseInt(recipientUserId) } : {}),
      ...(studentId ? { studentId: parseInt(studentId) } : {}),
      ...(status ? { status } : {}),
      ...(q ? {
        OR: [
          { messageEn: { contains: q } },
          { messageLo: { contains: q } },
          { titleEn: { contains: q } },
          { titleLo: { contains: q } },
          { recipient: { fullNameEn: { contains: q } } },
          { recipient: { fullNameLo: { contains: q } } },
        ],
      } : {}),
    };

    const [notifications, total] = await Promise.all([
      prisma.notification.findMany({
        where,
        skip,
        take: limit,
        orderBy: { sentAt: 'desc' },
        include: {
          recipient: { select: { userId: true, fullNameEn: true, fullNameLo: true, role: true } },
          student: { select: { studentId: true, studentCode: true, fullNameEn: true, fullNameLo: true } },
        },
      }),
      prisma.notification.count({ where }),
    ]);

    return { notifications, total, page, limit };
  }

  async create(data) {
    return prisma.notification.create({
      data,
      include: {
        recipient: { select: { userId: true, fullNameEn: true, fullNameLo: true } },
        student: { select: { studentId: true, studentCode: true, fullNameEn: true, fullNameLo: true } },
      },
    });
  }

  async markDelivered(notificationId: number | string) {
    return prisma.notification.update({
      where: { notificationId: parseInt(notificationId as string) },
      data: { status: 'sent', deliveredAt: new Date() },
    });
  }

  async findUserNotifications(userId: number, { unreadOnly = false, page = 1, limit = 20 }: any = {}) {
    const skip = (page - 1) * limit;
    const where: any = {
      recipientUserId: userId,
      ...(unreadOnly ? { isRead: false } : {}),
    };

    const [notifications, total, unreadCount] = await Promise.all([
      prisma.notification.findMany({
        where,
        skip,
        take: limit,
        orderBy: { sentAt: 'desc' },
        include: {
          student: { select: { studentId: true, studentCode: true, fullNameEn: true, fullNameLo: true } },
        },
      }),
      prisma.notification.count({ where }),
      prisma.notification.count({ where: { recipientUserId: userId, isRead: false } }),
    ]);

    return { notifications, total, unreadCount, page, limit };
  }

  async getUnreadCount(userId: number) {
    return prisma.notification.count({
      where: { recipientUserId: userId, isRead: false },
    });
  }

  async markAsRead(notificationId: number, userId: number) {
    return prisma.notification.updateMany({
      where: { notificationId, recipientUserId: userId },
      data: { isRead: true, readAt: new Date() },
    });
  }

  async markAllAsRead(userId: number) {
    return prisma.notification.updateMany({
      where: { recipientUserId: userId, isRead: false },
      data: { isRead: true, readAt: new Date() },
    });
  }

  /** The user deletes one of their own notifications; returns how many rows went (0 or 1). */
  async deleteForUser(notificationId: number, userId: number) {
    const { count } = await prisma.notification.deleteMany({ where: { notificationId, recipientUserId: userId } });
    return count;
  }

  /** The user clears everything they have already read. */
  async deleteReadForUser(userId: number) {
    const { count } = await prisma.notification.deleteMany({ where: { recipientUserId: userId, isRead: true } });
    return count;
  }

  /** Daily clean-up: read ones past readBefore, and any past anyBefore. */
  async purgeOld({ readBefore, anyBefore }: { readBefore: Date; anyBefore: Date }) {
    const { count } = await prisma.notification.deleteMany({
      where: { OR: [{ isRead: true, sentAt: { lt: readBefore } }, { sentAt: { lt: anyBefore } }] },
    });
    return count;
  }
}

export default new NotificationRepository();
