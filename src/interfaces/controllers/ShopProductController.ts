import shopProductRepository from '../../infrastructure/repositories/ShopProductRepository';
import posRepository from '../../infrastructure/repositories/PosRepository';
import roleRepository from '../../infrastructure/repositories/RoleRepository';
import auditLogRepository from '../../infrastructure/repositories/AuditLogRepository';
import { savePhoto, removePhoto } from '../../infrastructure/storage/PhotoStorage';

const fail = (message: string, statusCode: number) => Object.assign(new Error(message), { statusCode });

/**
 * Which shop's products this user works on. A seller bound to a shop: always their own.
 * Other staff name the shop; changing products then needs finance.shops_manage.
 */
async function shopFor(req, { write }: { write: boolean }): Promise<number> {
  const bound = await posRepository.boundShopId(req.user.userId);
  if (bound) return bound;
  const shopId = Number(req.query.shopId ?? req.body?.shopId);
  if (!Number.isInteger(shopId) || shopId <= 0) throw fail('Choose a shop', 400);
  if (write) {
    const access = await roleRepository.accessFor(req.user.role);
    if (!access?.permissions.includes('finance.shops_manage')) throw fail('Only the shop\'s seller or shop managers can change its products', 403);
  }
  return shopId;
}

const audit = (req, action: 'create' | 'update' | 'delete', productId: number, detail: unknown) =>
  auditLogRepository.log({ userId: req.user.userId, action, entityType: 'shop_product', entityId: productId, detail, ipAddress: req.ip });

class ShopProductController {
  // GET /pos/products?shopId=&available=1
  async list(req, res, next) {
    try {
      const shopId = await shopFor(req, { write: false });
      const products = await shopProductRepository.list(shopId, { availableOnly: req.query.available === '1' });
      res.json({ success: true, data: { shopId, products } });
    } catch (error) {
      next(error);
    }
  }

  // POST /pos/products
  async create(req, res, next) {
    try {
      const shopId = await shopFor(req, { write: true });
      const { shopId: _ignored, ...data } = req.body;
      const product = await shopProductRepository.create(shopId, data);
      audit(req, 'create', product.productId, { shopId, ...data });
      res.status(201).json({ success: true, data: { product } });
    } catch (error) {
      next(error);
    }
  }

  // PUT /pos/products/:id
  async update(req, res, next) {
    try {
      const shopId = await shopFor(req, { write: true });
      const { shopId: _ignored, ...data } = req.body;
      const product = await shopProductRepository.update(Number(req.params.id), shopId, data);
      audit(req, 'update', product.productId, data);
      res.json({ success: true, data: { product } });
    } catch (error) {
      next(error);
    }
  }

  // DELETE /pos/products/:id
  async delete(req, res, next) {
    try {
      const shopId = await shopFor(req, { write: true });
      const product = await shopProductRepository.delete(Number(req.params.id), shopId);
      removePhoto(product.photoUrl).catch(() => {});
      audit(req, 'delete', product.productId, { nameLo: product.nameLo, price: Number(product.price) });
      res.json({ success: true });
    } catch (error) {
      next(error);
    }
  }

  // POST /pos/products/:id/photo (multipart "photo")
  async uploadPhoto(req, res, next) {
    try {
      if (!req.file) throw fail('No photo uploaded', 400);
      const shopId = await shopFor(req, { write: true });
      const url = await savePhoto(req.file.buffer, 'products');
      const { product, previousUrl } = await shopProductRepository.setPhoto(Number(req.params.id), shopId, url);
      removePhoto(previousUrl).catch(() => {});
      res.json({ success: true, data: { product } });
    } catch (error) {
      next(error);
    }
  }

  // DELETE /pos/products/:id/photo
  async deletePhoto(req, res, next) {
    try {
      const shopId = await shopFor(req, { write: true });
      const { product, previousUrl } = await shopProductRepository.setPhoto(Number(req.params.id), shopId, null);
      removePhoto(previousUrl).catch(() => {});
      res.json({ success: true, data: { product } });
    } catch (error) {
      next(error);
    }
  }
}

export default new ShopProductController();
