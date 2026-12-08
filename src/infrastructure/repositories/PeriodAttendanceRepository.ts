import type { Prisma } from '@prisma/client';
import prisma from '../database/PrismaClient';
import { schoolDateString, schoolDateValue, schoolMinutesOfDay } from '../../domain/schoolTime';
import dispatcher from '../notifications/NotificationDispatcher';
import { dayStatusFromLesson, defaultPeriodStatus, forgotCardNotice, registerState, summarizeStatuses, weekdayOf, type AttendanceStatus } from '../../domain/periodAttendance';
import { currentEnrolmentWhere } from './AcademicYear';

const fail = (message: string, statusCode: number) => Object.assign(new Error(message), { statusCode });

const slotInclude = {
  classSubject: {
    select: {
      id: true,
      classId: true,
      teacherId: true,
      class: { select: { classId: true, classNameEn: true, classNameLo: true } },
      subject: { select: { subjectId: true, subjectNameEn: true, subjectNameLo: true } },
    },
  },
} as const;

/** A TIME column's wall-clock "HH:MM" (stored as 1970-01-01THH:MM:00Z — never shift it). */
const clock = (d: Date) => d.toISOString().slice(11, 16);

const studentSelect = { studentId: true, studentCode: true, fullNameEn: true, fullNameLo: true, photoUrl: true } as const;

/** Students in a class now (this year's enrolment, not left), by name. */
async function classStudents(classId: number) {
  const rows = await prisma.classStudent.findMany({
    where: { classId, ...(await currentEnrolmentWhere()) },
    select: { student: { select: studentSelect } },
    orderBy: { student: { fullNameLo: 'asc' } },
  });
  return rows.map((r) => r.student);
}

