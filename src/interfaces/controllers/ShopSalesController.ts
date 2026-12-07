import shopSalesRepository from '../../infrastructure/repositories/ShopSalesRepository';
import posRepository from '../../infrastructure/repositories/PosRepository';
import auditLogRepository from '../../infrastructure/repositories/AuditLogRepository';
import prisma from '../../infrastructure/database/PrismaClient';
import { getSocketManager } from '../../infrastructure/websocket/SocketManager';
import { saveSlip, removePhoto } from '../../infrastructure/storage/PhotoStorage';
import { schoolDateString } from '../../domain/schoolTime';

const fail = (message: string, statusCode: number) => Object.assign(new Error(message), { statusCode });
const kip = (n: number) => n.toLocaleString('en-US');

/** A seller always reads their own shop; other staff name it (?shopId=). */
async function readableShop(req): Promise<number> {
  const bound = await posRepository.boundShopId(req.user.userId);
  if (bound) return bound;
  const shopId = Number(req.query.shopId);
  if (!Number.isInteger(shopId) || shopId <= 0) throw fail('Choose a shop', 400);
  return shopId;
}

/** In-app notice (bell + live popup) to the shop's sellers. */
async function notifySellers(shopId: number, text: { titleLo: string; titleEn: string; messageLo: string; messageEn: string }) {
  const ids = await shopSalesRepository.sellerIds(shopId);
  if (!ids.length) return;
  const now = new Date();
  await prisma.notification.createMany({
    data: ids.map((recipientUserId) => ({
      recipientUserId, type: 'general' as const, channel: 'app_push' as const, status: 'sent' as const, deliveredAt: now,
      link: '/admin/finance/my-sales', ...text,
    })),
  });
  const socket = getSocketManager();
  for (const id of ids) socket?.toUser(id, 'new-notification', { type: 'general', ...text, link: '/admin/finance/my-sales', sentAt: now.toISOString() });
}

class ShopSalesController {
  // GET /shop-payouts/day?date= — every shop's takings for a day and whether it was paid.
  async day(req, res, next) {
    try {
      const date = typeof req.query.date === 'string' ? req.query.date : schoolDateString(new Date());
      res.json({ success: true, data: await shopSalesRepository.dayOverview(date) });
    } catch (error) {
      next(error);
    }
  }

  // GET /shop-payouts?from=&to=&shopId=&status=&page=&limit= — the payout ledger (shop × day).
  async ledger(req, res, next) {
    try {
      const { from, to, shopId, status, page, limit } = req.query;
      res.json({ success: true, data: await shopSalesRepository.ledger({ from, to, shopId: shopId ? Number(shopId) : undefined, status: status ?? 'waiting', page: Number(page ?? 1), limit: Number(limit ?? 20) }) });
    } catch (error) {
      next(error);
    }
  }

  // GET /shop-payouts/outstanding — days still to pay, per shop (last 90 days).
  async outstanding(req, res, next) {
    try {
      res.json({ success: true, data: await shopSalesRepository.outstanding() });
    } catch (error) {
      next(error);
    }
  }

  // POST /shop-payouts { shopId, date, amount, method, referenceNo?, note? }
  async create(req, res, next) {
    try {
      const payout = await shopSalesRepository.createPayout(req.body, req.user.userId);
      auditLogRepository.log({
        userId: req.user.userId, action: 'create', entityType: 'shop_payout', entityId: payout.payoutId,
        detail: { shopId: payout.shopId, date: payout.date, amount: payout.amount, salesAmount: payout.salesAmount, method: payout.method, referenceNo: payout.referenceNo },
        ipAddress: req.ip,
      });
      const how = { lo: payout.method === 'cash' ? 'ເງິນສົດ' : 'ໂອນຜ່ານທະນາຄານ', en: payout.method === 'cash' ? 'cash' : 'bank transfer' };
      notifySellers(payout.shopId, {
        titleLo: 'ໂຮງຮຽນຈ່າຍເງິນຄ່າຂາຍແລ້ວ',
        titleEn: 'The school paid your sales',
        messageLo: `ຍອດຂາຍວັນທີ ${payout.date}: ໄດ້ຮັບ ${kip(payout.amount)} ກີບ (${how.lo})${payout.referenceNo ? ` · ເລກອ້າງອີງ ${payout.referenceNo}` : ''}.`,
        messageEn: `Sales of ${payout.date}: ${kip(payout.amount)} LAK paid (${how.en})${payout.referenceNo ? ` · ref ${payout.referenceNo}` : ''}.`,
      }).catch((err) => console.error('[ShopPayout] seller notice failed:', err));
      res.status(201).json({ success: true, data: { payout } });
    } catch (error) {
      next(error);
    }
  }

  // DELETE /shop-payouts/:id — undo a payout recorded by mistake.
  async remove(req, res, next) {
    try {
      const payout = await shopSalesRepository.deletePayout(Number(req.params.id));
      removePhoto(payout.slipUrl).catch(() => {});
      auditLogRepository.log({
        userId: req.user.userId, action: 'delete', entityType: 'shop_payout', entityId: payout.payoutId,
        detail: { shopId: payout.shopId, date: payout.date, amount: payout.amount }, ipAddress: req.ip,
      });
      res.json({ success: true });
    } catch (error) {
      next(error);
    }
  }

  // POST /shop-payouts/:id/slip (multipart "slip")
  async uploadSlip(req, res, next) {
    try {
      if (!req.file) throw fail('No slip uploaded', 400);
      const url = await saveSlip(req.file.buffer);
      const { payout, previousUrl } = await shopSalesRepository.setSlip(Number(req.params.id), url);
      removePhoto(previousUrl).catch(() => {});
      res.json({ success: true, data: { payout } });
    } catch (error) {
      next(error);
    }
  }

  // GET /pos/sales/today?shopId=&before=&limit= — today's sales at the shop (the POS history),
  // a page at a time; the totals always cover the whole day.
  async today(req, res, next) {
    try {
      const shopId = await readableShop(req);
      const before = req.query.before ? Number(req.query.before) : undefined;
      const limit = req.query.limit ? Number(req.query.limit) : undefined;
      const [page, totals] = await Promise.all([
        shopSalesRepository.todaySales(shopId, { before, limit }),
        shopSalesRepository.todayTotals(shopId),
      ]);
      res.json({ success: true, data: { shopId, ...page, totals } });
    } catch (error) {
      next(error);
    }
  }

  // GET /pos/sales/statement?from=&to=&shopId=&search=&page=&limit= — the shop's days: sales and payouts.
  async statement(req, res, next) {
    try {
      // A bound seller sees only their shop; other staff may leave the shop out to see every shop.
      const bound = await posRepository.boundShopId(req.user.userId);
      const asked = Number(req.query.shopId);
      const shopId = bound ?? (Number.isInteger(asked) && asked > 0 ? asked : undefined);
      // validate() checks the query but does not replace it, so convert here.
      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 15));
      const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
      const statement = await shopSalesRepository.shopStatement(shopId, req.query.from, req.query.to, { search, page, limit });
      res.json({ success: true, data: { shopId: shopId ?? null, ...statement } });
    } catch (error) {
      next(error);
    }
  }
}

export default new ShopSalesController();
