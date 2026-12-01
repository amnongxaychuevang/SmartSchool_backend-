import prisma from '../database/PrismaClient';
import { SUPER_ROLE } from '../../domain/permissions';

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

  /**
   * Users who can be a shop's sellers: active admin-portal accounts whose role has
   * finance.pos (not the all-powerful admin role), plus anyone already bound to it.
   */
  async sellerCandidates(shopId: number) {
    const shop = await prisma.shop.findUnique({ where: { shopId }, select: { shopId: true } });
    if (!shop) throw fail('Shop not found', 404);
    const users = await prisma.user.findMany({
      where: {
        OR: [
          {
            isActive: true,
            role: { portal: 'admin', code: { not: SUPER_ROLE }, permissions: { some: { permission: 'finance.pos' } } },
          },
          { posShopId: shopId },
        ],
      },
      select: {
        userId: true, fullNameEn: true, fullNameLo: true, phoneNumber: true, email: true, isActive: true, posShopId: true,
        role: { select: { nameEn: true, nameLo: true } },
        posShop: { select: { shopNameEn: true, shopNameLo: true } },
      },
      orderBy: { fullNameEn: 'asc' },
    });
    return users.map(({ posShopId, posShop, ...u }) => ({
      ...u,
      assigned: posShopId === shopId,
      // Bound to another shop: saving here moves them.
      otherShop: posShopId && posShopId !== shopId ? posShop : null,
    }));
  }

  /** Roles a seller account can have: admin-portal roles with finance.pos, never the admin role. */
  async sellerRoles() {
    return prisma.role.findMany({
      where: { portal: 'admin', code: { not: SUPER_ROLE }, permissions: { some: { permission: 'finance.pos' } } },
      select: { roleId: true, nameEn: true, nameLo: true, _count: { select: { permissions: true } } },
      orderBy: { nameEn: 'asc' },
    });
  }

  /** Creates a seller's login account already bound to the shop. */
  async createSeller(shopId: number, data: { fullNameLo: string; fullNameEn: string; phoneNumber?: string | null; email?: string; roleId: number; passwordHash: string }) {
    const shop = await prisma.shop.findUnique({ where: { shopId }, select: { shopId: true } });
    if (!shop) throw fail('Shop not found', 404);
    const roles = await this.sellerRoles();
    if (!roles.some((r) => r.roleId === data.roleId)) throw fail('The role must have the point-of-sale permission (and not be the admin role)', 400);
    try {
      return await prisma.user.create({
        data: { ...data, phoneNumber: data.phoneNumber ?? null, posShopId: shopId },
        select: { userId: true, fullNameEn: true, fullNameLo: true, phoneNumber: true, email: true },
      });
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002') throw fail('This phone number or email is already used by another account', 409);
      throw err;
    }
  }

  /** Makes exactly these users the shop's sellers (each user sells for one shop). */
  async setSellers(shopId: number, userIds: number[]) {
    const candidates = await this.sellerCandidates(shopId);
    const allowed = new Set(candidates.filter((c) => c.isActive || c.assigned).map((c) => c.userId));
    const bad = userIds.filter((id) => !allowed.has(id));
    if (bad.length) throw fail('Only active users whose role can use the point of sale can be sellers', 400);
    await prisma.$transaction([
      prisma.user.updateMany({ where: { posShopId: shopId, userId: { notIn: userIds } }, data: { posShopId: null } }),
      prisma.user.updateMany({ where: { userId: { in: userIds } }, data: { posShopId: shopId } }),
    ]);
    return this.sellerCandidates(shopId);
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
