/*
 * Demo categories, products and pictures for the school shops (point of sale).
 *
 *   npm run db:seed-shop-products            # add what is missing (safe to re-run)
 *   npm run db:seed-shop-products -- --reset # rebuild the demo shops' menus from scratch
 *
 * Shops are matched by their English name. Without --reset nothing a seller has
 * entered is changed: missing categories and products are added, and a demo picture
 * is set only on products that have none. With --reset the demo shops' categories
 * and products are deleted first (past sales keep their lines: name and price were
 * copied when sold).
 *
 * Pictures: a CC0 / public-domain photo from prisma/demo-assets/shop-products/
 * (sources in its CREDITS.json) when there is one, else a generated icon picture.
 * They are copied to uploads/products/demo/. A seller can replace any of them; a
 * re-run only upgrades pictures that are still the generated icons.
 */
import { createHash } from 'crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import path from 'path';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const RESET = process.argv.includes('--reset');
const UPLOAD_ROOT = path.join(__dirname, '..', 'uploads');
const PICTURE_DIR = path.join(UPLOAD_ROOT, 'products', 'demo');
const PHOTO_ASSETS = path.join(__dirname, 'demo-assets', 'shop-products');
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// [nameLo, nameEn, price, icon]
type Item = [string, string, number, string];
interface CategoryMenu { lo: string; en: string; colors: [string, string]; items: Item[] }

