import prisma from '../database/PrismaClient';
import { addDays, schoolDateValue } from '../../domain/schoolTime';
import { currentEnrolmentWhere } from './AcademicYear';

export type AttendanceStatus = 'present' | 'absent' | 'late' | 'excused';

class DailyAttendanceRepository {
  /**
   * First gate tap of the day → present/late. Never overrides a status a teacher
   * set or an approved leave; it only fills in the check-in time. An "auto"
   * absence (no tap by the cut-off) is replaced: the student did come, late.
   */
  async recordCheckIn(studentId: number, time: Date, lateMinutes = 0) {
    const date = schoolDateValue(time);
    const status = lateMinutes > 0 ? 'late' : 'present';

    const existing = await prisma.dailyAttendance.findUnique({
      where: { studentId_date: { studentId, date } },
    });
    if (!existing) {
      try {
        return await prisma.dailyAttendance.create({
          data: { studentId, date, status, source: 'card', firstCheckIn: time, lateMinutes },
        });
      } catch (err) {
        // Two taps at the same instant: the other one created the row first.
        if ((err as { code?: string }).code !== 'P2002') throw err;
        return prisma.dailyAttendance.findUnique({ where: { studentId_date: { studentId, date } } });
      }
    }
    if (existing.source === 'auto') {
      return prisma.dailyAttendance.update({
        where: { id: existing.id },
        data: { status, source: 'card', firstCheckIn: existing.firstCheckIn ?? time, lateMinutes: existing.lateMinutes ?? lateMinutes },
      });
    }
    if (!existing.firstCheckIn) {
      return prisma.dailyAttendance.update({ where: { id: existing.id }, data: { firstCheckIn: time, lateMinutes } });
    }
    return existing;
  }

  /** Back through the gate after going out: that departure no longer counts as leaving early. */
  async clearCheckOut(studentId: number, time: Date) {
    return prisma.dailyAttendance.updateMany({
      where: { studentId, date: schoolDateValue(time) },
      data: { lastCheckOut: null, earlyLeaveMinutes: null },
    });
  }

  /** A gate check-out: the day's last departure and how early it was (a later one replaces it). */
  async recordCheckOut(studentId: number, time: Date, earlyLeaveMinutes = 0) {
    const date = schoolDateValue(time);
    return prisma.dailyAttendance.updateMany({
      where: { studentId, date },
      data: { lastCheckOut: time, earlyLeaveMinutes },
    });
  }

  /**
   * Gate punctuality for one month (YYYY-MM): per student, days late and minutes late,
   * days left early and minutes left early. Only students with at least one of them,
   * worst first. Optionally limited to the students currently in one class.
   */
  async monthlyPunctuality(month: string, classId?: number) {
    const from = schoolDateValue(`${month}-01`);
    const next = new Date(from);
    next.setUTCMonth(next.getUTCMonth() + 1);
    let studentFilter: { in: number[] } | undefined;
    if (classId) {
      const enrolments = await prisma.classStudent.findMany({
        where: { classId, ...(await currentEnrolmentWhere()) },
        select: { studentId: true },
      });
      studentFilter = { in: enrolments.map((e) => e.studentId) };
    }
    const base = { date: { gte: from, lt: next }, ...(studentFilter ? { studentId: studentFilter } : {}) };
    const [late, early] = await Promise.all([
      prisma.dailyAttendance.groupBy({ by: ['studentId'], where: { ...base, lateMinutes: { gt: 0 } }, _count: { _all: true }, _sum: { lateMinutes: true } }),
      prisma.dailyAttendance.groupBy({ by: ['studentId'], where: { ...base, earlyLeaveMinutes: { gt: 0 } }, _count: { _all: true }, _sum: { earlyLeaveMinutes: true } }),
    ]);
    const ids = [...new Set([...late, ...early].map((r) => r.studentId))];
    const students = await prisma.student.findMany({
      where: { studentId: { in: ids } },
      select: {
        studentId: true, studentCode: true, fullNameEn: true, fullNameLo: true,
        classStudents: { where: { leftAt: null }, orderBy: { enrolledAt: 'desc' }, take: 1, select: { class: { select: { classNameEn: true, classNameLo: true } } } },
      },
    });
    const rows = students.map((st) => {
      const l = late.find((r) => r.studentId === st.studentId);
      const e = early.find((r) => r.studentId === st.studentId);
      return {
        studentId: st.studentId,
        studentCode: st.studentCode,
        fullNameEn: st.fullNameEn,
        fullNameLo: st.fullNameLo,
        classNameEn: st.classStudents[0]?.class.classNameEn ?? null,
        classNameLo: st.classStudents[0]?.class.classNameLo ?? null,
        lateDays: l?._count._all ?? 0,
        lateMinutes: l?._sum.lateMinutes ?? 0,
        earlyDays: e?._count._all ?? 0,
        earlyMinutes: e?._sum.earlyLeaveMinutes ?? 0,
      };
    });
    rows.sort((a, b) => b.lateMinutes - a.lateMinutes || b.earlyMinutes - a.earlyMinutes || a.studentCode.localeCompare(b.studentCode));
    const totals = rows.reduce(
      (t, r) => ({ lateDays: t.lateDays + r.lateDays, lateMinutes: t.lateMinutes + r.lateMinutes, earlyDays: t.earlyDays + r.earlyDays, earlyMinutes: t.earlyMinutes + r.earlyMinutes }),
      { lateDays: 0, lateMinutes: 0, earlyDays: 0, earlyMinutes: 0 },
    );
    return { month, rows, totals };
  }

