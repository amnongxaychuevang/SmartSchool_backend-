import prisma from '../database/PrismaClient';
import { readAutoAbsenceSettings } from '../../domain/autoAbsence';
import { daysBetween } from '../../domain/dismissalNotice';
import { schoolDateString, schoolDateValue } from '../../domain/schoolTime';

/**
 * The school days from `from` to `to` (YYYY-MM-DD): the school week from the attendance
 * settings (default Monday–Friday) minus calendar days the school is closed.
 */
export async function schoolDaysBetween(from: string, to: string): Promise<string[]> {
  const [autoAbsence, closures] = await Promise.all([
    prisma.schoolSetting.findUnique({ where: { key: 'autoAbsence' } }),
    prisma.schoolEvent.findMany({
      where: { schoolClosed: true, startDate: { lte: schoolDateValue(to) }, endDate: { gte: schoolDateValue(from) } },
      select: { startDate: true, endDate: true },
    }),
  ]);
  const { schoolDays } = readAutoAbsenceSettings(autoAbsence?.value);
  const ranges = closures.map((c) => [schoolDateString(c.startDate), schoolDateString(c.endDate)] as const);
  return daysBetween(from, to).filter(
    (d) => schoolDays.includes(new Date(`${d}T12:00:00Z`).getUTCDay()) && !ranges.some(([s, e]) => d >= s && d <= e),
  );
}
