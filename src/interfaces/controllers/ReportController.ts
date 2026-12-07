import GetAttendanceReport from '../../application/use-cases/reports/GetAttendanceReport';
import NotifyAbsence from '../../application/use-cases/reports/NotifyAbsence';
import prisma from '../../infrastructure/database/PrismaClient';
import punctualityRepository from '../../infrastructure/repositories/PunctualityRepository';
import settingsRepository from '../../infrastructure/repositories/SettingsRepository';
import { readAttendanceScanSettings } from '../../domain/attendanceScan';
import { startOfSchoolDay, schoolDateValue, addDays } from '../../domain/schoolTime';

const getAttendanceReport = new GetAttendanceReport();
const notifyAbsence = new NotifyAbsence();

class ReportController {
  // GET /reports/attendance?range=today|7d|30d
  // GET /reports/punctuality?month=YYYY-MM&classId= — who came late / left early this month, and by how much.
  async punctuality(req, res, next) {
    try {
      const settings = readAttendanceScanSettings(await settingsRepository.get('attendanceScan'));
      const report = await punctualityRepository.monthlyPunctuality(String(req.query.month), settings, req.query.classId ? Number(req.query.classId) : undefined);
      // The school day the minutes are measured against (report viewers may not read settings).
      const { schoolStart, schoolEnd, lunchBreak, lunchStart, lunchEnd } = settings;
      res.json({ success: true, data: { ...report, schoolStart, schoolEnd, lunchBreak, lunchStart, lunchEnd } });
    } catch (error) {
      next(error);
    }
  }

  async attendance(req, res, next) {
    try {
      const data = await getAttendanceReport.execute(req.query.range ?? 'today');
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }

  // POST /reports/attendance/notify  { studentId, date }
  async notifyAbsence(req, res, next) {
    try {
      const { studentId, date } = req.body;
      const data = await notifyAbsence.execute(studentId, date);
      res.status(201).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }
  // GET /reports/shop-sales?from=2026-10-01&to=2026-10-19
  async shopSales(req, res, next) {
    try {
      const { from, to } = req.query;

      // Whole days on the school's clock (Vientiane), whatever time zone the server runs in.
      const dateFrom = from ? startOfSchoolDay(schoolDateValue(String(from))) : startOfSchoolDay();
      const lastDay = to ? startOfSchoolDay(schoolDateValue(String(to))) : dateFrom;
      const dateTo = new Date(addDays(lastDay, 1).getTime() - 1);

      const rows = await prisma.walletTransaction.groupBy({
        by: ['shopId'],
        where: {
          transactionType: 'purchase',
          refund: { is: null }, // refunded sales were given back
          shopId: { not: null },
          createdAt: { gte: dateFrom, lte: dateTo },
        },
        _sum: { amount: true },
        _count: { _all: true },
      });

      const shopIds = rows.map(r => r.shopId).filter(Boolean) as number[];
      const shops = await prisma.shop.findMany({
        where: { shopId: { in: shopIds } },
        select: { shopId: true, shopNameEn: true, shopNameLo: true, locationEn: true, locationLo: true },
      });
      const shopMap = Object.fromEntries(shops.map(s => [s.shopId, s]));

      const summary = rows.map(r => ({
        shopId: r.shopId,
        shop: shopMap[r.shopId!] || null,
        totalAmount: Number(r._sum.amount || 0),
        transactionCount: r._count._all,
      })).sort((a, b) => b.totalAmount - a.totalAmount);

      const grandTotal = summary.reduce((s, r) => s + r.totalAmount, 0);
      const totalTransactions = summary.reduce((s, r) => s + r.transactionCount, 0);

      // Sales by product (carts only; typed-in amounts have no product), refunded sales excluded.
      const itemRows = await prisma.walletTransactionItem.groupBy({
        by: ['productId', 'nameLo', 'nameEn'],
        where: {
          transaction: {
            transactionType: 'purchase',
            refund: { is: null },
            shopId: { not: null },
            createdAt: { gte: dateFrom, lte: dateTo },
          },
        },
        _sum: { quantity: true, lineTotal: true },
      });
      const productShop = new Map<number, number>(
        (await prisma.shopProduct.findMany({
          where: { productId: { in: itemRows.map((r) => r.productId).filter((id): id is number => id != null) } },
          select: { productId: true, shopId: true },
        })).map((p) => [p.productId, p.shopId]),
      );
      const products = itemRows
        .map((r) => {
          const shopId = r.productId != null ? productShop.get(r.productId) ?? null : null;
          return {
            productId: r.productId,
            nameLo: r.nameLo,
            nameEn: r.nameEn,
            shopId,
            shop: shopId ? shopMap[shopId] ?? null : null,
            quantity: r._sum.quantity ?? 0,
            totalAmount: Number(r._sum.lineTotal ?? 0),
          };
        })
        .sort((a, b) => b.totalAmount - a.totalAmount);

      res.json({
        success: true,
        data: { summary, products, grandTotal, totalTransactions, from: dateFrom, to: dateTo },
      });
    } catch (error) {
      next(error);
    }
  }
}

export default new ReportController();
