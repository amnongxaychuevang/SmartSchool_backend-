import prisma from '../database/PrismaClient';

const fail = (message: string, statusCode: number) => Object.assign(new Error(message), { statusCode });

const shopView = { shopId: true, shopNameEn: true, shopNameLo: true, locationEn: true, locationLo: true } as const;

/**
 * Point-of-sale access: which shops a cashier may sell for, and which users are a
 * shop's sellers. A user bound to a shop (users.pos_shop_id) sells only for it; staff
 * with no binding may pick any active shop.
 */
class PosRepository {
  /** The shop a user is bound to (null = not bound). */
  async boundShopId(userId: number): Promise<number | null> {
    const user = await prisma.user.findUnique({ where: { userId }, select: { posShopId: true } });
    return user?.posShopId ?? null;
  }

  /** What the POS screen needs: the shops this user may sell for, and whether that is fixed. */
  async contextFor(userId: number) {
    const lockedShopId = await this.boundShopId(userId);
    const shops = await prisma.shop.findMany({
      where: { isActive: true, ...(lockedShopId ? { shopId: lockedShopId } : {}) },
      select: shopView,
      orderBy: { shopNameEn: 'asc' },
    });
    return { lockedShopId, shops };
  }

  /** A purchase the cashier may still undo: their own, recent, not refunded (and their shop, if bound). */
  async undoablePurchase(transactionId: number, userId: number, windowMinutes: number) {
    const tx = await prisma.walletTransaction.findUnique({
      where: { transactionId },
      select: { transactionType: true, processedBy: true, createdAt: true, shopId: true, refund: { select: { transactionId: true } } },
    });
    if (!tx || tx.transactionType !== 'purchase') throw fail('Transaction not found', 404);
    if (tx.processedBy !== userId) throw fail('You can only undo your own sales', 403);
    if (tx.refund) throw fail('This purchase was already refunded', 409);
    if (Date.now() - tx.createdAt.getTime() > windowMinutes * 60_000) {
      throw fail(`Sales can only be undone within ${windowMinutes} minutes; ask the finance office`, 422);
    }
    const bound = await this.boundShopId(userId);
    if (bound && tx.shopId !== bound) throw fail('You can only undo sales of your shop', 403);
    return tx;
  }
}

export default new PosRepository();
