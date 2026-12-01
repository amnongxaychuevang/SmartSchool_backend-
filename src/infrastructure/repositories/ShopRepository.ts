import prisma from '../database/PrismaClient';
import { SHOP_SELLER_ROLE } from '../../domain/permissions';

const fail = (message: string, statusCode: number) => Object.assign(new Error(message), { statusCode });

/** The shop's seller(s): shopkeeper accounts bound to it (users.pos_shop_id). */
const sellerSelect = {
  where: { isActive: true },
  select: { userId: true, fullNameEn: true, fullNameLo: true, phoneNumber: true },
  orderBy: { userId: 'asc' as const },
};

export type ShopSellerInput =
  | { mode: 'none' }
  | { mode: 'existing'; userId: number }
  | { mode: 'new'; fullNameLo: string; fullNameEn: string; phoneNumber: string; passwordHash: string };
import { documentNo } from '../../domain/fees';

class ShopRepository {
  async findMany({ search = '', page = 1, limit = 20 }: any = {}) {
    const skip = (page - 1) * limit;
    const where = search
      ? {
          OR: [
            { shopNameEn: { contains: search } },
            { shopNameLo: { contains: search } },
            { vendorName: { contains: search } },
            { vendorPhone: { contains: search } },
          ],
        }
      : {};

    const [shops, total] = await Promise.all([
      prisma.shop.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          sellers: sellerSelect,
          rentalPayments: {
            select: {
              rentalPaymentId: true,
              amount: true,
              paidAmount: true,
              status: true,
            },
          },
        },
      }),
      prisma.shop.count({ where }),
    ]);

    const formattedShops = shops.map((shop) => {
      const totalRentalBilled = shop.rentalPayments.reduce((s, r) => s + Number(r.amount), 0);
      const totalRentalPaid = shop.rentalPayments.reduce((s, r) => s + Number(r.paidAmount), 0);
      const outstandingRental = Math.max(totalRentalBilled - totalRentalPaid, 0);
      return {
        ...shop,
        rentalAmount: shop.rentalAmount ? Number(shop.rentalAmount) : null,
        totalRentalBilled,
        totalRentalPaid,
        outstandingRental,
      };
    });

    return { shops: formattedShops, total, page, limit };
  }

  async findById(shopId: number | string) {
    const shop = await prisma.shop.findUnique({
      where: { shopId: parseInt(String(shopId), 10) },
      include: {
        sellers: sellerSelect,
        rentalPayments: {
          orderBy: { dueDate: 'desc' },
        },
      },
    });

    if (!shop) return null;

    return {
      ...shop,
      rentalAmount: shop.rentalAmount ? Number(shop.rentalAmount) : null,
      rentalPayments: shop.rentalPayments.map((p) => ({
        ...p,
        amount: Number(p.amount),
        paidAmount: Number(p.paidAmount),
      })),
    };
  }

  /**
   * Shopkeeper accounts that can be picked as a shop's seller: active, and not
   * already selling for another shop (one shop each).
   */
  async sellerOptions(shopId?: number) {
    return prisma.user.findMany({
      where: {
        isActive: true,
        role: { code: SHOP_SELLER_ROLE },
        OR: [{ posShopId: null }, ...(shopId ? [{ posShopId: shopId }] : [])],
      },
      select: { userId: true, fullNameEn: true, fullNameLo: true, phoneNumber: true, posShopId: true },
      orderBy: { fullNameEn: 'asc' },
    });
  }

  /**
   * Creates or updates a shop and, when given, its seller in one transaction. The
   * tenant name and phone are copied from the seller's account, so they always match.
   */
  async saveWithSeller(shopId: number | null, data: any, seller?: ShopSellerInput) {
    const shopData = { ...data, rentalAmount: data.rentalAmount !== undefined && data.rentalAmount !== null ? data.rentalAmount : undefined };
    return prisma.$transaction(async (tx) => {
      if (shopId) {
        const exists = await tx.shop.findUnique({ where: { shopId }, select: { shopId: true } });
        if (!exists) throw fail('Shop not found', 404);
      }
      const shop = shopId
        ? await tx.shop.update({ where: { shopId }, data: shopData })
        : await tx.shop.create({ data: shopData });
      if (!seller) return shop;

      // One seller per shop: whoever sold here before is released.
      const release = (keep?: number) => tx.user.updateMany({
        where: { posShopId: shop.shopId, ...(keep ? { userId: { not: keep } } : {}) },
        data: { posShopId: null },
      });

      let vendor: { vendorName: string | null; vendorPhone: string | null };
      if (seller.mode === 'none') {
        await release();
        vendor = { vendorName: null, vendorPhone: null };
      } else if (seller.mode === 'existing') {
        const user = await tx.user.findFirst({
          where: { userId: seller.userId, isActive: true, role: { code: SHOP_SELLER_ROLE } },
          select: { userId: true, fullNameLo: true, fullNameEn: true, phoneNumber: true, posShopId: true },
        });
        if (!user) throw fail('Choose an active shopkeeper account', 400);
        if (user.posShopId && user.posShopId !== shop.shopId) throw fail('This shopkeeper already sells for another shop', 409);
        await release(user.userId);
        await tx.user.update({ where: { userId: user.userId }, data: { posShopId: shop.shopId } });
        vendor = { vendorName: user.fullNameLo || user.fullNameEn, vendorPhone: user.phoneNumber };
      } else {
        const role = await tx.role.findUnique({ where: { code: SHOP_SELLER_ROLE }, select: { roleId: true } });
        if (!role) throw fail('The shopkeeper role is missing; run the database migrations', 500);
        await release();
        try {
          await tx.user.create({
            data: {
              fullNameLo: seller.fullNameLo, fullNameEn: seller.fullNameEn, phoneNumber: seller.phoneNumber,
              passwordHash: seller.passwordHash, roleId: role.roleId, posShopId: shop.shopId,
            },
          });
        } catch (err) {
          if ((err as { code?: string }).code === 'P2002') throw fail('This phone number is already used by another account', 409);
          throw err;
        }
        vendor = { vendorName: seller.fullNameLo, vendorPhone: seller.phoneNumber };
      }
      return tx.shop.update({ where: { shopId: shop.shopId }, data: vendor });
    });
  }

  async create(data: any) {
    return prisma.shop.create({
      data: {
        ...data,
        rentalAmount: data.rentalAmount !== undefined && data.rentalAmount !== null ? data.rentalAmount : undefined,
      },
    });
  }

  async update(shopId: number | string, data: any) {
    return prisma.shop.update({
      where: { shopId: parseInt(String(shopId), 10) },
      data: {
        ...data,
        rentalAmount: data.rentalAmount !== undefined && data.rentalAmount !== null ? data.rentalAmount : undefined,
      },
    });
  }

  async delete(shopId: number | string) {
    return prisma.shop.delete({ where: { shopId: parseInt(String(shopId), 10) } });
  }

  // ─── Shop Rental Payments ────────────────────────────────
  async listRentalPayments({ shopId, academicYear, status, page = 1, limit = 50 }: any = {}) {
    const skip = (page - 1) * limit;
    const where: any = {};
    if (shopId) where.shopId = parseInt(String(shopId), 10);
    if (academicYear) where.academicYear = academicYear;
    if (status) where.status = status;

    const [rows, total] = await Promise.all([
      prisma.shopRentalPayment.findMany({
        where,
        skip,
        take: limit,
        orderBy: [{ dueDate: 'desc' }, { rentalPaymentId: 'desc' }],
        include: {
          shop: {
            select: {
              shopId: true,
              shopNameEn: true,
              shopNameLo: true,
              vendorName: true,
              vendorPhone: true,
            },
          },
        },
      }),
      prisma.shopRentalPayment.count({ where }),
    ]);

    const rentalPayments = rows.map((r) => ({
      ...r,
      amount: Number(r.amount),
      paidAmount: Number(r.paidAmount),
      outstanding: Math.max(Number(r.amount) - Number(r.paidAmount), 0),
    }));

    return { rentalPayments, total, page, limit };
  }

  async findRentalPaymentById(rentalPaymentId: number | string) {
    const item = await prisma.shopRentalPayment.findUnique({
      where: { rentalPaymentId: parseInt(String(rentalPaymentId), 10) },
      include: {
        shop: {
          select: {
            shopId: true,
            shopNameEn: true,
            shopNameLo: true,
            vendorName: true,
            vendorPhone: true,
          },
        },
      },
    });
    if (!item) return null;
    return {
      ...item,
      amount: Number(item.amount),
      paidAmount: Number(item.paidAmount),
      outstanding: Math.max(Number(item.amount) - Number(item.paidAmount), 0),
    };
  }

  async createRentalPayment(shopId: number | string, data: any) {
    return prisma.shopRentalPayment.create({
      data: {
        shopId: parseInt(String(shopId), 10),
        academicYear: data.academicYear,
        periodLabel: data.periodLabel,
        dueDate: new Date(data.dueDate),
        amount: data.amount,
        notes: data.notes || null,
        status: 'unpaid',
      },
    });
  }

  async recordRentalPayment(rentalPaymentId: number | string, { amount, paymentMethod, paidAt, notes }: any) {
    const id = parseInt(String(rentalPaymentId), 10);
    const existing = await prisma.shopRentalPayment.findUnique({ where: { rentalPaymentId: id } });
    if (!existing) {
      const err: any = new Error('Rental payment record not found');
      err.statusCode = 404;
      throw err;
    }

    const currentPaid = Number(existing.paidAmount);
    const totalAmount = Number(existing.amount);
    const paymentAmount = Number(amount);
    const newPaidAmount = currentPaid + paymentAmount;
    const newStatus = newPaidAmount >= totalAmount ? 'paid' : newPaidAmount > 0 ? 'partial' : 'unpaid';

    const paymentDate = paidAt ? new Date(paidAt) : new Date();
    const year = paymentDate.getFullYear();
    const receiptNo = existing.receiptNo || documentNo('RCPT', year, existing.rentalPaymentId);

    const updatedNotes = notes
      ? existing.notes ? `${existing.notes}\n${notes}` : notes
      : existing.notes;

    return prisma.shopRentalPayment.update({
      where: { rentalPaymentId: id },
      data: {
        paidAmount: newPaidAmount,
        status: newStatus,
        paymentMethod,
        receiptNo,
        paidAt: paymentDate,
        notes: updatedNotes,
      },
    });
  }

  async setRentalSlip(rentalPaymentId: number | string, slipUrl: string | null) {
    return prisma.shopRentalPayment.update({
      where: { rentalPaymentId: parseInt(String(rentalPaymentId), 10) },
      data: { slipUrl },
    });
  }

  async deleteRentalPayment(rentalPaymentId: number | string) {
    return prisma.shopRentalPayment.delete({
      where: { rentalPaymentId: parseInt(String(rentalPaymentId), 10) },
    });
  }
}

export default new ShopRepository();
