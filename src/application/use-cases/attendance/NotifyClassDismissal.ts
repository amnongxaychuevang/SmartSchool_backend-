import prisma from '../../../infrastructure/database/PrismaClient';
import { getSocketManager } from '../../../infrastructure/websocket/SocketManager';
import { dismissalNoticeText } from '../../../domain/dismissalNotice';
import { schoolDateString } from '../../../domain/schoolTime';

/**
 * Tells the parents of every student now in the class that it finishes early, so
 * someone is at the gate. Only days from today on are announced (recording a past
 * dismissal is bookkeeping); one notice per parent and child.
 */
class NotifyClassDismissal {
  async execute(input: { classId: number; days: string[]; dismissedAt: string; reason?: string | null; now?: Date }) {
    const today = schoolDateString(input.now ?? new Date());
    const days = [...new Set(input.days)].filter((d) => d >= today).sort();
    if (!days.length) return { recipients: 0 };

    const cls = await prisma.class.findUnique({
      where: { classId: input.classId },
      select: {
        classNameLo: true, classNameEn: true,
        classStudents: {
          where: { leftAt: null, student: { status: 'active' } },
          select: { student: { select: { studentId: true, parentStudents: { select: { parentUserId: true, parent: { select: { isActive: true } } } } } } },
        },
      },
    });
    if (!cls) return { recipients: 0 };

    const text = dismissalNoticeText({ classLo: cls.classNameLo, classEn: cls.classNameEn, days, dismissedAt: input.dismissedAt, reason: input.reason });
    const rows = cls.classStudents.flatMap(({ student }) =>
      student.parentStudents
        .filter((p) => p.parent.isActive)
        .map((p) => ({ recipientUserId: p.parentUserId, studentId: student.studentId })),
    );
    if (!rows.length) return { recipients: 0 };

    const now = new Date();
    await prisma.notification.createMany({
      data: rows.map((r) => ({
        ...r,
        type: 'general' as const,
        channel: 'app_push' as const,
        status: 'sent' as const,
        deliveredAt: now,
        ...text,
      })),
    });
    const socket = getSocketManager();
    for (const parentId of new Set<number>(rows.map((r) => r.recipientUserId))) {
      socket?.toUser(parentId, 'new-notification', { type: 'general', ...text, sentAt: now.toISOString() });
    }
    return { recipients: new Set<number>(rows.map((r) => r.recipientUserId)).size };
  }
}

export default new NotifyClassDismissal();
