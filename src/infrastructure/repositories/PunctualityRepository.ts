import prisma from '../database/PrismaClient';
import { schoolDateValue, schoolDateString } from '../../domain/schoolTime';
import { dayPunctuality, type AttendanceScanSettings, type DayRules } from '../../domain/attendanceScan';
import { currentEnrolmentWhere } from './AcademicYear';

/**
 * Gate punctuality: the per-day exceptions (class dismissals, approved leave) and the
 * month report. Minutes are always worked out from the stored gate times with the
 * current rules, so a dismissal or leave recorded later is reflected everywhere.
 */
class PunctualityRepository {
  /** Today's rules for one student: their class's dismissal and any approved leave. */
  async rulesFor(studentId: number, when: Date): Promise<DayRules> {
    const date = schoolDateValue(when);
    const [enrolment, leave, closure] = await Promise.all([
      prisma.classStudent.findFirst({
        where: { studentId, leftAt: null },
        orderBy: { enrolledAt: 'desc' },
        select: { classId: true },
      }),
      prisma.leaveRequest.findFirst({
        where: { studentId, status: 'approved', startDate: { lte: date }, endDate: { gte: date } },
        select: { leaveId: true },
      }),
      prisma.schoolEvent.findFirst({
        where: { schoolClosed: true, startDate: { lte: date }, endDate: { gte: date } },
        select: { eventId: true },
      }),
    ]);
    const dismissal = enrolment
      ? await prisma.classDismissal.findUnique({ where: { classId_date: { classId: enrolment.classId, date } }, select: { dismissedAt: true } })
      : null;
    // A school day off (public holiday...) counts like leave: nothing is late or early.
    return { dismissedAt: dismissal?.dismissedAt ?? null, excused: !!leave || !!closure };
  }

  // ─── Class dismissals ────────────────────────────────────

  async listDismissals({ from, to, classId }: { from: string; to: string; classId?: number }) {
    return prisma.classDismissal.findMany({
      where: { date: { gte: schoolDateValue(from), lte: schoolDateValue(to) }, ...(classId ? { classId } : {}) },
      orderBy: [{ date: 'desc' }, { classId: 'asc' }],
      select: {
        id: true, classId: true, date: true, dismissedAt: true, reason: true, createdAt: true,
        class: { select: { classNameEn: true, classNameLo: true } },
        creator: { select: { fullNameEn: true, fullNameLo: true } },
      },
    });
  }

  /** One dismissal per class and day: saving again changes its time and reason. */
  async saveDismissal(data: { classId: number; date: string; dismissedAt: string; reason: string; createdBy: number }) {
    const date = schoolDateValue(data.date);
    return prisma.classDismissal.upsert({
      where: { classId_date: { classId: data.classId, date } },
      create: { classId: data.classId, date, dismissedAt: data.dismissedAt, reason: data.reason, createdBy: data.createdBy },
      update: { dismissedAt: data.dismissedAt, reason: data.reason, createdBy: data.createdBy },
    });
  }

  async deleteDismissal(id: number) {
    return prisma.classDismissal.delete({ where: { id } });
  }

  async findDismissal(id: number) {
    return prisma.classDismissal.findUnique({ where: { id } });
  }

  // ─── Month report ────────────────────────────────────────

