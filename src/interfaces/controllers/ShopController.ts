import shopRepository from '../../infrastructure/repositories/ShopRepository';
import { saveSlip, removePhoto } from '../../infrastructure/storage/PhotoStorage';

import bcrypt from 'bcryptjs';
import roleRepository from '../../infrastructure/repositories/RoleRepository';
import auditLogRepository from '../../infrastructure/repositories/AuditLogRepository';
import type { ShopSellerInput } from '../../infrastructure/repositories/ShopRepository';

const forbidden = (message: string) => Object.assign(new Error(message), { statusCode: 403 });

/** The seller part of a shop save; opening a new account also needs users.manage. */
async function sellerInput(req, seller): Promise<ShopSellerInput | undefined> {
  if (!seller) return undefined;
  if (seller.mode !== 'new') return seller;
  const access = await roleRepository.accessFor(req.user.role);
  if (!access?.permissions.includes('users.manage')) throw forbidden('Opening a seller account needs the user management permission');
  const { password, mode, ...rest } = seller;
  return { mode, ...rest, passwordHash: await bcrypt.hash(password, 10) };
}

/** Who sells at the shop changed: worth a trace (passwords never logged). */
function auditShop(req, action: 'create' | 'update', shopId: number, seller) {
  if (!seller) return;
  const { password, ...safe } = seller;
  auditLogRepository.log({ userId: req.user.userId, action, entityType: 'shop', entityId: shopId, detail: { seller: safe }, ipAddress: req.ip });
}