const MENUS: Record<string, CategoryMenu[]> = {
  'Canteen Stall 2 – Noodles': [
    { lo: 'ເຝີ & ເສັ້ນ', en: 'Noodle soups', colors: ['#fde68a', '#f59e0b'], items: [
      ['ເຝີຊີ້ນງົວ', 'Beef pho', 20000, '🍜'],
      ['ເຝີໄກ່', 'Chicken pho', 18000, '🍜'],
      ['ເຝີແຫ້ງ', 'Dry pho', 18000, '🍝'],
      ['ເຂົ້າປຽກເສັ້ນ', 'Khao piak sen', 15000, '🍲'],
      ['ໝີ່ນ້ຳ', 'Egg noodle soup', 18000, '🍜'],
      ['ເຂົ້າປຸ້ນນ້ຳແກງ', 'Khao poon curry noodles', 15000, '🍛'],
      ['ໝີ່ຂົ້ວ', 'Fried noodles', 15000, '🍝'],
    ] },
    { lo: 'ເຂົ້າ & ອາຫານຈານດຽວ', en: 'Rice dishes', colors: ['#fed7aa', '#ea580c'], items: [
      ['ເຂົ້າຜັດໄກ່', 'Chicken fried rice', 15000, '🍛'],
      ['ເຂົ້າໜຽວ ໄກ່ຈືນ', 'Sticky rice with fried chicken', 15000, '🍗'],
      ['ເຂົ້າມັນໄກ່', 'Chicken rice', 18000, '🍚'],
      ['ເຂົ້າຂາໝູ', 'Braised pork leg rice', 20000, '🍖'],
      ['ລາບໄກ່ ເຂົ້າໜຽວ', 'Chicken larb with sticky rice', 18000, '🥗'],
      ['ເຂົ້າປຽກເຂົ້າ', 'Rice porridge', 12000, '🥣'],
      ['ເຂົ້າສວຍ ໄຂ່ດາວ', 'Rice with fried egg', 12000, '🍳'],
    ] },
    { lo: 'ຂອງກິນຫຼິ້ນ', en: 'Sides', colors: ['#fecaca', '#dc2626'], items: [
      ['ເຂົ້າຈີ່ປາເຕ້', 'Baguette sandwich', 15000, '🥖'],
      ['ຍໍທອດ', 'Fried spring rolls', 5000, '🥟'],
      ['ໄສ້ອົ່ວ', 'Lao sausage', 10000, '🌭'],
      ['ຕຳໝາກຫຸ່ງ', 'Papaya salad', 12000, '🥗'],
    ] },
    { lo: 'ເຄື່ອງດື່ມ', en: 'Drinks', colors: ['#bae6fd', '#0284c7'], items: [
      ['ນ້ຳດື່ມ', 'Drinking water', 3000, '💧'],
      ['ນ້ຳຊາເຢັນ', 'Iced tea', 5000, '🧋'],
      ['ນ້ຳໝາກກ້ຽງ', 'Orange juice', 7000, '🍊'],
    ] },
    { lo: 'ເພີ່ມເຕີມ', en: 'Extras', colors: ['#e5e7eb', '#6b7280'], items: [
      ['ໄຂ່ຕົ້ມ (ເພີ່ມ)', 'Boiled egg (extra)', 3000, '🥚'],
      ['ຊີ້ນເພີ່ມ', 'Extra meat', 5000, '🥩'],
      ['ເສັ້ນເພີ່ມ', 'Extra noodles', 3000, '🍜'],
      ['ເຂົ້າໜຽວເພີ່ມ', 'Extra sticky rice', 2000, '🍙'],
    ] },
  ],
  'Canteen Stall 3 – Drinks & Snacks': [
    { lo: 'ກາເຟ & ຊາ', en: 'Coffee & tea', colors: ['#e7d3c1', '#92400e'], items: [
      ['ກາເຟລາວເຢັນ', 'Iced Lao coffee', 8000, '☕'],
      ['ກາເຟຮ້ອນ', 'Hot coffee', 6000, '☕'],
      ['ກາເຟນົມສົດ', 'Latte', 10000, '🧋'],
      ['ຊາໄທເຢັນ', 'Thai iced tea', 8000, '🧋'],
      ['ຊາຂຽວນົມ', 'Green milk tea', 10000, '🍵'],
      ['ໂອວັນຕິນເຢັນ', 'Iced Ovaltine', 8000, '🥤'],
      ['ໂກໂກ້ເຢັນ', 'Iced cocoa', 8000, '🍫'],
    ] },
    { lo: 'ນ້ຳປັ່ນ & ນ້ຳໝາກໄມ້', en: 'Smoothies & juice', colors: ['#bbf7d0', '#16a34a'], items: [
      ['ນ້ຳໝາກໄມ້ປັ່ນ', 'Mixed fruit smoothie', 12000, '🥤'],
      ['ນ້ຳໝາກມ່ວງປັ່ນ', 'Mango smoothie', 12000, '🥭'],
      ['ນ້ຳໝາກໂມປັ່ນ', 'Watermelon smoothie', 10000, '🍉'],
      ['ນ້ຳອ້ອຍ', 'Sugarcane juice', 6000, '🎋'],
      ['ນ້ຳໝາກພ້າວ', 'Coconut water', 8000, '🥥'],
      ['ນ້ຳໝາກນາວ', 'Lime juice', 6000, '🍋'],
    ] },
    { lo: 'ນ້ຳດື່ມ & ນ້ຳອັດລົມ', en: 'Water & soft drinks', colors: ['#bae6fd', '#0284c7'], items: [
      ['ນ້ຳດື່ມ (ຂວດນ້ອຍ)', 'Water (small bottle)', 3000, '💧'],
      ['ນ້ຳດື່ມ (ຂວດໃຫຍ່)', 'Water (large bottle)', 6000, '💧'],
      ['ນ້ຳອັດລົມ', 'Soft drink', 7000, '🥤'],
      ['ນ້ຳໝາກໄມ້ກ່ອງ', 'Boxed juice', 5000, '🧃'],
    ] },
    { lo: 'ນົມ & ໂຢເກີດ', en: 'Milk & yoghurt', colors: ['#f1f5f9', '#64748b'], items: [
      ['ນົມເຢັນ', 'Iced milk', 6000, '🥛'],
      ['ນົມກ່ອງ', 'Boxed milk', 5000, '🧃'],
      ['ນົມຖົ່ວເຫຼືອງ', 'Soy milk', 5000, '🥛'],
      ['ໂຢເກີດ', 'Yoghurt', 6000, '🍶'],
    ] },
    { lo: 'ຂະໜົມ', en: 'Snacks', colors: ['#fbcfe8', '#db2777'], items: [
      ['ເຂົ້າໜົມປັງ', 'Bread roll', 5000, '🍞'],
      ['ເຂົ້າຫຼາມ', 'Khao lam', 5000, '🎋'],
      ['ກ້ວຍທອດ', 'Fried banana', 5000, '🍌'],
      ['ມັນຝຣັ່ງທອດ', 'French fries', 7000, '🍟'],
      ['ໄສ້ກອກປີ້ງ', 'Grilled sausage', 5000, '🌭'],
      ['ເຂົ້າໜົມຄົກ', 'Coconut pancakes', 6000, '🥞'],
      ['ໂດນັດ', 'Doughnut', 5000, '🍩'],
      ['ເຂົ້າໜົມເຄັກ', 'Cake slice', 7000, '🍰'],
      ['ມັນຝຣັ່ງແຜ່ນ', 'Potato chips', 5000, '🥔'],
      ['ໄອສະກຣີມ', 'Ice cream', 5000, '🍦'],
    ] },
    { lo: 'ໝາກໄມ້', en: 'Fruit', colors: ['#d9f99d', '#65a30d'], items: [
      ['ໝາກມ່ວງສຸກ (ຖົງ)', 'Ripe mango (bag)', 5000, '🥭'],
      ['ໝາກໂມ (ຖ້ວຍ)', 'Watermelon (cup)', 5000, '🍉'],
      ['ໝາກຫຸ່ງ (ຖ້ວຍ)', 'Papaya (cup)', 5000, '🍈'],
      ['ໝາກກ້ວຍ', 'Bananas', 5000, '🍌'],
      ['ໝາກແອັບເປີ້ນ', 'Apple', 5000, '🍎'],
    ] },
  ],
  'Stationery & Bookstore': [
    { lo: 'ປຶ້ມ & ເຈ້ຍ', en: 'Books & paper', colors: ['#c7d2fe', '#4f46e5'], items: [
      ['ປຶ້ມຂຽນ 100 ໜ້າ', 'Exercise book, 100 pages', 8000, '📓'],
      ['ປຶ້ມຂຽນ 200 ໜ້າ', 'Exercise book, 200 pages', 15000, '📔'],
      ['ປຶ້ມແບບຝຶກຫັດຄະນິດ', 'Maths workbook', 12000, '📘'],
      ['ປຶ້ມບັນທຶກນ້ອຍ', 'Small notebook', 5000, '📒'],
      ['ກະດາດ A4 (10 ແຜ່ນ)', 'A4 paper (10 sheets)', 3000, '📄'],
      ['ກະດາດສີ (10 ແຜ່ນ)', 'Coloured paper (10 sheets)', 5000, '🗒️'],
      ['ຊອງເອກະສານ', 'Envelope', 2000, '✉️'],
    ] },
    { lo: 'ບິກ & ສໍ', en: 'Pens & pencils', colors: ['#bfdbfe', '#2563eb'], items: [
      ['ບິກສີຟ້າ', 'Blue pen', 3000, '🖊️'],
      ['ບິກສີແດງ', 'Red pen', 3000, '🖊️'],
      ['ບິກສີດຳ', 'Black pen', 3000, '🖊️'],
      ['ສໍດຳ', 'Pencil', 2000, '✏️'],
      ['ສໍກົດ', 'Mechanical pencil', 5000, '✏️'],
      ['ໄສ້ສໍກົດ', 'Pencil leads', 3000, '✏️'],
      ['ປາກກາເນັ້ນຂໍ້ຄວາມ', 'Highlighter', 5000, '🖍️'],
      ['ນ້ຳຢາລົບຄຳຜິດ', 'Correction pen', 6000, '🖊️'],
    ] },
    { lo: 'ອຸປະກອນຮຽນ', en: 'Study tools', colors: ['#e9d5ff', '#7c3aed'], items: [
      ['ຢາງລຶບ', 'Eraser', 2000, '🧽'],
      ['ໄມ້ເຫຼົາສໍ', 'Pencil sharpener', 3000, '✏️'],
      ['ໄມ້ບັນທັດ 30 ຊມ', 'Ruler, 30 cm', 5000, '📏'],
      ['ໄມ້ສາມແຈ', 'Set square', 5000, '📐'],
      ['ວົງວຽນ', 'Compass', 10000, '🧭'],
      ['ເຄື່ອງຄິດເລກ', 'Calculator', 45000, '🧮'],
      ['ກະໄຕ', 'Scissors', 8000, '✂️'],
    ] },
    { lo: 'ສີ & ສິລະປະ', en: 'Colours & art', colors: ['#fecdd3', '#e11d48'], items: [
      ['ສີໄມ້ 12 ສີ', 'Coloured pencils, 12', 25000, '🖍️'],
      ['ສີນ້ຳ 12 ສີ', 'Watercolours, 12', 30000, '🎨'],
      ['ສີເທຍນ 12 ສີ', 'Crayons, 12', 15000, '🖍️'],
      ['ພູ່ກັນ', 'Paintbrush', 5000, '🖌️'],
      ['ກາວ', 'Glue stick', 5000, '🧴'],
      ['ດິນໜຽວ', 'Modelling clay', 10000, '🧱'],
    ] },
    { lo: 'ກະເປົ໋າ & ອື່ນໆ', en: 'Bags & other', colors: ['#fef08a', '#ca8a04'], items: [
      ['ແຟ້ມເອກະສານ', 'Document folder', 6000, '📁'],
      ['ກະເປົ໋າສໍ', 'Pencil case', 20000, '👝'],
      ['ກະເປົ໋າເປ້', 'School backpack', 120000, '🎒'],
      ['ສາຍຄໍບັດນັກຮຽນ', 'Student card lanyard', 5000, '🪪'],
    ] },
  ],
};

