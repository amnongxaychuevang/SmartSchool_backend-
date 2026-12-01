import prisma from '../database/PrismaClient';
import { isHolidayReminderDue, readHolidayReminderSettings } from '../../domain/holidays';
import SendHolidayReminders from '../../application/use-cases/calendar/SendHolidayReminders';
import { startDailyJob } from './dailyJob';

const sendHolidayReminders = new SendHolidayReminders();

/** Once a day after the send time: announces days off starting after the next non-school days. */
export function startHolidayReminderJob() {
  return startDailyJob(
    'HolidayReminders',
    async (now) => {
      const row = await prisma.schoolSetting.findUnique({ where: { key: 'holidayReminder' } });
      return isHolidayReminderDue(now, readHolidayReminderSettings(row?.value));
    },
    (now) => sendHolidayReminders.execute(now),
  );
}