  /** A class's attendance for one day, for the teacher's marking page. */
  async findForClass(classId: number, date: string) {
    const enrolments = await prisma.classStudent.findMany({
      where: { classId, ...(await currentEnrolmentWhere()) },
      select: { studentId: true },
    });
    return prisma.dailyAttendance.findMany({
      where: { date: schoolDateValue(date), studentId: { in: enrolments.map((e) => e.studentId) } },
    });
  }

  /**
   * Teacher/admin marks a class for a day. Only students currently enrolled in
   * `classId` are accepted, so a teacher can't write another class's attendance.
   */
  async saveForClass(
    classId: number,
    date: string,
    records: { studentId: number; status: AttendanceStatus; note?: string }[],
    recordedBy: number,
  ) {
    const enrolled = new Set(
      (await prisma.classStudent.findMany({
        where: { classId, ...(await currentEnrolmentWhere()) },
        select: { studentId: true },
      })).map((e) => e.studentId),
    );
    const outsiders = records.filter((r) => !enrolled.has(r.studentId)).map((r) => r.studentId);
    if (outsiders.length > 0) {
      throw Object.assign(new Error(`Students not in this class: ${outsiders.join(', ')}`), { statusCode: 400 });
    }

    const day = schoolDateValue(date);
    return prisma.$transaction(
      records.map((r) =>
        prisma.dailyAttendance.upsert({
          where: { studentId_date: { studentId: r.studentId, date: day } },
          create: { studentId: r.studentId, date: day, status: r.status, source: 'teacher', note: r.note ?? null, recordedBy },
          update: { status: r.status, source: 'teacher', note: r.note ?? null, recordedBy },
        }),
      ),
    );
  }

  /**
   * An approved leave marks every day of the leave as excused — except days a
   * teacher already marked explicitly, whose decision stands.
   */
  async markLeave(tx, studentId: number, startDate: Date, endDate: Date) {
    for (let day = schoolDateValue(startDate); day <= schoolDateValue(endDate); day = addDays(day, 1)) {
      const existing = await tx.dailyAttendance.findUnique({ where: { studentId_date: { studentId, date: day } } });
      if (!existing) {
        await tx.dailyAttendance.create({ data: { studentId, date: day, status: 'excused', source: 'leave' } });
      } else if (existing.source !== 'teacher') {
        await tx.dailyAttendance.update({ where: { id: existing.id }, data: { status: 'excused', source: 'leave' } });
      }
    }
  }
}

export default new DailyAttendanceRepository();
