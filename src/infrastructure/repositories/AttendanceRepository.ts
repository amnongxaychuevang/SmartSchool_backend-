import type { Prisma } from '@prisma/client';
import prisma from '../database/PrismaClient';
import { startOfSchoolDay } from '../../domain/schoolTime';

type Db = Prisma.TransactionClient | typeof prisma;

class AttendanceRepository {
  /**
   * Runs `fn` in a transaction holding a row lock on the student, so two scans of the
   * same card arriving together are decided one after the other (no double log).
   */
  async withStudentLock<T>(studentId: number, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT student_id FROM students WHERE student_id = ${Number(studentId)} FOR UPDATE`;
      return fn(tx);
    });
  }

  /**
   * Get the most recent attendance log for a student, today only.
   * Used to decide whether a new scan should be recorded as check-in or check-out.
   */
  async getLastLogToday(studentId, db: Db = prisma) {
    return db.attendanceLog.findFirst({
      where: {
        studentId: parseInt(studentId),
        logTime: { gte: startOfSchoolDay() },
      },
      orderBy: { logTime: 'desc' },
    });
  }

  /**
   * One page of today's gate logs (newest first), optionally for one gate, with the
   * day's total and per-type counts (which cover every page).
   */
  async listToday({ gate, manual, page = 1, limit = 20 }: { gate?: string; manual?: boolean; page?: number; limit?: number } = {}) {
    const where = {
      logTime: { gte: startOfSchoolDay() },
      ...(gate ? { gateLocationEn: gate } : {}),
      ...(manual ? { isManualEntry: true } : {}),
    };
    const [logs, grouped] = await Promise.all([
      prisma.attendanceLog.findMany({
        where,
        orderBy: [{ logTime: 'desc' }, { logId: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        select: {
          logId: true,
          logType: true,
          logTime: true,
          gateLocationEn: true,
          lateMinutes: true,
          earlyLeaveMinutes: true,
          isManualEntry: true,
          remark: true,
          manualEnterer: { select: { fullNameEn: true, fullNameLo: true } },
          student: {
            select: {
              studentId: true, studentCode: true, fullNameEn: true, fullNameLo: true, photoUrl: true,
              // The student's class now (the kiosk shows it instead of the code).
              classStudents: { where: { leftAt: null }, orderBy: { enrolledAt: 'desc' }, take: 1, select: { class: { select: { classNameEn: true, classNameLo: true } } } },
            },
          },
        },
      }),
      prisma.attendanceLog.groupBy({ by: ['logType'], where, _count: { _all: true } }),
    ]);
    const count = (type: string) => grouped.find((g) => g.logType === type)?._count._all ?? 0;
    const counts = { checkIn: count('check_in'), checkOut: count('check_out') };
    return { logs, total: counts.checkIn + counts.checkOut, page, limit, counts };
  }

  /** Active students for the on-behalf form: name, code or card UID; with their class and card. */
  async searchStudentsForManualEntry(search: string, limit = 20) {
    const q = search.trim();
    return prisma.student.findMany({
      where: {
        status: 'active',
        ...(q ? {
          OR: [
            { studentCode: { contains: q } },
            { fullNameEn: { contains: q } },
            { fullNameLo: { contains: q } },
            { cards: { some: { cardUid: { contains: q } } } },
          ],
        } : {}),
      },
      orderBy: { studentCode: 'asc' },
      take: limit,
      select: {
        studentId: true, studentCode: true, fullNameEn: true, fullNameLo: true, photoUrl: true,
        classStudents: { where: { leftAt: null }, orderBy: { enrolledAt: 'desc' }, take: 1, select: { class: { select: { classNameEn: true, classNameLo: true } } } },
        cards: { where: { status: 'active' }, take: 1, select: { cardUid: true } },
      },
    });
  }

  async create(data, db: Db = prisma) {
    return db.attendanceLog.create({
      data: {
        studentId: parseInt(data.studentId),
        cardId: data.cardId != null ? parseInt(data.cardId) : null,
        logType: data.logType,
        gateLocationEn: data.gateLocationEn ?? null,
        gateLocationLo: data.gateLocationLo ?? null,
        isManualEntry: data.isManualEntry ?? false,
        lateMinutes: data.lateMinutes ?? null,
        earlyLeaveMinutes: data.earlyLeaveMinutes ?? null,
        manualEntryBy: data.manualEntryBy ?? null,
        remark: data.remark ?? null,
      },
    });
  }
}

export default new AttendanceRepository();
