import prisma from '../database/PrismaClient';
import shopSalesRepository from '../repositories/ShopSalesRepository';
import { getSocketManager } from '../websocket/SocketManager';
import { SUPER_ROLE } from '../../domain/permissions';
import { schoolDateString, schoolMinutesOfDay, parseClockTime } from '../../domain/schoolTime';
import { startDailyJob } from './dailyJob';
import { isModuleOn } from '../modules/ModuleSettings';

// When the school day ends the finance office pays the shops their takings.
const REMIND_AT = '17:00';
const kip = (n: number) => n.toLocaleString('en-US');

/** Tells the staff who pay the shops how many shops wait for today's money. */
export async function remindShopPayouts(now: Date) {
  // A school that turned shops off has nothing to pay out.
  if (!(await isModuleOn('shops'))) return { waiting: 0 };
  const { shops }= await shopSalesRepository.dayOverview(schoolDateString(now));
  const waiting = shops.filter((s) => s.owed > 0);
  if (!waiting.length) return { waiting: 0 };
  const total = waiting.reduce((s, r) => s + r.owed, 0);
  const users = await prisma.user.findMany({
    where: { isActive: true, role: { portal: 'admin', OR: [{ code: SUPER_ROLE }, { permissions: { some: { permission: 'finance.shop_payouts' } } }] } },
    select: { userId: true },
  });
  const text = {
    titleLo: 'ຮອດເວລາໂອນເງິນໃຫ້ຮ້ານ',
    titleEn: 'Time to pay the shops',
    messageLo: `ມື້ນີ້ມີ ${waiting.length} ຮ້ານລໍຖ້າຮັບເງິນ, ລວມ ${kip(total)} ກີບ.`,
    messageEn: `${waiting.length} shops wait for today's takings, ${kip(total)} LAK in all.`,
    link: '/admin/finance/shop-payouts',
  };
  if (users.length) {
    await prisma.notification.createMany({
      data: users.map((u) => ({ recipientUserId: u.userId, type: 'general' as const, channel: 'app_push' as const, status: 'sent' as const, deliveredAt: now, ...text })),
    });
    const socket = getSocketManager();
    for (const u of users) socket?.toUser(u.userId, 'new-notification', { type: 'general', ...text, sentAt: now.toISOString() });
  }
  return { waiting: waiting.length, total, recipients: users.length };
}

export function startShopPayoutReminderJob() {
  return startDailyJob(
    'ShopPayoutReminder',
    async (now) => schoolMinutesOfDay(now) >= parseClockTime(REMIND_AT),
    remindShopPayouts,
  );
}