  /**
   * Gate punctuality for one month (YYYY-MM): per student, days and minutes late,
   * days and minutes left early, departures covered by a class dismissal and days
   * excused by an approved leave. Only students with something to report, worst first.
   * Optionally limited to the students currently in one class.
   */
  async monthlyPunctuality(month: string, settings: AttendanceScanSettings, classId?: number) {
    const from = schoolDateValue(`${month}-01`);
    const next = new Date(from);
    next.setUTCMonth(next.getUTCMonth() + 1);

    const enrolments = await prisma.classStudent.findMany({
      where: { ...(await currentEnrolmentWhere()), ...(classId ? { classId } : {}) },
      select: { studentId: true, classId: true },
    });
    const classOf = new Map(enrolments.map((e) => [e.studentId, e.classId]));
    const studentFilter = classId ? { studentId: { in: enrolments.map((e) => e.studentId) } } : {};

    const [days, leaves, dismissals, closures] = await Promise.all([
      prisma.dailyAttendance.findMany({
        where: { date: { gte: from, lt: next }, ...studentFilter, OR: [{ firstCheckIn: { not: null } }, { lastCheckOut: { not: null } }] },
        select: { studentId: true, date: true, firstCheckIn: true, afternoonCheckIn: true, lastCheckOut: true },
      }),
      prisma.leaveRequest.findMany({
        where: { status: 'approved', startDate: { lt: next }, endDate: { gte: from }, ...studentFilter },
        select: { studentId: true, startDate: true, endDate: true },
      }),
      prisma.classDismissal.findMany({ where: { date: { gte: from, lt: next } }, select: { classId: true, date: true, dismissedAt: true } }),
      prisma.schoolEvent.findMany({ where: { schoolClosed: true, startDate: { lt: next }, endDate: { gte: from } }, select: { startDate: true, endDate: true } }),
    ]);
    const isClosed = (date: Date) => closures.some((c) => c.startDate <= date && c.endDate >= date);

    const dayKey = (d: Date) => schoolDateString(d);
    const dismissalAt = new Map<string, string>(dismissals.map((d) => [`${d.classId}|${dayKey(d.date)}`, d.dismissedAt]));
    const excused = (studentId: number, date: Date) =>
      leaves.some((l) => l.studentId === studentId && l.startDate <= date && l.endDate >= date);

    type Acc = { lateDays: number; lateMinutes: number; earlyDays: number; earlyMinutes: number; dismissedDays: number; excusedDays: number };
    const perStudent = new Map<number, Acc>();
    for (const day of days) {
      if (isClosed(day.date)) continue; // days off are not school days
      const cls = classOf.get(day.studentId);
      const rules: DayRules = {
        dismissedAt: cls ? dismissalAt.get(`${cls}|${dayKey(day.date)}`) ?? null : null,
        excused: excused(day.studentId, day.date),
      };
      const r = dayPunctuality(day, settings, rules);
      if (!r.late && !r.early && !r.dismissedEarly && !r.excused) continue;
      const acc = perStudent.get(day.studentId) ?? { lateDays: 0, lateMinutes: 0, earlyDays: 0, earlyMinutes: 0, dismissedDays: 0, excusedDays: 0 };
      if (r.late) { acc.lateDays += 1; acc.lateMinutes += r.late; }
      if (r.early) { acc.earlyDays += 1; acc.earlyMinutes += r.early; }
      if (r.dismissedEarly) acc.dismissedDays += 1;
      if (r.excused) acc.excusedDays += 1;
      perStudent.set(day.studentId, acc);
    }

    const students = await prisma.student.findMany({
      where: { studentId: { in: [...perStudent.keys()] } },
      select: {
        studentId: true, studentCode: true, fullNameEn: true, fullNameLo: true,
        classStudents: { where: { leftAt: null }, orderBy: { enrolledAt: 'desc' }, take: 1, select: { class: { select: { classNameEn: true, classNameLo: true } } } },
      },
    });
    const rows = students.map((st) => ({
      studentId: st.studentId,
      studentCode: st.studentCode,
      fullNameEn: st.fullNameEn,
      fullNameLo: st.fullNameLo,
      classNameEn: st.classStudents[0]?.class.classNameEn ?? null,
      classNameLo: st.classStudents[0]?.class.classNameLo ?? null,
      ...perStudent.get(st.studentId)!,
    }));
    rows.sort((a, b) => b.lateMinutes - a.lateMinutes || b.earlyMinutes - a.earlyMinutes || a.studentCode.localeCompare(b.studentCode));
    const totals = rows.reduce(
      (t, r) => ({
        lateDays: t.lateDays + r.lateDays, lateMinutes: t.lateMinutes + r.lateMinutes,
        earlyDays: t.earlyDays + r.earlyDays, earlyMinutes: t.earlyMinutes + r.earlyMinutes,
        dismissedDays: t.dismissedDays + r.dismissedDays, excusedDays: t.excusedDays + r.excusedDays,
      }),
      { lateDays: 0, lateMinutes: 0, earlyDays: 0, earlyMinutes: 0, dismissedDays: 0, excusedDays: 0 },
    );
    return { month, rows, totals };
  }
}

export default new PunctualityRepository();
