import prisma from '../database/PrismaClient';
import schoolEventRepository from '../repositories/SchoolEventRepository';
import { startOfSchoolDay, addDays } from '../../domain/schoolTime';

import type { Permission } from '../../domain/permissions';

// Admin dashboard widgets: sent only to staff allowed to see them (finance figures
// to finance.view, the rest to dashboard.view), never to every connected socket.
interface Sender { toPermission(permissions: Permission | Permission[], event: string, payload: unknown): void }

class DashboardEvents {
  private sockets: Sender;

  constructor(sockets: Sender) {
    this.sockets = sockets;
  }

  // Emit finance overview update to all connected clients
  async emitFinanceUpdate() {
    try {
      // "Today" is the school's day (Asia/Vientiane), not the server's: a UTC server
      // would otherwise file 00:00-07:00 Lao time under the previous day.
      const today = startOfSchoolDay();
      const tomorrow = addDays(today, 1);

      const incomeResult = await prisma.topUpRequest.aggregate({
        _sum: { amount: true },
        where: {
          status: 'approved',
          processedAt: { gte: today, lt: tomorrow },
        },
      });

      const expenseResult = await prisma.walletTransaction.aggregate({
        _sum: { amount: true },
        where: {
          transactionType: 'purchase',
          refund: { is: null },
          createdAt: { gte: today, lt: tomorrow },
        },
      });

      const balanceResult = await prisma.walletAccount.aggregate({
        _sum: { balance: true },
      });

      this.sockets.toPermission('finance.view', 'dashboard:finance-updated', {
        incomeToday: Number(incomeResult._sum.amount) || 0,
        expensesToday: Number(expenseResult._sum.amount) || 0,
        currentBalance: Number(balanceResult._sum.balance) || 0,
      });
    } catch (error) {
      console.error('Error emitting finance update:', error);
    }
  }

  // Emit top performers update
  async emitTopPerformersUpdate() {
    try {
      const classes = await prisma.class.findMany({
        select: { classId: true, classNameEn: true, classNameLo: true },
      });

      const classesData = await Promise.all(
        classes.map(async (cls) => {
          const students = await prisma.student.findMany({
            where: { classStudents: { some: { classId: cls.classId } } },
            select: {
              studentId: true,
              fullNameLo: true,
              fullNameEn: true,
            },
          });

          const studentsWithGrades = await Promise.all(
            students.map(async (student) => {
              const avg = await prisma.grade.aggregate({
                _avg: { score: true },
                where: { studentId: student.studentId },
              });
              return {
                ...student,
                averageGrade: Number(avg._avg.score) || 0,
              };
            })
          );

          const topStudents = studentsWithGrades
            .sort((a, b) => b.averageGrade - a.averageGrade)
            .slice(0, 3);

          return {
            className: cls.classNameEn,
            classNameEn: cls.classNameEn,
            classNameLo: cls.classNameLo,
            topStudents,
          };
        })
      );

      this.sockets.toPermission('dashboard.view', 'dashboard:top-performers-updated', { classes: classesData });
    } catch (error) {
      console.error('Error emitting top performers update:', error);
    }
  }

  // Emit announcements update
  async emitAnnouncementsUpdate() {
    try {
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
        },
        where: {
          publishDate: { lte: now },
          OR: [{ expiryDate: null }, { expiryDate: { gte: now } }],
        },
        orderBy: { publishDate: 'desc' },
        take: 5,
      });

      const mapped = announcements.map((a) => ({
        id: a.announcementId,
        titleLo: a.titleLo,
        titleEn: a.titleEn,
        contentLo: a.contentLo,
        contentEn: a.contentEn,
        priority: a.targetAudience === 'all' ? 'high' : 'medium',
        createdAt: a.publishDate,
      }));

      this.sockets.toPermission('dashboard.view', 'dashboard:announcements-updated', { announcements: mapped });
    } catch (error) {
      console.error('Error emitting announcements update:', error);
    }
  }

  // Emit upcoming events update (Term 2: 2027-02-01 to 2027-06-30)
  async emitUpcomingEventsUpdate() {
    try {
      const events = await schoolEventRepository.upcomingForDashboard(5);
      this.sockets.toPermission('dashboard.view', 'dashboard:events-updated', { events });
    } catch (error) {
      console.error('Error emitting events update:', error);
    }
  }

  // Setup periodic updates (every 30 seconds)
  setupPeriodicUpdates() {
    setInterval(async () => {
      try {
        await this.emitFinanceUpdate();
        await this.emitTopPerformersUpdate();
        await this.emitAnnouncementsUpdate();
        await this.emitUpcomingEventsUpdate();
      } catch (error) {
        console.error('Error in periodic dashboard updates:', error);
      }
    }, 30000); // 30 seconds

    // Emit initial data immediately on first connection
    this.emitFinanceUpdate();
    this.emitTopPerformersUpdate();
    this.emitAnnouncementsUpdate();
    this.emitUpcomingEventsUpdate();
  }
}

export default DashboardEvents;