/** An illustration: the product's icon on its category's colours (SVG, ~1 KB). */
function picture(icon: string, [light, dark]: [string, string]): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${light}"/><stop offset="1" stop-color="${dark}"/></linearGradient></defs>
  <rect width="400" height="300" fill="url(#g)"/>
  <circle cx="200" cy="150" r="96" fill="#ffffff" fill-opacity="0.35"/>
  <text x="200" y="152" font-size="120" text-anchor="middle" dominant-baseline="central" font-family="'Segoe UI Emoji','Apple Color Emoji','Noto Color Emoji',sans-serif">${icon}</text>
</svg>`;
}

/** Writes a picture, named by its content so a changed picture never hits a stale cache. */
function savePicture(content: string | Buffer, ext: 'svg' | 'webp'): string {
  const name = `${createHash('sha1').update(content).digest('hex').slice(0, 16)}.${ext}`;
  writeFileSync(path.join(PICTURE_DIR, name), content);
  return `/uploads/products/demo/${name}`;
}

/** The product's photo if the demo assets have one, else its generated icon picture. */
function productPicture(nameEn: string, icon: string, colors: [string, string]): string {
  const photo = path.join(PHOTO_ASSETS, `${slug(nameEn)}.webp`);
  return existsSync(photo) ? savePicture(readFileSync(photo), 'webp') : savePicture(picture(icon, colors), 'svg');
}

/** A picture this seed made earlier as an icon (safe to upgrade to a photo). */
const isGeneratedIcon = (url: string | null) => !!url && url.startsWith('/uploads/products/demo/') && url.endsWith('.svg');

async function main() {
  mkdirSync(PICTURE_DIR, { recursive: true });
  for (const [shopNameEn, categories] of Object.entries(MENUS)) {
    const shop = await prisma.shop.findFirst({ where: { shopNameEn }, select: { shopId: true, shopNameLo: true } });
    if (!shop) {
      console.log(`- ${shopNameEn}: shop not found, skipped`);
      continue;
    }
    if (RESET) {
      await prisma.shopProduct.deleteMany({ where: { shopId: shop.shopId } });
      await prisma.shopProductCategory.deleteMany({ where: { shopId: shop.shopId } });
    }
    const existing = new Map(
      (await prisma.shopProduct.findMany({ where: { shopId: shop.shopId }, select: { productId: true, nameLo: true, photoUrl: true } }))
        .map((p) => [p.nameLo, p]),
    );
    let added = 0;
    let pictured = 0;
    let order = 0;
    for (const [c, menu] of categories.entries()) {
      const category = await prisma.shopProductCategory.upsert({
        where: { shopId_nameLo: { shopId: shop.shopId, nameLo: menu.lo } },
        update: {},
        create: { shopId: shop.shopId, nameLo: menu.lo, nameEn: menu.en, sortOrder: c + 1 },
      });
      for (const [nameLo, nameEn, price, icon] of menu.items) {
        order += 1;
        const photoUrl = productPicture(nameEn, icon, menu.colors);
        const found = existing.get(nameLo);
        if (found) {
          if ((!found.photoUrl || isGeneratedIcon(found.photoUrl)) && found.photoUrl !== photoUrl) {
            await prisma.shopProduct.update({ where: { productId: found.productId }, data: { photoUrl } });
            pictured += 1;
          }
          continue;
        }
        await prisma.shopProduct.create({
          data: { shopId: shop.shopId, categoryId: category.categoryId, nameLo, nameEn, price, photoUrl, sortOrder: order },
        });
        added += 1;
      }
    }
    console.log(`✓ ${shop.shopNameLo}: ${categories.length} categories, ${added} products added${pictured ? `, ${pictured} pictures set` : ''}`);
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
