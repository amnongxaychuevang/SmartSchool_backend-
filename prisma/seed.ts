import { PrismaClient  } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { LAO_PROVINCES } from './data/laoDivisions';
const prisma = new PrismaClient();

async function main() {
  // Always seed roles (safe with upsert)
  // The three built-in roles; each signs in to its own portal and cannot be deleted.
  const roles = [
    { code: 'admin', nameEn: 'Admin', nameLo: 'ແອັດມິນ', portal: 'admin' as const, isSystem: true },
    { code: 'teacher', nameEn: 'Teacher', nameLo: 'ອາຈານ', portal: 'teacher' as const, isSystem: true },
    { code: 'parent', nameEn: 'Parent', nameLo: 'ຜູ້ປົກຄອງ', portal: 'parent' as const, isSystem: true },
    // A shop's seller: point of sale only (see migration 20261201040000_shopkeeper_role).
    { code: 'shopkeeper', nameEn: 'Shopkeeper', nameLo: 'ຄົນຂາຍຮ້ານ', portal: 'admin' as const, isSystem: true }
  ];

  let adminRole = null;
  for (const role of roles) {
    const r = await prisma.role.upsert({
      where: { code: role.code },
      update: { portal: role.portal, isSystem: true },
      create: role
    });
    if (role.code === 'admin') adminRole = r;
  }
  // The shopkeeper role sells only (its permissions are locked as a built-in role).
  const shopkeeper = await prisma.role.findUnique({ where: { code: 'shopkeeper' } });
  if (shopkeeper) {
    await prisma.rolePermission.upsert({
      where: { roleId_permission: { roleId: shopkeeper.roleId, permission: 'finance.pos' } },
      update: {},
      create: { roleId: shopkeeper.roleId, permission: 'finance.pos' },
    });
  }
  console.log('Role options seeded ✓');

  // Default grade types (only if none exist yet — admins may rename or add their own).
  if ((await prisma.gradeType.count()) === 0) {
    await prisma.gradeType.createMany({
      data: [
        { typeNameEn: 'Monthly test', typeNameLo: 'ສອບເສັງປະຈຳເດືອນ', weightPercent: 20 },
        { typeNameEn: 'Midterm exam', typeNameLo: 'ສອບເສັງກາງພາກ', weightPercent: 30 },
        { typeNameEn: 'Final exam', typeNameLo: 'ສອບເສັງທ້າຍພາກ', weightPercent: 40 },
        { typeNameEn: 'Homework / participation', typeNameLo: 'ວຽກບ້ານ / ການມີສ່ວນຮ່ວມ', weightPercent: 10 },
      ],
    });
    console.log('Grade types seeded ✓');
  }

  // Ethnicities (reference list for dropdowns). Upsert by code so re-running
  // keeps names up to date without duplicating rows or breaking student links.
  const ethnicities = [
    { code: 'laoLoum', nameLo: 'ລາວລຸ່ມ', nameEn: 'Lao Loum', sortOrder: 1 },
    { code: 'laoSoung', nameLo: 'ລາວສູງ', nameEn: 'Lao Soung', sortOrder: 2 },
    { code: 'laoTerng', nameLo: 'ລາວເທິງ', nameEn: 'Lao Terng', sortOrder: 3 },
  ];
  for (const e of ethnicities) {
    await prisma.ethnicity.upsert({ where: { code: e.code }, update: e, create: e });
  }
  console.log('Ethnicities seeded ✓');

  // Provinces & districts, with fixed ids so student links stay valid across re-seeds.
  for (const { districts, id, ...p } of LAO_PROVINCES) {
    await prisma.province.upsert({ where: { provinceId: id }, update: p, create: { provinceId: id, ...p } });
    for (const { id: districtId, ...d } of districts) {
      const data = { ...d, provinceId: id };
      await prisma.district.upsert({ where: { districtId }, update: data, create: { districtId, ...data } });
    }
  }
  console.log('Provinces & districts seeded ✓');

  // First admin account, created once. In production the email and password must come
  // from SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD: the dev defaults are in a public repo.
  const { email, password } = adminCredentials();
  const existingAdmin = await prisma.user.findFirst({ where: { email } });

  if (existingAdmin) {
    console.log(`Admin user ${email} already exists, skipping.`);
    return;
  }

  const passwordHash = await bcrypt.hash(password, 10);

  await prisma.user.create({
    data: {
      fullNameEn: 'System Admin',
      fullNameLo: 'ຜູ້ເບິ່ງແຍງລະບົບ',
      email,
      phoneNumber: process.env.SEED_ADMIN_PHONE || '+856 20 5555 5555',
      passwordHash,
      roleId: adminRole.roleId,
      isActive: true,
      langPref: 'lo',
    }
  });

  // Never print a password that was set on purpose.
  console.log(`Admin user created: ${email}${process.env.SEED_ADMIN_PASSWORD ? '' : ' / password123 (dev default)'}`);
}

const DEV_ADMIN = { email: 'admin@smartschool.com', password: 'password123' };
const WEAK = /^(password|admin|123456|qwerty|changeme|change_me)/i;

function adminCredentials() {
  const email = process.env.SEED_ADMIN_EMAIL?.trim();
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (process.env.NODE_ENV !== 'production') {
    return { email: email || DEV_ADMIN.email, password: password || DEV_ADMIN.password };
  }
  if (!email || !password) {
    throw new Error('Production seed needs SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD in the environment.');
  }
  if (password.length < 12 || WEAK.test(password)) {
    throw new Error('SEED_ADMIN_PASSWORD is too weak: use at least 12 characters, not a common password.');
  }
  return { email, password };
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
