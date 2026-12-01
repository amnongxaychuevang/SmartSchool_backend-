import prisma from '../database/PrismaClient';

const fail = (message: string, statusCode: number) => Object.assign(new Error(message), { statusCode });

export interface ProductInput {
  nameLo: string;
  nameEn?: string | null;
  categoryId?: number | null;
  price: number;
  isAvailable?: boolean;
  sortOrder?: number;
}

/** One line of a sale, priced from the shop's product list (never from the browser). */
export interface SaleLine {
  productId: number;
  nameLo: string;
  nameEn: string | null;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
}

const view = (p: any) => ({ ...p, price: Number(p.price) });

export interface CategoryInput {
  nameLo: string;
  nameEn?: string | null;
  sortOrder?: number;
}

/** The products a shop sells at the point of sale. */
class ShopProductRepository {
  async list(shopId: number, { availableOnly = false } = {}) {
    const products = await prisma.shopProduct.findMany({
      where: { shopId, ...(availableOnly ? { isAvailable: true } : {}) },
      orderBy: [{ sortOrder: 'asc' }, { nameLo: 'asc' }],
    });
    return products.map(view);
  }

  /** A product of this shop, or 404 (a product of another shop is never found). */
  async findInShop(productId: number, shopId: number) {
    const product = await prisma.shopProduct.findFirst({ where: { productId, shopId } });
    if (!product) throw fail('Product not found', 404);
    return product;
  }

  /** A category given for a product must be one of this shop's. */
  private async checkCategory(shopId: number, categoryId: number | null | undefined) {
    if (!categoryId) return;
    const category = await prisma.shopProductCategory.findFirst({ where: { categoryId, shopId }, select: { categoryId: true } });
    if (!category) throw fail('Choose one of this shop\'s categories', 400);
  }

  async create(shopId: number, data: ProductInput) {
    const shop = await prisma.shop.findUnique({ where: { shopId }, select: { shopId: true } });
    if (!shop) throw fail('Shop not found', 404);
    await this.checkCategory(shopId, data.categoryId);
    return view(await prisma.shopProduct.create({ data: { ...data, nameEn: data.nameEn || null, shopId } }));
  }

  async update(productId: number, shopId: number, data: Partial<ProductInput>) {
    await this.findInShop(productId, shopId);
    await this.checkCategory(shopId, data.categoryId);
    const { nameEn, ...rest } = data;
    return view(await prisma.shopProduct.update({
      where: { productId },
      data: { ...rest, ...(nameEn !== undefined ? { nameEn: nameEn || null } : {}) },
    }));
  }

  /** Past sales keep their line (name and price were copied when sold). */
  async delete(productId: number, shopId: number) {
    const product = await this.findInShop(productId, shopId);
    await prisma.shopProduct.delete({ where: { productId } });
    return product;
  }

  async setPhoto(productId: number, shopId: number, photoUrl: string | null) {
    const before = await this.findInShop(productId, shopId);
    const product = await prisma.shopProduct.update({ where: { productId }, data: { photoUrl } });
    return { product: view(product), previousUrl: before.photoUrl };
  }

  // ─── Categories (each shop's own) ─────────────────────────

  async listCategories(shopId: number) {
    return prisma.shopProductCategory.findMany({
      where: { shopId },
      orderBy: [{ sortOrder: 'asc' }, { nameLo: 'asc' }],
      include: { _count: { select: { products: true } } },
    });
  }

  private async findCategory(categoryId: number, shopId: number) {
    const category = await prisma.shopProductCategory.findFirst({ where: { categoryId, shopId } });
    if (!category) throw fail('Category not found', 404);
    return category;
  }

  /** A duplicate name in the same shop becomes a clear 409. */
  private duplicateName(err: unknown): never {
    if ((err as { code?: string }).code === 'P2002') throw fail('This shop already has a category with that name', 409);
    throw err;
  }

  async createCategory(shopId: number, data: CategoryInput) {
    const shop = await prisma.shop.findUnique({ where: { shopId }, select: { shopId: true } });
    if (!shop) throw fail('Shop not found', 404);
    try {
      return await prisma.shopProductCategory.create({ data: { ...data, nameEn: data.nameEn || null, shopId } });
    } catch (err) {
      return this.duplicateName(err);
    }
  }

  async updateCategory(categoryId: number, shopId: number, data: Partial<CategoryInput>) {
    await this.findCategory(categoryId, shopId);
    const { nameEn, ...rest } = data;
    try {
      return await prisma.shopProductCategory.update({
        where: { categoryId },
        data: { ...rest, ...(nameEn !== undefined ? { nameEn: nameEn || null } : {}) },
      });
    } catch (err) {
      return this.duplicateName(err);
    }
  }

  /** Its products stay, uncategorised. */
  async deleteCategory(categoryId: number, shopId: number) {
    const category = await this.findCategory(categoryId, shopId);
    await prisma.shopProductCategory.delete({ where: { categoryId } });
    return category;
  }

  /**
   * Prices a cart from the shop's own products: each must belong to the shop and be
   * on sale. Quantities of the same product are merged.
   */
  async priceCart(shopId: number, items: { productId: number; quantity: number }[]): Promise<{ lines: SaleLine[]; total: number }> {
    const qty = new Map<number, number>();
    for (const i of items) qty.set(i.productId, (qty.get(i.productId) ?? 0) + i.quantity);
    const products = await prisma.shopProduct.findMany({ where: { productId: { in: [...qty.keys()] }, shopId } });
    if (products.length !== qty.size) throw fail('A product is not sold by this shop', 400);
    const off = products.find((p) => !p.isAvailable);
    if (off) throw fail(`${off.nameLo} is not on sale`, 422);
    const lines = products.map((p) => {
      const quantity = qty.get(p.productId)!;
      const unitPrice = Number(p.price);
      return { productId: p.productId, nameLo: p.nameLo, nameEn: p.nameEn, unitPrice, quantity, lineTotal: unitPrice * quantity };
    });
    return { lines, total: lines.reduce((s, l) => s + l.lineTotal, 0) };
  }
}

export default new ShopProductRepository();
