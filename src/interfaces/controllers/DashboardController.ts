import GetDashboardStatsUseCase from '../../application/use-cases/dashboard/GetDashboardStatsUseCase';
import prisma from '../../infrastructure/database/PrismaClient';
import { topPerformersForMonth } from '../../infrastructure/repositories/TopPerformersRepository';
import schoolEventRepository from '../../infrastructure/repositories/SchoolEventRepository';
import roleRepository from '../../infrastructure/repositories/RoleRepository';
import { startOfSchoolDay, addDays } from '../../domain/schoolTime';

const getDashboardStatsUseCase = new GetDashboardStatsUseCase();

class DashboardController {
  async stats(req, res, next) {
    try {
      const access = await roleRepository.accessFor(req.user.role);
      const data = await getDashboardStatsUseCase.execute(access?.permissions ?? []);
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }

  async financeOverview(req, res, next) {
    try {
      // "Today" is the school's day (Asia/Vientiane), not the server's: a UTC server
      // would otherwise file 00:00-07:00 Lao time under the previous day.
      const today = startOfSchoolDay();
      const tomorrow = addDays(today, 1);

      // Income: sum of top-up requests approved today (use processedAt)
      const incomeResult = await prisma.topUpRequest.aggregate({
        _sum: { amount: true },
        where: {
          status: 'approved',
          processedAt: {
            gte: today,
            lt: tomorrow,
          },
        },
      });

      // Expenses: sum of wallet transactions (purchases) today
      const expenseResult = await prisma.walletTransaction.aggregate({
        _sum: { amount: true },
        where: {
          transactionType: 'purchase',
          refund: { is: null },
          createdAt: {
            gte: today,
            lt: tomorrow,
          },
        },
      });

      // Current balance: total of all wallet accounts
      const balanceResult = await prisma.walletAccount.aggregate({
        _sum: { balance: true },
      });

      res.json({
        success: true,
        data: {
          incomeToday: Number(incomeResult._sum.amount) || 0,
          expensesToday: Number(expenseResult._sum.amount) || 0,
          currentBalance: Number(balanceResult._sum.balance) || 0,
        },
      });
    } catch (error) {
      next(error);
    }
  }

  // Top 3 of each class from last month's published scores (none that month: no classes).
  async topPerformers(req, res, next) {
    try {
      res.json({ success: true, data: await topPerformersForMonth() });
    } catch (error) {
      next(error);
    }
  }

  async announcements(req, res, next) {
    try {
      const limit = Math.min(parseInt(req.query.limit as string) || 5, 50);
      const now = new Date();

      const announcements = await prisma.announcement.findMany({
        select: {
          announcementId: true,
          titleEn: true,
          titleLo: true,
          contentEn: true,
          contentLo: true,
          targetAudience: true,
          publishDate: true,
          author: { select: { fullNameEn: true, fullNameLo: true } },
        },
        where: {
          publishDate: { lte: now },
          OR: [{ expiryDate: null }, { expiryDate: { gte: now } }],
        },
        orderBy: { publishDate: 'desc' },
        take: limit,
      });

      // Map to expected format with priority based on target audience
      const mapped = announcements.map((a) => ({
        id: a.announcementId,
        titleLo: a.titleLo,
        titleEn: a.titleEn,
        contentLo: a.contentEn, // Note: backend stores in EN, map accordingly
        contentEn: a.contentEn,
        priority: a.targetAudience === 'all' ? 'high' : 'medium',
        createdAt: a.publishDate,
      }));

      res.json({ success: true, data: { announcements: mapped } });
    } catch (error) {
      next(error);
    }
  }

  async upcomingEvents(req, res, next) {
    try {
      const limit = Math.min(parseInt(req.query.limit) || 5, 50);
      const events = await schoolEventRepository.upcomingForDashboard(limit);
      res.json({ success: true, data: { events } });
    } catch (error) {
      next(error);
    }
  }
}

export default new DashboardController();
