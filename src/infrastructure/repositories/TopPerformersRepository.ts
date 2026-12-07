import prisma from '../database/PrismaClient';
import { schoolDateString } from '../../domain/schoolTime';

/** "YYYY-MM" of the month before the school's current month (Asia/Vientiane). */
export function previousSchoolMonth(now: Date = new Date()): string {
  const [y, m] = schoolDateString(now).split('-').map(Number);
  const year = m === 1 ? y - 1 : y;
  const month = m === 1 ? 12 : m - 1;
  return `${year}-${String(month).padStart(2, '0')}`;
}

/**
 * The top 3 students of each class for one month: the average of their published
 * scores that month in that class's subjects (each score as % of its max). Only
 * students still enrolled in the class are ranked; a month with no published
 * scores gives no classes.
 */
export async function topPerformersForMonth(month: string = previousSchoolMonth()) {
  const grades = await prisma.grade.findMany({
    where: {
      gradeMonth: month,
      isPublished: true,
      score: { not: null },
      student: { status: 'active' },
    },
    select: {
      studentId: true,
      score: true,
      maxScore: true,
      classSubject: { select: { classId: true } },
    },
  });

  // classId -> studentId -> [sum of %, count]
  const byClass = new Map<number, Map<number, [number, number]>>();
  for (const g of grades) {
    const max = Number(g.maxScore) || 100;
    const pct = (Number(g.score) / max) * 100;
    const classId = g.classSubject.classId;
    const students = byClass.get(classId) ?? new Map<number, [number, number]>();
    const acc = students.get(g.studentId) ?? [0, 0];
    students.set(g.studentId, [acc[0] + pct, acc[1] + 1]);
    byClass.set(classId, students);
  }
  if (!byClass.size) return { month, classes: [] };

  const classIds = [...byClass.keys()];
  const [classes, enrolments] = await Promise.all([
    prisma.class.findMany({
      where: { classId: { in: classIds } },
      select: { classId: true, classNameEn: true, classNameLo: true },
      orderBy: { classNameEn: 'asc' },
    }),
    prisma.classStudent.findMany({
      where: { classId: { in: classIds }, leftAt: null },
      select: {
        classId: true,
        student: { select: { studentId: true, studentCode: true, fullNameEn: true, fullNameLo: true, photoUrl: true } },
      },
    }),
  ]);

  const enrolled = new Map<string, (typeof enrolments)[number]['student']>();
  for (const e of enrolments) enrolled.set(`${e.classId}:${e.student.studentId}`, e.student);

  const result = classes.map((cls) => {
    const ranked = [...(byClass.get(cls.classId) ?? new Map()).entries()]
      .map(([studentId, [sum, n]]) => ({ student: enrolled.get(`${cls.classId}:${studentId}`), averageGrade: Math.round((sum / n) * 10) / 10 }))
      .filter((r) => r.student)
      .sort((a, b) => b.averageGrade - a.averageGrade || a.student!.fullNameEn.localeCompare(b.student!.fullNameEn))
      .slice(0, 3)
      .map((r) => ({ ...r.student!, averageGrade: r.averageGrade }));
    return {
      classId: cls.classId,
      className: cls.classNameEn,
      classNameEn: cls.classNameEn,
      classNameLo: cls.classNameLo,
      topStudents: ranked,
    };
  }).filter((c) => c.topStudents.length > 0);

  return { month, classes: result };
}
