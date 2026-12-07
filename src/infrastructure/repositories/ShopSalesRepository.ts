import prisma from '../database/PrismaClient';
import { dailySales, owedFor, type DaySales } from '../../domain/shopSales';
import { addDays, schoolDateString, schoolDateValue, startOfSchoolDay } from '../../domain/schoolTime';

const fail = (message: string, statusCode: number) => Object.assign(new Error(message), { statusCode });

/** The instant a school day (YYYY-MM-DD, Vientiane) starts. */
const dayStart = (ymd: string) => startOfSchoolDay(new Date(`${ymd}T12:00:00+07:00`));

const payoutView = (p: any) => p && ({
  payoutId: p.payoutId,
  shopId: p.shopId,
  date: schoolDateString(p.businessDate),
  salesAmount: Number(p.salesAmount),
  amount: Number(p.amount),
  method: p.method,
  referenceNo: p.referenceNo,
  slipUrl: p.slipUrl,
  note: p.note,
  paidAt: p.paidAt,
  payer: p.payer ?? null,
});

export interface PayoutInput {
  shopId: number;
  date: string;
  amount: number;
  method: 'cash' | 'bank_transfer';
  referenceNo?: string | null;
  note?: string | null;
}

/**
 * Shop takings and the school's daily payouts. Card sales are cashless: the student's
 * wallet is charged and the money sits with the school until it pays the shop.
 */
class ShopSalesRepository {
  /** Net sales per shop and day from `from` to `to` (inclusive, YYYY-MM-DD). */
  async salesByDay(from: string, to: string, shopId?: number): Promise<DaySales[]> {
    const rows = await prisma.walletTransaction.findMany({
      where: {
        transactionType: 'purchase',
        shopId: shopId ?? { not: null },
        createdAt: { gte: dayStart(from), lt: dayStart(schoolDateString(addDays(new Date(`${to}T12:00:00+07:00`), 1))) },
      },
      select: { shopId: true, createdAt: true, amount: true, refund: { select: { transactionId: true } } },
    });
    return dailySales(rows.map((r) => ({ shopId: r.shopId!, createdAt: r.createdAt, amount: Number(r.amount), refunded: !!r.refund })));
  }

  async payoutsBetween(from: string, to: string, shopId?: number) {
    const payouts = await prisma.shopPayout.findMany({
      where: { businessDate: { gte: schoolDateValue(from), lte: schoolDateValue(to) }, ...(shopId ? { shopId } : {}) },
      include: { payer: { select: { fullNameEn: true, fullNameLo: true } } },
      orderBy: { businessDate: 'desc' },
    });
    return payouts.map(payoutView);
  }

  /** Every active shop for one day: its sales, the payout (if made) and what is still owed. */
  async dayOverview(date: string) {
    const [shops, sales, payouts] = await Promise.all([
      prisma.shop.findMany({
        where: { OR: [{ isActive: true }, { transactions: { some: { createdAt: { gte: dayStart(date) } } } }] },
        select: { shopId: true, shopNameLo: true, shopNameEn: true, sellers: { where: { isActive: true }, select: { fullNameLo: true, fullNameEn: true, phoneNumber: true }, take: 1 } },
        orderBy: { shopNameEn: 'asc' },
      }),
      this.salesByDay(date, date),
      this.payoutsBetween(date, date),
    ]);
    const rows = shops.map((s) => {
      const day = sales.find((d) => d.shopId === s.shopId);
      const payout = payouts.find((p) => p.shopId === s.shopId) ?? null;
      const netAmount = day?.netAmount ?? 0;
      return {
        shopId: s.shopId,
        shopNameLo: s.shopNameLo,
        shopNameEn: s.shopNameEn,
        seller: s.sellers[0] ?? null,
        saleCount: day?.saleCount ?? 0,
        refundedCount: day?.refundedCount ?? 0,
        netAmount,
        payout,
        owed: owedFor(netAmount, payout?.amount),
      };
    });
    return {
      date,
      shops: rows,
      totals: {
        netAmount: rows.reduce((s, r) => s + r.netAmount, 0),
        paid: rows.reduce((s, r) => s + (r.payout?.amount ?? 0), 0),
        owed: rows.reduce((s, r) => s + Math.max(0, r.owed), 0),
      },
    };
  }