class PeriodAttendanceRepository {
  /**
   * A teacher's lessons on a day (that weekday, active term), split into still to do
   * and done. Each carries its state (checked / now / missing / later) on the school's
   * clock; `current` is the lesson being taught now if its register isn't taken yet,
   * for the page to open straight away. (The day's own status comes from the gate,
   * so there is no morning register for teachers.)
   */
  async teacherDay(teacherUserId: number, date: string) {
    const day = schoolDateValue(date);
    const at = new Date();
    const today = schoolDateString(at);
    const mins = schoolMinutesOfDay(at);
    const now = `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
    const slots = await prisma.schedule.findMany({
      where: {
        dayOfWeek: weekdayOf(date),
        classSubject: { teacherId: teacherUserId, term: { status: 'active' } },
      },
      orderBy: { startTime: 'asc' },
      include: slotInclude,
    });

    const records = slots.length
      ? await prisma.periodAttendance.findMany({
        where: { date: day, scheduleId: { in: slots.map((s) => s.scheduleId) } },
        select: { scheduleId: true, status: true, updatedAt: true },
      })
      : [];

    const periods = await Promise.all(slots.map(async (s) => {
      const mine = records.filter((r) => r.scheduleId === s.scheduleId);
      const studentCount = await prisma.classStudent.count({ where: { classId: s.classSubject.classId, ...(await currentEnrolmentWhere()) } });
      return {
        state: registerState({ checked: mine.length > 0, date, today, now, start: clock(s.startTime), end: clock(s.endTime) }),
        scheduleId: s.scheduleId,
        startTime: s.startTime,
        endTime: s.endTime,
        roomNumber: s.roomNumber,
        class: s.classSubject.class,
        subject: s.classSubject.subject,
        studentCount,
        checked: mine.length
          ? { ...summarizeStatuses(mine.map((r) => r.status as AttendanceStatus)), at: mine.reduce((a, r) => (r.updatedAt > a ? r.updatedAt : a), mine[0].updatedAt) }
          : null,
      };
    }));


    const current = periods.find((p) => p.state === 'now')?.scheduleId ?? null;
    return {
      date,
      current,
      todo: periods.filter((p) => p.state !== 'checked'),
      done: periods.filter((p) => p.state === 'checked'),
    };
  }

  /** The slot, checked to be this teacher's (admins with attendance rights may open any). */
  async slotFor(scheduleId: number, user: { userId: number; role: string }) {
    const slot = await prisma.schedule.findUnique({ where: { scheduleId }, include: slotInclude });
    if (!slot) throw fail('Lesson not found', 404);
    if (user.role === 'teacher' && slot.classSubject.teacherId !== user.userId) throw fail('You do not teach this lesson', 403);
    return slot;
  }

  /**
   * One lesson's register for a day: the class's students with the saved status,
   * or where they start (absent / on leave for the day carries over), plus the
   * day's gate times.
   */
  async roster(scheduleId: number, date: string, user: { userId: number; role: string }) {
    const slot = await this.slotFor(scheduleId, user);
    if (slot.dayOfWeek !== weekdayOf(date)) throw fail('This lesson is not on that day', 400);
    const day = schoolDateValue(date);
    const students = await classStudents(slot.classSubject.classId);
    const ids = students.map((s) => s.studentId);
    const [saved, daily] = await Promise.all([
      prisma.periodAttendance.findMany({ where: { scheduleId, date: day, studentId: { in: ids } }, select: { studentId: true, status: true, note: true } }),
      prisma.dailyAttendance.findMany({ where: { date: day, studentId: { in: ids } }, select: { studentId: true, status: true, source: true, firstCheckIn: true, lastCheckOut: true } }),
    ]);
    const savedBy = new Map(saved.map((r) => [r.studentId, r]));
    const dailyBy = new Map(daily.map((r) => [r.studentId, r]));
    return {
      period: {
        scheduleId: slot.scheduleId,
        startTime: slot.startTime,
        endTime: slot.endTime,
        roomNumber: slot.roomNumber,
        class: slot.classSubject.class,
        subject: slot.classSubject.subject,
      },
      checked: saved.length > 0,
      students: students.map((s) => {
        const d = dailyBy.get(s.studentId);
        const r = savedBy.get(s.studentId);
        return {
          ...s,
          status: (r?.status as AttendanceStatus) ?? defaultPeriodStatus(d?.status as AttendanceStatus | undefined),
          note: r?.note ?? null,
          day: d ? { status: d.status, source: d.source, firstCheckIn: d.firstCheckIn, lastCheckOut: d.lastCheckOut } : null,
        };
      }),
    };
  }

  /**
   * Save a lesson's register; only students in the class now are accepted. A student
   * in class who has no day record (or only the cut-off's absence) forgot their card:
   * their day is set from the lesson (see dayStatusFromLesson).
   */
  async save(
    scheduleId: number,
    date: string,
    records: { studentId: number; status: AttendanceStatus; note?: string }[],
    user: { userId: number; role: string },
  ) {
    const slot = await this.slotFor(scheduleId, user);
    if (slot.dayOfWeek !== weekdayOf(date)) throw fail('This lesson is not on that day', 400);
    const enrolled = new Set((await classStudents(slot.classSubject.classId)).map((s) => s.studentId));
    const outsiders = records.filter((r) => !enrolled.has(r.studentId)).map((r) => r.studentId);
    if (outsiders.length) throw fail(`Students not in this class: ${outsiders.join(', ')}`, 400);

    const day = schoolDateValue(date);
    const saved = await prisma.$transaction(records.map((r) => prisma.periodAttendance.upsert({
      where: { scheduleId_date_studentId: { scheduleId, date: day, studentId: r.studentId } },
      create: {
        scheduleId,
        classSubjectId: slot.classSubject.id,
        date: day,
        periodStart: slot.startTime,
        studentId: r.studentId,
        status: r.status,
        note: r.note ?? null,
        recordedBy: user.userId,
      },
      update: { status: r.status, note: r.note ?? null, recordedBy: user.userId },
    })));
    await this.fillDayFromLesson(day, records, user.userId, slot);
    return summarizeStatuses(saved.map((r) => r.status as AttendanceStatus));
  }

  private async fillDayFromLesson(
    day: Date,
    records: { studentId: number; status: AttendanceStatus }[],
    recordedBy: number,
    slot: { startTime: Date; classSubject: { subject: { subjectNameEn: string; subjectNameLo: string } } },
  ) {
    const inClass = records.filter((r) => r.status === 'present' || r.status === 'late');
    if (!inClass.length) return;
    const existing = await prisma.dailyAttendance.findMany({
      where: { date: day, studentId: { in: inClass.map((r) => r.studentId) } },
      select: { studentId: true, status: true, source: true },
    });
    const byStudent = new Map(existing.map((d) => [d.studentId, d]));
    const fixes = inClass
      .map((r) => ({
        studentId: r.studentId,
        wasAbsent: byStudent.has(r.studentId),
        status: dayStatusFromLesson((byStudent.get(r.studentId) as Parameters<typeof dayStatusFromLesson>[0]) ?? null, r.status),
      }))
      .filter((f): f is { studentId: number; wasAbsent: boolean; status: AttendanceStatus } => f.status !== null);
    if (!fixes.length) return;
    await prisma.$transaction(fixes.map((f) => prisma.dailyAttendance.upsert({
      where: { studentId_date: { studentId: f.studentId, date: day } },
      create: { studentId: f.studentId, date: day, status: f.status, source: 'teacher', recordedBy },
      update: { status: f.status, source: 'teacher', recordedBy },
    })));

    // Tell the parents: no tap at the gate (perhaps the card was forgotten) but in class.
    // Only the first lesson that fills the gap notifies: after it the day is the teacher's.
    const names = await prisma.student.findMany({
      where: { studentId: { in: fixes.map((f) => f.studentId) } },
      select: { studentId: true, fullNameEn: true, fullNameLo: true },
    });
    const nameOf = new Map(names.map((n) => [n.studentId, n]));
    for (const f of fixes) {
      const n = nameOf.get(f.studentId);
      if (!n) continue;
      const { messageEn, messageLo } = forgotCardNotice({
        nameEn: n.fullNameEn,
        nameLo: n.fullNameLo || n.fullNameEn,
        subjectEn: slot.classSubject.subject.subjectNameEn,
        subjectLo: slot.classSubject.subject.subjectNameLo || slot.classSubject.subject.subjectNameEn,
        time: clock(slot.startTime),
        wasAbsent: f.wasAbsent,
      });
      dispatcher.notifyParents(f.studentId, 'check_in', messageEn, messageLo)
        .catch((err) => console.error('[PeriodAttendance] forgot-card notice failed:', err.message));
    }
  }

  /**
   * Lesson records, newest first, with the subject, the teacher and the day's own status,
   * plus counts per status over the whole filter (the status filter narrows only the list).
   * `skippedOnly`: absent from the lesson although in school that day (present/late) —
   * worked out per row, so that view is limited to a range of days.
   */
  async lessonPage(f: {
    studentIds?: number[];
    classId?: number;
    from?: string;
    to?: string;
    status?: AttendanceStatus;
    skippedOnly?: boolean;
    page: number;
    limit: number;
  }) {
    const where: Prisma.PeriodAttendanceWhereInput = {
      ...(f.studentIds ? { studentId: { in: f.studentIds } } : {}),
      ...(f.classId ? { classSubject: { classId: f.classId } } : {}),
      ...(f.from || f.to ? { date: { ...(f.from ? { gte: schoolDateValue(f.from) } : {}), ...(f.to ? { lte: schoolDateValue(f.to) } : {}) } } : {}),
    };
    const listWhere: Prisma.PeriodAttendanceWhereInput = f.skippedOnly
      ? { ...where, status: 'absent' }
      : f.status ? { ...where, status: f.status } : where;
    const orderBy: Prisma.PeriodAttendanceOrderByWithRelationInput[] = [{ date: 'desc' }, { periodStart: 'desc' }, { studentId: 'asc' }];
    const select = {
      id: true, date: true, periodStart: true, status: true, note: true, studentId: true,
      student: { select: { studentId: true, studentCode: true, fullNameEn: true, fullNameLo: true, photoUrl: true } },
      classSubject: {
        select: {
          class: { select: { classId: true, classNameEn: true, classNameLo: true } },
          subject: { select: { subjectNameEn: true, subjectNameLo: true } },
          teacher: { select: { fullNameEn: true, fullNameLo: true } },
        },
      },
      schedule: { select: { endTime: true } },
    } satisfies Prisma.PeriodAttendanceSelect;

    // The day's status for each row (one query for the rows on screen).
    const withDay = async (rows: Prisma.PeriodAttendanceGetPayload<{ select: typeof select }>[]) => {
      const days = rows.length
        ? await prisma.dailyAttendance.findMany({
          where: { OR: rows.map((r) => ({ studentId: r.studentId, date: r.date })) },
          select: { studentId: true, date: true, status: true, firstCheckIn: true },
        })
        : [];
      const key = (id: number, d: Date) => `${id}:${d.toISOString().slice(0, 10)}`;
      const byKey = new Map(days.map((d) => [key(d.studentId, d.date), d]));
      return rows.map(({ classSubject, schedule, studentId: _s, ...r }) => {
        const d = byKey.get(key(r.student.studentId, r.date));
        return {
          ...r,
          periodEnd: schedule?.endTime ?? null,
          class: classSubject.class,
          subject: classSubject.subject,
          teacher: classSubject.teacher,
          day: d ? { status: d.status, firstCheckIn: d.firstCheckIn } : null,
        };
      });
    };

    const groups = await prisma.periodAttendance.groupBy({ by: ['status'], where, _count: { _all: true } });
    const summary = { present: 0, absent: 0, late: 0, excused: 0 };
    for (const g of groups) summary[g.status] = g._count._all;

    if (f.skippedOnly) {
      const absent = await withDay(await prisma.periodAttendance.findMany({ where: listWhere, orderBy, select, take: 5000 }));
      const skipped = absent.filter((r) => r.day && (r.day.status === 'present' || r.day.status === 'late'));
      return { items: skipped.slice((f.page - 1) * f.limit, f.page * f.limit), total: skipped.length, page: f.page, limit: f.limit, summary };
    }
    const [rows, total] = await Promise.all([
      prisma.periodAttendance.findMany({ where: listWhere, orderBy, select, skip: (f.page - 1) * f.limit, take: f.limit }),
      prisma.periodAttendance.count({ where: listWhere }),
    ]);
    return { items: await withDay(rows), total, page: f.page, limit: f.limit, summary };
  }
}

export default new PeriodAttendanceRepository();
