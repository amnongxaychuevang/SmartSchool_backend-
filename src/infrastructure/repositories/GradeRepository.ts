import prisma from '../database/PrismaClient';

// A grade belongs to a ClassSubject (class + subject + term). Responses still carry
// a top-level `subject` (and now `class` / `term`) so existing screens keep working.
const include = {
  student: { select: { studentId: true, studentCode: true, fullNameEn: true, fullNameLo: true, photoUrl: true } },
  classSubject: {
    select: {
      id: true,
      class: { select: { classId: true, classNameEn: true, classNameLo: true } },
      subject: { select: { subjectId: true, subjectNameEn: true, subjectNameLo: true } },
      term: { select: { termId: true, termNameEn: true, termNameLo: true, academicYear: true } },
    },
  },
  teacher: { select: { userId: true, fullNameEn: true, fullNameLo: true } },
  gradeType: { select: { typeId: true, typeNameEn: true, typeNameLo: true } },
};

export function flattenGrade(grade) {
  if (!grade) return grade;
  const { classSubject, ...rest } = grade;
  return {
    ...rest,
    subjectId: classSubject.subject.subjectId,
    classId: classSubject.class.classId,
    subject: classSubject.subject,
    class: classSubject.class,
    term: classSubject.term,
  };
}

class GradeRepository {
  async findMany({ studentId, subjectId, classId, termId, gradeMonth, search, page = 1, limit = 30 }: any = {}) {
    const skip = (page - 1) * limit;
    const where: any = {
      ...(studentId ? { studentId: parseInt(studentId) } : {}),
      ...(gradeMonth ? { gradeMonth } : {}),
      classSubject: {
        ...(subjectId ? { subjectId: parseInt(subjectId) } : {}),
        ...(classId ? { classId: parseInt(classId) } : {}),
        ...(termId ? { termId: parseInt(termId) } : {}),
      },
    };

    if (search) {
      where.student = {
        OR: [
          { studentCode: { contains: search } },
          { fullNameEn: { contains: search } },
          { fullNameLo: { contains: search } },
        ],
      };
    }

    const [grades, total] = await Promise.all([
      prisma.grade.findMany({ where, skip, take: limit, orderBy: { recordedAt: 'desc' }, include }),
      prisma.grade.count({ where }),
    ]);

    return { grades: grades.map(flattenGrade), total, page, limit };
  }

  /**
   * A grade sheet: one class subject + grade type + month. Returns the class roster
   * (everyone still in the class) and the grade each student already has on this sheet.
   */
  async findSheet({ classSubjectId, gradeTypeId, gradeMonth }: { classSubjectId: number; gradeTypeId: number | null; gradeMonth: string | null }) {
    const classSubject = await prisma.classSubject.findUnique({
      where: { id: classSubjectId },
      select: { id: true, classId: true, teacherId: true },
    });
    if (!classSubject) return null;
    const [roster, grades] = await Promise.all([
      prisma.classStudent.findMany({
        where: { classId: classSubject.classId, leftAt: null },
        select: { student: { select: { studentId: true, studentCode: true, fullNameEn: true, fullNameLo: true, photoUrl: true } } },
      }),
      prisma.grade.findMany({
        where: { classSubjectId, gradeTypeId, gradeMonth },
        select: { gradeId: true, studentId: true, score: true, maxScore: true, remarks: true, isPublished: true, updatedAt: true, recordedAt: true },
        orderBy: { gradeId: 'asc' },
      }),
    ]);
    const students = roster.map((r) => r.student)
      .sort((a, b) => (a.studentCode || '').localeCompare(b.studentCode || ''));
    // Older data may hold more than one row for a sheet; the newest one wins.
    const byStudent = new Map<number, (typeof grades)[number]>();
    for (const g of grades) byStudent.set(g.studentId, g);
    return { classSubject, students, grades: [...byStudent.values()] };
  }

  /**
   * Saves a whole sheet at once: updates each student's grade on it, or creates it.
   * Students left blank are not touched. Returns how many rows were created / updated.
   */
  async saveSheet({ classSubjectId, gradeTypeId, gradeMonth, maxScore, isPublished, teacherId, entries }: {
    classSubjectId: number; gradeTypeId: number | null; gradeMonth: string | null; maxScore: number;
    isPublished: boolean; teacherId: number; entries: { studentId: number; score: number; remarks?: string | null }[];
  }) {
    const existing = await prisma.grade.findMany({
      where: { classSubjectId, gradeTypeId, gradeMonth, studentId: { in: entries.map((e) => e.studentId) } },
      select: { gradeId: true, studentId: true },
      orderBy: { gradeId: 'asc' },
    });
    const idByStudent = new Map<number, number>();
    for (const g of existing) idByStudent.set(g.studentId, g.gradeId);

    let created = 0;
    let updated = 0;
    await prisma.$transaction(entries.map((e) => {
      const data = { score: e.score, maxScore, isPublished, remarks: e.remarks || null };
      const gradeId = idByStudent.get(e.studentId);
      if (gradeId) {
        updated++;
        return prisma.grade.update({ where: { gradeId }, data });
      }
      created++;
      return prisma.grade.create({
        data: { ...data, studentId: e.studentId, classSubjectId, teacherId, gradeTypeId, gradeMonth },
      });
    }));
    return { created, updated };
  }

  async findById(gradeId) {
    return flattenGrade(await prisma.grade.findUnique({ where: { gradeId: parseInt(gradeId) }, include }));
  }

  async findGradeTypes() {
    return prisma.gradeType.findMany({ orderBy: { typeNameEn: 'asc' } });
  }

  async create(data) {
    return flattenGrade(await prisma.grade.create({ data, include }));
  }

  async update(gradeId, data) {
    return flattenGrade(await prisma.grade.update({ where: { gradeId: parseInt(gradeId) }, data, include }));
  }

  async delete(gradeId) {
    return prisma.grade.delete({ where: { gradeId: parseInt(gradeId) } });
  }
}

export default new GradeRepository();