  /** Days not (fully) paid yet, per shop, over the last `days` days up to today. */
  async outstanding(days = 90, shopId?: number) {
    const to = schoolDateString(new Date());
    const from = schoolDateString(addDays(new Date(), -days));
    const [sales, payouts, shops] = await Promise.all([
      this.salesByDay(from, to, shopId),
      this.payoutsBetween(from, to, shopId),
      prisma.shop.findMany({ select: { shopId: true, shopNameLo: true, shopNameEn: true } }),
    ]);
    const paid = new Map<string, number>(payouts.map((p) => [`${p.shopId}|${p.date}`, Number(p.amount)]));
    const perShop = new Map<number, { shopId: number; days: { date: string; owed: number }[]; owed: number }>();
    for (const d of sales) {
      const owed = owedFor(d.netAmount, paid.get(`${d.shopId}|${d.date}`));
      if (owed === 0) continue;
      const entry = perShop.get(d.shopId) ?? { shopId: d.shopId, days: [], owed: 0 };
      entry.days.push({ date: d.date, owed });
      entry.owed += owed;
      perShop.set(d.shopId, entry);
    }
    const names = new Map<number, { shopNameLo: string; shopNameEn: string }>(shops.map((s) => [s.shopId, s]));
    const rows = [...perShop.values()].map((e) => ({ ...e, shopNameLo: names.get(e.shopId)?.shopNameLo ?? '', shopNameEn: names.get(e.shopId)?.shopNameEn ?? '' }));
    return { from, to, shops: rows, owed: rows.reduce((s, r) => s + r.owed, 0) };
  }

  /**
   * The payout ledger: one row per shop and day that had sales or a payout, newest
   * first, filtered by status (waiting = still owed; paid = a payout was recorded),
   * with totals over the whole filtered set and one page of rows.
   */
  async ledger(q: { from: string; to: string; shopId?: number; status: 'all' | 'waiting' | 'paid'; page: number; limit: number }) {
    const [sales, payouts, shops] = await Promise.all([
      this.salesByDay(q.from, q.to, q.shopId),
      this.payoutsBetween(q.from, q.to, q.shopId),
      prisma.shop.findMany({
        select: { shopId: true, shopNameLo: true, shopNameEn: true, sellers: { where: { isActive: true }, select: { fullNameLo: true, fullNameEn: true, phoneNumber: true }, take: 1 } },
      }),
    ]);
    const shopInfo = new Map<number, (typeof shops)[number]>(shops.map((s) => [s.shopId, s]));
    const keys = new Map<string, { shopId: number; date: string }>();
    for (const d of sales) keys.set(`${d.shopId}|${d.date}`, { shopId: d.shopId, date: d.date });
    for (const p of payouts) keys.set(`${p.shopId}|${p.date}`, { shopId: p.shopId, date: p.date });
    const all = [...keys.values()].map(({ shopId, date }) => {
      const day = sales.find((d) => d.shopId === shopId && d.date === date);
      const payout = payouts.find((p) => p.shopId === shopId && p.date === date) ?? null;
      const netAmount = day?.netAmount ?? 0;
      const s = shopInfo.get(shopId);
      return {
        shopId, date,
        shopNameLo: s?.shopNameLo ?? '', shopNameEn: s?.shopNameEn ?? '', seller: s?.sellers[0] ?? null,
        saleCount: day?.saleCount ?? 0, refundedCount: day?.refundedCount ?? 0, netAmount, payout,
        owed: owedFor(netAmount, payout?.amount),
      };
    });
    const rows = all
      .filter((r) => (q.status === 'waiting' ? r.owed > 0 : q.status === 'paid' ? !!r.payout : true))
      .sort((a, b) => (a.date === b.date ? a.shopNameEn.localeCompare(b.shopNameEn) : a.date < b.date ? 1 : -1));
    return {
      rows: rows.slice((q.page - 1) * q.limit, q.page * q.limit),
      total: rows.length,
      page: q.page,
      limit: q.limit,
      totals: {
        netAmount: rows.reduce((s, r) => s + r.netAmount, 0),
        paid: rows.reduce((s, r) => s + (r.payout?.amount ?? 0), 0),
        owed: rows.reduce((s, r) => s + Math.max(0, r.owed), 0),
      },
    };
  }

  /**
   * One row per shop and day (newest first); without a shop, every shop. `search` matches
   * the shop's name, the payout's reference number or the date (YYYY-MM-DD or DD/MM/YYYY).
   * Totals cover the whole range and shop (not narrowed by the search); `days` is one page of the matches.
   */
  async shopStatement(shopId: number | undefined, from: string, to: string, opts: { search?: string; page?: number; limit?: number } = {}) {
    const page = opts.page ?? 1;
    const limit = opts.limit ?? 15;
    const [sales, payouts, shops] = await Promise.all([
      this.salesByDay(from, to, shopId),
      this.payoutsBetween(from, to, shopId),
      prisma.shop.findMany({ where: shopId ? { shopId } : {}, select: { shopId: true, shopNameLo: true, shopNameEn: true } }),
    ]);
    const shopInfo = new Map<number, (typeof shops)[number]>(shops.map((s) => [s.shopId, s]));
    const keyOf = (date: string, id: number) => `${date}|${id}`;
    const keys = new Map<string, { date: string; shopId: number }>();
    for (const x of [...sales, ...payouts]) keys.set(keyOf(x.date, x.shopId), { date: x.date, shopId: x.shopId });
    const all = [...keys.values()]
      .sort((a, b) => b.date.localeCompare(a.date) || a.shopId - b.shopId)
      .map(({ date, shopId: id }) => {
        const day = sales.find((d) => d.date === date && d.shopId === id);
        const payout = payouts.find((p) => p.date === date && p.shopId === id) ?? null;
        const netAmount = day?.netAmount ?? 0;
        const shop = shopInfo.get(id);
        return {
          date, shopId: id, shopNameLo: shop?.shopNameLo ?? '', shopNameEn: shop?.shopNameEn ?? '',
          saleCount: day?.saleCount ?? 0, refundedCount: day?.refundedCount ?? 0, netAmount, payout, owed: owedFor(netAmount, payout?.amount),
        };
      });
    const q = (opts.search ?? '').toLowerCase();
    const days = !q ? all : all.filter((d) => {
      const [y, m, dd] = d.date.split('-');
      return [d.shopNameLo, d.shopNameEn, d.payout?.referenceNo, d.date, `${dd}/${m}/${y}`]
        .some((v) => !!v && v.toLowerCase().includes(q));
    });
    return {
      from, to,
      days: days.slice((page - 1) * limit, page * limit),
      total: days.length,
      page,
      limit,
      totals: {
        netAmount: all.reduce((s, d) => s + d.netAmount, 0),
        paid: all.reduce((s, d) => s + (d.payout?.amount ?? 0), 0),
        owed: all.reduce((s, d) => s + Math.max(0, d.owed), 0),
      },
    };
  }

