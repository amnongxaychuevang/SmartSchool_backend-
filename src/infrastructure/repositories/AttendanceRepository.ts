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

  async create(data, db: Db = prisma) {
    return db.attendanceLog.create({
      data: {
        studentId: parseInt(data.studentId),
        cardId: data.cardId != null ? parseInt(data.cardId) : null,
        logType: data.logType,
        gateLocationEn: data.gateLocationEn ?? null,
        gateLocationLo: data.gateLocationLo ?? null,
        isManualEntry: data.isManualEntry ?? false,
        manualEntryBy: data.manualEntryBy ?? null,
      },
    });
  }
}

export default new AttendanceRepository();