class ShopController {
  async list(req, res, next) {
    try {
      const { search = '', page = 1, limit = 20 } = req.query;
      const result = await shopRepository.findMany({
        search,
        page: parseInt(page),
        limit: parseInt(limit),
      });
      res.json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }

  async get(req, res, next) {
    try {
      const shop = await shopRepository.findById(req.params.id);
      if (!shop) return res.status(404).json({ success: false, message: 'Shop not found' });
      res.json({ success: true, data: { shop } });
    } catch (error) {
      next(error);
    }
  }

  // GET /shops/seller-options?shopId= — shopkeeper accounts that can sell for this shop.
  async sellerOptions(req, res, next) {
    try {
      const shopId = req.query.shopId ? Number(req.query.shopId) : undefined;
      res.json({ success: true, data: { sellers: await shopRepository.sellerOptions(shopId) } });
    } catch (error) {
      next(error);
    }
  }

  async create(req, res, next) {
    try {
      const {
        shopNameEn,
        shopNameLo,
        locationEn,
        locationLo,
        descriptionEn,
        descriptionLo,
        vendorName,
        vendorPhone,
        rentalBillingType,
        rentalAmount,
        rentalNotes,
        isActive,
        seller,
      } = req.body;

      const shop = await shopRepository.saveWithSeller(null, {
        shopNameEn,
        shopNameLo,
        ...(locationEn ? { locationEn } : {}),
        ...(locationLo ? { locationLo } : {}),
        ...(descriptionEn ? { descriptionEn } : {}),
        ...(descriptionLo ? { descriptionLo } : {}),
        ...(vendorName ? { vendorName } : {}),
        ...(vendorPhone ? { vendorPhone } : {}),
        ...(rentalBillingType ? { rentalBillingType } : {}),
        ...(rentalAmount !== undefined ? { rentalAmount } : {}),
        ...(rentalNotes ? { rentalNotes } : {}),
        ...(isActive !== undefined ? { isActive } : {}),
      }, await sellerInput(req, seller));
      auditShop(req, 'create', shop.shopId, seller);

      res.status(201).json({ success: true, data: { shop: await shopRepository.findById(shop.shopId) } });
    } catch (error) {
      next(error);
    }
  }

  async update(req, res, next) {
    try {
      const { id } = req.params;
      const {
        shopNameEn,
        shopNameLo,
        locationEn,
        locationLo,
        descriptionEn,
        descriptionLo,
        vendorName,
        vendorPhone,
        rentalBillingType,
        rentalAmount,
        rentalNotes,
        isActive,
        seller,
      } = req.body;

      const data: any = {};
      if (shopNameEn !== undefined) data.shopNameEn = shopNameEn;
      if (shopNameLo !== undefined) data.shopNameLo = shopNameLo;
      if (locationEn !== undefined) data.locationEn = locationEn;
      if (locationLo !== undefined) data.locationLo = locationLo;
      if (descriptionEn !== undefined) data.descriptionEn = descriptionEn;
      if (descriptionLo !== undefined) data.descriptionLo = descriptionLo;
      if (vendorName !== undefined) data.vendorName = vendorName;
      if (vendorPhone !== undefined) data.vendorPhone = vendorPhone;
      if (rentalBillingType !== undefined) data.rentalBillingType = rentalBillingType;
      if (rentalAmount !== undefined) data.rentalAmount = rentalAmount;
      if (rentalNotes !== undefined) data.rentalNotes = rentalNotes;
      if (isActive !== undefined) data.isActive = isActive;

      const shop = await shopRepository.saveWithSeller(Number(id), data, await sellerInput(req, seller));
      auditShop(req, 'update', shop.shopId, seller);
      res.json({ success: true, data: { shop: await shopRepository.findById(shop.shopId) } });
    } catch (error) {
      next(error);
    }
  }

  async delete(req, res, next) {
    try {
      const { id } = req.params;
      await shopRepository.delete(id);
      res.json({ success: true });
    } catch (error) {
      next(error);
    }
  }

  // ─── Shop Rentals / Fees ─────────────────────────────────
  async listRentals(req, res, next) {
    try {
      const { shopId, academicYear, status, page = 1, limit = 50 } = req.query;
      const result = await shopRepository.listRentalPayments({
        shopId: shopId || req.params.id,
        academicYear,
        status,
        page: parseInt(page),
        limit: parseInt(limit),
      });
      res.json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }

  async createRental(req, res, next) {
    try {
      const shopId = req.params.id;
      const payment = await shopRepository.createRentalPayment(shopId, req.body);
      res.status(201).json({ success: true, data: { payment } });
    } catch (error) {
      next(error);
    }
  }

  async recordPayment(req, res, next) {
    try {
      const { rentalId } = req.params;
      const payment = await shopRepository.recordRentalPayment(rentalId, req.body);
      res.json({ success: true, data: { payment } });
    } catch (error) {
      next(error);
    }
  }

  async uploadSlip(req, res, next) {
    let saved: string | null = null;
    try {
      if (!req.file) {
        return res.status(400).json({ success: false, message: 'No slip file uploaded' });
      }
      const existing = await shopRepository.findRentalPaymentById(req.params.rentalId);
      if (!existing) {
        return res.status(404).json({ success: false, message: 'Rental payment record not found' });
      }

      saved = await saveSlip(req.file.buffer);
      const updated = await shopRepository.setRentalSlip(existing.rentalPaymentId, saved);
      if (existing.slipUrl) {
        await removePhoto(existing.slipUrl);
      }
      res.json({ success: true, data: { payment: updated } });
    } catch (error) {
      if (saved) await removePhoto(saved);
      next(error);
    }
  }

  async deleteSlip(req, res, next) {
    try {
      const existing = await shopRepository.findRentalPaymentById(req.params.rentalId);
      if (!existing) {
        return res.status(404).json({ success: false, message: 'Rental payment record not found' });
      }
      const updated = await shopRepository.setRentalSlip(existing.rentalPaymentId, null);
      if (existing.slipUrl) {
        await removePhoto(existing.slipUrl);
      }
      res.json({ success: true, data: { payment: updated } });
    } catch (error) {
      next(error);
    }
  }

  async deleteRental(req, res, next) {
    try {
      const { rentalId } = req.params;
      await shopRepository.deleteRentalPayment(rentalId);
      res.json({ success: true });
    } catch (error) {
      next(error);
    }
  }
}

export default new ShopController();