  /**
   * Today's card sales at one shop, newest first, with their lines (the POS history), one
   * page at a time: pass the last transactionId seen as `before` for the next page.
   */
  async todaySales(shopId: number, opts: { before?: number; limit?: number } = {}) {
    const limit = Math.min(Math.max(opts.limit ?? 30, 1), 100);
    const sales = await prisma.walletTransaction.findMany({
      where: {
        transactionType: 'purchase', shopId, createdAt: { gte: startOfSchoolDay() },
        ...(opts.before ? { transactionId: { lt: opts.before } } : {}),
      },
      // Ids grow with time, so this is newest first and a stable cursor.
      orderBy: { transactionId: 'desc' },
      take: limit + 1,
      select: {
        transactionId: true, amount: true, createdAt: true, processedBy: true,
        refund: { select: { transactionId: true } },
        items: { select: { nameLo: true, nameEn: true, quantity: true } },
        wallet: { select: { student: { select: { fullNameLo: true, fullNameEn: true, studentCode: true } } } },
      },
    });
    const page = sales.slice(0, limit);
    return {
      sales: page.map((s) => ({
        transactionId: s.transactionId,
        amount: Number(s.amount),
        createdAt: s.createdAt,
        processedBy: s.processedBy,
        refunded: !!s.refund,
        student: s.wallet.student,
        items: s.items,
      })),
      nextCursor: sales.length > limit ? page[page.length - 1]!.transactionId : null,
    };
  }

  /** Today's totals at one shop over every sale (not just a page): refunded sales left out. */
  async todayTotals(shopId: number) {
    const agg = await prisma.walletTransaction.aggregate({
      where: { transactionType: 'purchase', shopId, createdAt: { gte: startOfSchoolDay() }, refund: { is: null } },
      _count: { _all: true },
      _sum: { amount: true },
    });
    return { saleCount: agg._count._all, netAmount: Number(agg._sum.amount ?? 0) };
  }

  /** Records that the shop was paid for a day. The day's net sales are kept for reference. */
  async createPayout(input: PayoutInput, paidBy: number) {
    const shop = await prisma.shop.findUnique({ where: { shopId: input.shopId }, select: { shopId: true } });
    if (!shop) throw fail('Shop not found', 404);
    const [day] = await this.salesByDay(input.date, input.date, input.shopId);
    try {
      const payout = await prisma.shopPayout.create({
        data: {
          shopId: input.shopId,
          businessDate: schoolDateValue(input.date),
          salesAmount: day?.netAmount ?? 0,
          amount: input.amount,
          method: input.method,
          referenceNo: input.referenceNo || null,
          note: input.note || null,
          paidBy,
        },
        include: { payer: { select: { fullNameEn: true, fullNameLo: true } } },
      });
      return payoutView(payout);
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002') throw fail('This shop was already paid for that day', 409);
      throw err;
    }
  }

  async findPayout(payoutId: number) {
    const payout = await prisma.shopPayout.findUnique({ where: { payoutId } });
    if (!payout) throw fail('Payout not found', 404);
    return payout;
  }

  async deletePayout(payoutId: number) {
    const payout = await this.findPayout(payoutId);
    await prisma.shopPayout.delete({ where: { payoutId } });
    return payoutView(payout);
  }

  async setSlip(payoutId: number, slipUrl: string | null) {
    const before = await this.findPayout(payoutId);
    const payout = await prisma.shopPayout.update({ where: { payoutId }, data: { slipUrl }, include: { payer: { select: { fullNameEn: true, fullNameLo: true } } } });
    return { payout: payoutView(payout), previousUrl: before.slipUrl };
  }

  /** Active users who sell at the shop (they hear about its payouts). */
  async sellerIds(shopId: number) {
    const users = await prisma.user.findMany({ where: { posShopId: shopId, isActive: true }, select: { userId: true } });
    return users.map((u) => u.userId);
  }
}

export default new ShopSalesRepository();
