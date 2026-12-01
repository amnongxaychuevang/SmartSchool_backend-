import ProcessTransaction from '../../application/use-cases/wallet/ProcessTransaction';
import walletRepository from '../../infrastructure/repositories/WalletRepository';
import shopRepository from '../../infrastructure/repositories/ShopRepository';
import spendingLimitRepository from '../../infrastructure/repositories/SpendingLimitRepository';
import cardRepository from '../../infrastructure/repositories/CardRepository';
import settingsRepository from '../../infrastructure/repositories/SettingsRepository';
import auditLogRepository from '../../infrastructure/repositories/AuditLogRepository';
import posRepository from '../../infrastructure/repositories/PosRepository';
import dispatcher from '../../infrastructure/notifications/NotificationDispatcher';
import bcrypt from 'bcryptjs';
import { startOfSchoolDay } from '../../domain/schoolTime';

import { Request, Response, NextFunction } from 'express';

const processTransactionUseCase = new ProcessTransaction(
  walletRepository,
  shopRepository,
  spendingLimitRepository,
  settingsRepository,
);

const fail = (message: string, statusCode: number) => Object.assign(new Error(message), { statusCode });
const kip = (n: number) => n.toLocaleString('en-US');

// A cashier can take back their own sale for this long (a wrong amount, a double tap);
// later refunds go through the finance office (finance.wallets_manage).
export const POS_UNDO_MINUTES = 10;

// The card must match exactly and be usable today: a lost, deactivated or
// expired card can never be charged, whatever the browser shows.
async function usableCard(cardUid: string) {
  const card = await cardRepository.findForPos(cardUid.trim());
  if (!card) throw fail('Card not found', 404);
  if (card.status !== 'active') throw fail(`Card is ${card.status}`, 422);
  if (card.expiredDate && card.expiredDate < startOfSchoolDay()) throw fail('Card has expired', 422);
  return card;
}

class WalletController {
  // GET /pos/context — the shops this cashier may sell for (only their own, if bound to one).
  async posContext(req: Request | any, res: Response, next: NextFunction) {
    try {
      const context = await posRepository.contextFor(req.user.userId);
      res.json({ success: true, data: { ...context, undoMinutes: POS_UNDO_MINUTES } });
    } catch (error) {
      next(error);
    }
  }

  // POST /pos/undo/:transactionId — the cashier takes back their own recent sale.
  async undo(req: Request | any, res: Response, next: NextFunction) {
    try {
      const transactionId = Number(req.params.transactionId);
      await posRepository.undoablePurchase(transactionId, req.user.userId, POS_UNDO_MINUTES);
      const reason = 'POS undo';
      const { refund, studentId, balanceAfter } = await walletRepository.refundPurchase(transactionId, req.user.userId, reason);

      auditLogRepository.log({
        userId: req.user.userId,
        action: 'create',
        entityType: 'wallet_refund',
        entityId: transactionId,
        detail: { refundTransactionId: refund.transactionId, amount: Number(refund.amount), reason },
        ipAddress: req.ip,
      });
      dispatcher.notifyParents(
        studentId,
        'transaction',
        `Purchase cancelled, ${kip(Number(refund.amount))} LAK returned. Balance: ${kip(balanceAfter)} LAK.`,
        `ຍົກເລີກການຊື້, ຄືນເງິນ ${kip(Number(refund.amount))} ກີບ. ຍອດເຫຼືອ: ${kip(balanceAfter)} ກີບ.`,
      ).catch((err) => console.error('Failed to notify parents of POS undo:', err));

      res.status(201).json({ success: true, data: { transaction: refund, balanceAfter } });
    } catch (error) {
      next(error);
    }
  }

  // GET /shops/:id/sellers — who can be, and who is, this shop's seller.
  async listSellers(req: Request | any, res: Response, next: NextFunction) {
    try {
      const [sellers, roles] = await Promise.all([posRepository.sellerCandidates(Number(req.params.id)), posRepository.sellerRoles()]);
      res.json({ success: true, data: { sellers, roles: roles.map(({ _count, ...r }) => ({ ...r, permissionCount: _count.permissions })) } });
    } catch (error) {
      next(error);
    }
  }

  // POST /shops/:id/sellers/new — open a login account for a seller, bound to this shop.
  async createSeller(req: Request | any, res: Response, next: NextFunction) {
    try {
      const shopId = Number(req.params.id);
      const { password, ...data } = req.body;
      const user = await posRepository.createSeller(shopId, { ...data, passwordHash: await bcrypt.hash(password, 10) });
      auditLogRepository.log({
        userId: req.user.userId, action: 'create', entityType: 'user', entityId: user.userId,
        detail: { shopSeller: shopId, roleId: data.roleId }, ipAddress: req.ip,
      });
      res.status(201).json({ success: true, data: { user, sellers: await posRepository.sellerCandidates(shopId) } });
    } catch (error) {
      next(error);
    }
  }

  // PUT /shops/:id/sellers { userIds } — bind exactly these users to the shop.
  async setSellers(req: Request | any, res: Response, next: NextFunction) {
    try {
      const shopId = Number(req.params.id);
      const userIds: number[] = [...new Set<number>(req.body.userIds.map(Number))];
      const sellers = await posRepository.setSellers(shopId, userIds);
      auditLogRepository.log({
        userId: req.user.userId, action: 'update', entityType: 'shop', entityId: shopId,
        detail: { sellers: userIds }, ipAddress: req.ip,
      });
      res.json({ success: true, data: { sellers } });
    } catch (error) {
      next(error);
    }
  }

  // GET /wallet/card/:uid — what the cashier sees after scanning a card.
  async lookupCard(req: Request | any, res: Response, next: NextFunction) {
    try {
      const card = await usableCard(String(req.params.uid));
      const { classStudents, walletAccount, ...student } = card.student;
      res.json({
        success: true,
        data: {
          cardUid: card.cardUid,
          student: { ...student, class: classStudents[0]?.class ?? null },
          wallet: walletAccount
            ? { balance: Number(walletAccount.balance), status: walletAccount.status }
            : null,
        },
      });
    } catch (error) {
      next(error);
    }
  }

  // POST /wallet/process — charge the student who owns the scanned card.
  async processTransaction(req: Request | any, res: Response, next: NextFunction) {
    try {
      const { cardUid, amount, shopId } = req.body;
      const processedBy = req.user.userId;
      // A seller bound to a shop sells only for it, whatever the browser sends.
      const boundShopId = await posRepository.boundShopId(processedBy);
      if (boundShopId && Number(shopId) !== boundShopId) throw fail('You can only sell for your own shop', 403);
      const card = await usableCard(cardUid);
      const studentId = card.studentId;

      const result = await processTransactionUseCase.execute(studentId, amount, shopId, processedBy);

      auditLogRepository.log({
        userId: processedBy,
        action: 'create',
        entityType: 'wallet_transaction',
        entityId: result.transactionId,
        detail: { studentId, cardUid: card.cardUid, amount, shopId },
        ipAddress: req.ip,
      });

      res.json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }
}

export default new WalletController();
