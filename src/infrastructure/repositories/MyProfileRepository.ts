import prisma from '../database/PrismaClient';
import { checkAddress } from './Address';

const place = { select: { nameLo: true, nameEn: true } } as const;

/** "1234567890" → "•••• 7890": enough to recognise the account, not to copy it. */
export const maskAccount = (n: string | null | undefined) => (n ? `•••• ${n.slice(-4)}` : null);

/**
 * The school's record of the signed-in user, for their own Profile screen (read-only:
 * the office keeps it). A teacher sees their work details; a parent their own details.
 * Never the salary or a full bank account number.
 */
class MyProfileRepository {
  async teacherDetails(userId: number) {
    const t = await prisma.teacher.findUnique({
      where: { userId },
      select: {
        employeeCode: true, gender: true, specialization: true, qualification: true, hireDate: true,
        bankName: true, bankAccountName: true, bankAccountNumber: true,
        village: true, unit: true, address: true, provinceId: true, districtId: true, province: place, district: place,
        homeroomClasses: { select: { classId: true, classNameLo: true, classNameEn: true }, orderBy: { classNameEn: 'asc' } },
      },
    });
    if (!t) return null;
    const { bankAccountNumber, ...rest } = t;
    return { ...rest, bankAccountNumber: maskAccount(bankAccountNumber) };
  }

  async parentDetails(userId: number) {
    return prisma.parent.findUnique({
      where: { userId },
      select: { occupation: true, emergencyContact: true, village: true, unit: true, address: true, provinceId: true, districtId: true, province: place, district: place },
    });
  }

  /**
   * Saves what the user may change on their own record: gender and address for a teacher;
   * occupation, emergency contact and address for a parent. Anything else is ignored.
   */
  async updateOwnRecord(userId: number, portal: 'teacher' | 'parent', input: Record<string, unknown>) {
    const allowed = portal === 'teacher'
      ? [...ADDRESS_KEYS, 'gender']
      : [...ADDRESS_KEYS, 'occupation', 'emergencyContact'];
    const data: Record<string, unknown> = {};
    for (const key of allowed) if (input[key] !== undefined) data[key] = input[key];
    if (!Object.keys(data).length) return;

    await prisma.$transaction(async (tx) => {
      const model = portal === 'teacher' ? tx.teacher : tx.parent;
      const existing = await (model as any).findUnique({ where: { userId }, select: { districtId: true } });
      if (!existing) throw Object.assign(new Error('Profile not found'), { statusCode: 404 });
      await checkAddress(tx, data, async () => existing.districtId);
      await (model as any).update({ where: { userId }, data });
    });
  }
}

const ADDRESS_KEYS = ['provinceId', 'districtId', 'village', 'unit', 'address'];

export default new MyProfileRepository();
