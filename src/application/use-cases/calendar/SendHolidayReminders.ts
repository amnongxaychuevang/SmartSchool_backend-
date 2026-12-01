import prisma from '../../../infrastructure/database/PrismaClient';
import { getSocketManager } from '../../../infrastructure/websocket/SocketManager';
import { readAutoAbsenceSettings } from '../../../domain/autoAbsence';
import { holidayReminderText, isReminderDay, reopenDay } from '../../../domain/holidays';
import { schoolDateString, schoolDateValue, addDays } from '../../../domain/schoolTime';

/**
 * Tells every active user (staff, teachers, parents) about an upcoming day off, on
 * the last school day before it. Sent as an in-app notification (bell + live popup);
 * each event is announced once (reminderSentAt), again only if its start date moves.
 */
class SendHolidayReminders {
  async execute(now: Date = new Date()) {
    const today = schoolDateString(now);
    const horizon = addDays(now, 70);

    const [autoAbsence, closures] = await Promise.all([
      prisma.schoolSetting.findUnique({ where: { key: 'autoAbsence' } }),
      prisma.schoolEvent.findMany({
        where: { schoolClosed: true, endDate: { gte: schoolDateValue(now) }, startDate: { lte: schoolDateValue(horizon) } },
        select: { eventId: true, titleEn: true, titleLo: true, startDate: true, endDate: true, reminderSentAt: true },
        orderBy: { startDate: 'asc' },
      }),
    ]);
    // The school week from the attendance settings (default Monday-Friday), minus closures.
    const { schoolDays } = readAutoAbsenceSettings(autoAbsence?.value);
    const ranges = closures.map((c) => [schoolDateString(c.startDate), schoolDateString(c.endDate)] as const);
    const isSchoolDay = (ymd: string) =>
      schoolDays.includes(new Date(`${ymd}T12:00:00Z`).getUTCDay()) && !ranges.some(([s, e]) => ymd >= s && ymd <= e);

    const due = closures.filter((c) => !c.reminderSentAt && isReminderDay(today, schoolDateString(c.startDate), isSchoolDay));
    if (!due.length) return { announced: 0, recipients: 0 };

    const users = await prisma.user.findMany({ where: { isActive: true }, select: { userId: true } });
    const socket = getSocketManager();
    for (const event of due) {
      const start = schoolDateString(event.startDate);
      const end = schoolDateString(event.endDate);
      const text = holidayReminderText({ titleLo: event.titleLo, titleEn: event.titleEn, start, end }, reopenDay(end, isSchoolDay));
      // Mark first, so a crash part-way never sends the same reminder twice.
      const claimed = await prisma.schoolEvent.updateMany({
        where: { eventId: event.eventId, reminderSentAt: null },
        data: { reminderSentAt: now },
      });
      if (!claimed.count) continue;
      await prisma.notification.createMany({
        data: users.map((u) => ({
          recipientUserId: u.userId,
          type: 'general' as const,
          channel: 'app_push' as const,
          status: 'sent' as const,
          deliveredAt: now,
          titleLo: text.titleLo,
          titleEn: text.titleEn,
          messageLo: text.messageLo,
          messageEn: text.messageEn,
        })),
      });
      // Live popup for everyone signed in right now (every socket is authenticated).
      socket?.toAll('new-notification', { type: 'general', ...text, sentAt: now.toISOString() });
    }
    return { announced: due.length, recipients: users.length };
  }
}

export default SendHolidayReminders;
