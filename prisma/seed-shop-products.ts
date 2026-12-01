/*
 * Demo products for the school shops (point of sale).
 *
 *   npm run db:seed-shop-products
 *
 * Fills each demo shop (matched by its English name) with a typical small-shop
 * menu at Lao school prices. A shop that already has products is left alone, so
 * running it again never duplicates or overwrites what a seller has entered.
 */
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

type Category = 'food' | 'drink' | 'snack' | 'stationery' | 'other';
type Item = [nameLo: string, nameEn: string, category: Category, price: number];

// Each shop gets its own category for each kind it sells.
const CATEGORY_NAMES: Record<Category, [lo: string, en: string, order: number]> = {
  food: ['ອາຫານ', 'Food', 1],
  drink: ['ເຄື່ອງດື່ມ', 'Drinks', 2],
  snack: ['ຂະໜົມ', 'Snacks', 3],
  stationery: ['ເຄື່ອງຂຽນ', 'Stationery', 4],
  other: ['ອື່ນໆ', 'Other', 9],
};

const MENUS: Record<string, Item[]> = {
  // Noodle stall: hot dishes at lunch, plus water and add-ons.
  'Canteen Stall 2 – Noodles': [
    ['ເຝີຊີ້ນງົວ', 'Beef pho', 'food', 20000],
    ['ເຝີໄກ່', 'Chicken pho', 'food', 18000],
    ['ເຂົ້າປຽກເສັ້ນ', 'Khao piak sen (rice noodle soup)', 'food', 15000],
    ['ເຂົ້າປຽກເຂົ້າ', 'Rice porridge', 'food', 12000],
    ['ໝີ່ນ້ຳ', 'Egg noodle soup', 'food', 18000],
    ['ເຂົ້າຜັດໄກ່', 'Chicken fried rice', 'food', 15000],
    ['ເຂົ້າໜຽວ ໄກ່ຈືນ', 'Sticky rice with fried chicken', 'food', 15000],
    ['ເຂົ້າຈີ່ປາເຕ້', 'Baguette sandwich', 'food', 15000],
    ['ໄຂ່ຕົ້ມ (ເພີ່ມ)', 'Boiled egg (extra)', 'other', 3000],
    ['ຊີ້ນເພີ່ມ', 'Extra meat', 'other', 5000],
    ['ນ້ຳດື່ມ', 'Drinking water', 'drink', 3000],
    ['ນ້ຳຊາເຢັນ', 'Iced tea', 'drink', 5000],
  ],
  // Drinks and snacks: breaks and after school.
  'Canteen Stall 3 – Drinks & Snacks': [
    ['ນ້ຳດື່ມ (ຂວດນ້ອຍ)', 'Water (small bottle)', 'drink', 3000],
    ['ນ້ຳອ້ອຍ', 'Sugarcane juice', 'drink', 6000],
    ['ນ້ຳໝາກພ້າວ', 'Coconut water', 'drink', 8000],
    ['ນົມເຢັນ', 'Iced milk', 'drink', 6000],
    ['ກາເຟລາວເຢັນ', 'Iced Lao coffee', 'drink', 8000],
    ['ຊາໄທເຢັນ', 'Thai iced tea', 'drink', 8000],
    ['ນ້ຳອັດລົມ', 'Soft drink', 'drink', 7000],
    ['ນ້ຳໝາກໄມ້ປັ່ນ', 'Fruit smoothie', 'drink', 12000],
    ['ເຂົ້າໜົມປັງ', 'Bread roll', 'snack', 5000],
    ['ເຂົ້າຫຼາມ', 'Khao lam (sticky rice in bamboo)', 'snack', 5000],
    ['ກ້ວຍທອດ', 'Fried banana', 'snack', 5000],
    ['ມັນຝຣັ່ງທອດ', 'French fries', 'snack', 7000],
    ['ໄສ້ກອກປີ້ງ', 'Grilled sausage', 'snack', 5000],
    ['ໂຢເກີດ', 'Yoghurt', 'snack', 6000],
    ['ໝາກມ່ວງສຸກ (ຖົງ)', 'Ripe mango (bag)', 'snack', 5000],
  ],
  // Stationery: what pupils run out of during the day.
  'Stationery & Bookstore': [
    ['ປຶ້ມຂຽນ 100 ໜ້າ', 'Exercise book, 100 pages', 'stationery', 8000],
    ['ປຶ້ມຂຽນ 200 ໜ້າ', 'Exercise book, 200 pages', 'stationery', 15000],
    ['ບິກສີຟ້າ', 'Blue pen', 'stationery', 3000],
    ['ບິກສີແດງ', 'Red pen', 'stationery', 3000],
    ['ສໍດຳ', 'Pencil', 'stationery', 2000],
    ['ຢາງລຶບ', 'Eraser', 'stationery', 2000],
    ['ໄມ້ເຫຼົາສໍ', 'Pencil sharpener', 'stationery', 3000],
    ['ໄມ້ບັນທັດ 30 ຊມ', 'Ruler, 30 cm', 'stationery', 5000],
    ['ກະດາດ A4 (10 ແຜ່ນ)', 'A4 paper (10 sheets)', 'stationery', 3000],
    ['ສີໄມ້ 12 ສີ', 'Coloured pencils, 12', 'stationery', 25000],
    ['ກາວ', 'Glue stick', 'stationery', 5000],
    ['ກະໄຕ', 'Scissors', 'stationery', 8000],
    ['ປາກກາເນັ້ນຂໍ້ຄວາມ', 'Highlighter', 'stationery', 5000],
    ['ແຟ້ມເອກະສານ', 'Document folder', 'stationery', 6000],
  ],
};

async function main() {
  for (const [shopNameEn, items] of Object.entries(MENUS)) {
    const shop = await prisma.shop.findFirst({
      where: { shopNameEn },
      select: { shopId: true, shopNameLo: true, _count: { select: { products: true } } },
    });
    if (!shop) {
      console.log(`- ${shopNameEn}: shop not found, skipped`);
      continue;
    }
    if (shop._count.products) {
      console.log(`- ${shop.shopNameLo}: already has ${shop._count.products} products, left as is`);
      continue;
    }
    const categoryIds = new Map<Category, number>();
    for (const kind of new Set(items.map((i) => i[2]))) {
      const [lo, en, order] = CATEGORY_NAMES[kind];
      const category = await prisma.shopProductCategory.upsert({
        where: { shopId_nameLo: { shopId: shop.shopId, nameLo: lo } },
        update: {},
        create: { shopId: shop.shopId, nameLo: lo, nameEn: en, sortOrder: order },
      });
      categoryIds.set(kind, category.categoryId);
    }
    await prisma.shopProduct.createMany({
      data: items.map(([nameLo, nameEn, kind, price], i) => ({ shopId: shop.shopId, nameLo, nameEn, categoryId: categoryIds.get(kind)!, price, sortOrder: i })),
    });
    console.log(`✓ ${shop.shopNameLo}: ${items.length} products`);
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
