import type { Prisma } from '@prisma/client';
import prisma from '../database/PrismaClient';
import { currentEnrolmentWhere } from './AcademicYear';
import { scheduleInclude, flattenSchedule } from './ScheduleRepository';
import { ADDRESS_INCLUDE, checkAddress } from './Address';
import { schoolDateString } from '../../domain/schoolTime';

// Never select the whole user row: it holds the password hash.
const USER_SELECT = {
  userId: true, fullNameEn: true, fullNameLo: true, email: true,
  phoneNumber: true, avatarUrl: true, isActive: true, lastLogin: true,
} as const;

// The children linked to a parent (from the student form), for the list and the summary card.
const CHILDREN_SELECT = {
  select: {
    relationship: true,
    isPrimaryContact: true,
    student: { select: { studentId: true, studentCode: true, fullNameEn: true, fullNameLo: true, photoUrl: true, status: true } },
  },
  orderBy: { studentId: 'asc' },
} as const;

class ParentRepository {
  /**
   * List parents with user info; optional search and active/inactive filter.
   */
  /** The list filters as a Prisma where — used by the list and its export. */
  listWhere({ search = '', status }: any = {}) {
    return {
      ...(status === 'active' || status === 'inactive' ? { user: { isActive: status === 'active' } } : {}),
      ...(search
        ? {
            OR: [
              { user: { fullNameEn: { contains: search } } },
              { user: { fullNameLo: { contains: search } } },
              { user: { email: { contains: search } } },
              { user: { phoneNumber: { contains: search } } },
            ],
          }
        : {}),
    };
  }

  async findMany({ search = '', page = 1, limit = 20, status }: any = {}) {
    const skip = (page - 1) * limit;
    const where = this.listWhere({ search, status });

    const [parents, total] = await Promise.all([
      prisma.parent.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        // Only what the list shows — the national ID stays on the single-parent API.
        select: {
          parentId: true,
          userId: true,
          occupation: true,
          village: true,
          address: true,
          emergencyContact: true,
          ...ADDRESS_INCLUDE,
          user: { select: USER_SELECT },
          studentLinks: CHILDREN_SELECT,
        },
      }),
      prisma.parent.count({ where }),
    ]);

    return { parents, total, page, limit };
  }

  /** Every active parent, just enough to pick one from a list (no pagination). */
  async findOptions() {
    const users = await prisma.user.findMany({
      where: { isActive: true, parent: { isNot: null } },
      select: { userId: true, fullNameEn: true, fullNameLo: true, phoneNumber: true },
      orderBy: { fullNameLo: 'asc' },
    });
    return users;
  }

  async findById(parentId) {
    const id = parseInt(parentId);
    if (!Number.isInteger(id)) return null;
    return prisma.parent.findUnique({
      where: { parentId: id },
      include: { user: { select: USER_SELECT }, ...ADDRESS_INCLUDE, studentLinks: CHILDREN_SELECT },
    });
  }

  async setPhoto(userId: number, avatarUrl: string | null) {
    await prisma.user.update({ where: { userId }, data: { avatarUrl } });
  }

  async create(userData, parentData) {
    return prisma.$transaction(async (tx) => {
      await checkAddress(tx, parentData);
      const user = await tx.user.create({ data: { ...userData, role: { connect: { code: 'parent' } } } });
      return tx.parent.create({
        data: { ...parentData, userId: user.userId },
        include: { user: { select: USER_SELECT }, ...ADDRESS_INCLUDE, studentLinks: CHILDREN_SELECT },
      });
    });
  }

  async update(parentId, userData, parentData) {
    return prisma.$transaction(async (tx) => {
      const existing = await tx.parent.findUnique({ where: { parentId: parseInt(parentId) } });
      if (!existing) throw Object.assign(new Error('Parent not found'), { statusCode: 404 });
      await checkAddress(tx, parentData, async () => existing.districtId);

      if (Object.keys(userData).length > 0) {
        await tx.user.update({ where: { userId: existing.userId }, data: userData });
      }

      return tx.parent.update({
        where: { parentId: parseInt(parentId) },
        data: parentData,
        include: { user: { select: USER_SELECT }, ...ADDRESS_INCLUDE, studentLinks: CHILDREN_SELECT },
      });
    });
  }

  async findMyChildren(parentUserId) {
    const parentStudents = await prisma.parentStudent.findMany({
      where: { parentUserId: parseInt(parentUserId) },
      include: {
        student: {
          include: {
            classStudents: {
              include: { class: true },
            },
          },
        },
      }
    });
    // Extract students from the pivot table
    return parentStudents.map(ps => ps.student);
  }

  /** Throws 403 unless the student is linked to this parent. */
  /** The ids of every child linked to this parent. */
  async childIds(parentUserId): Promise<number[]> {
    const links = await prisma.parentStudent.findMany({ where: { parentUserId: parseInt(parentUserId) }, select: { studentId: true } });
    return links.map((l) => l.studentId);
  }

  async assertChild(studentId, parentUserId) {
    const link = await prisma.parentStudent.findUnique({
      where: { uq_parent_student: { parentUserId: parseInt(parentUserId), studentId: parseInt(studentId) } },
      select: { studentId: true },
    });
    if (!link) throw Object.assign(new Error('Unauthorized or not your child'), { statusCode: 403 });
  }

  async findChildAttendance(studentId, parentUserId) {
    const link = await prisma.parentStudent.findUnique({
      where: { uq_parent_student: { parentUserId: parseInt(parentUserId), studentId: parseInt(studentId) } }
    });
    if (!link) {
      throw Object.assign(new Error('Unauthorized or not your child'), { statusCode: 403 });
    }

    // Daily status (present / late / absent / excused) rather than raw gate taps —
    // that's what the parent screen shows.
    return prisma.dailyAttendance.findMany({
      where: { studentId: parseInt(studentId) },
      orderBy: { date: 'desc' },
      take: 100,
      select: { id: true, date: true, status: true, firstCheckIn: true, lastCheckOut: true, note: true },
    });
  }

  /**
   * One page of days, newest first, for one child or (studentId null) all of this parent's
   * children, optionally within one month ("YYYY-MM"), with the count per status for the
   * summary above the table. Each day names its child.
   */
  async findChildAttendancePage(
    studentId: number | string | null,
    parentUserId,
    { month, status, page, limit }: { month?: string; status?: 'present' | 'late' | 'absent' | 'excused'; page: number; limit: number },
  ) {
    let studentIds: number[];
    if (studentId) {
      await this.assertChild(studentId, parentUserId);
      studentIds = [Number(studentId)];
    } else {
      const links = await prisma.parentStudent.findMany({ where: { parentUserId: parseInt(parentUserId) }, select: { studentId: true } });
      studentIds = links.map((l) => l.studentId);
    }
    const where: Prisma.DailyAttendanceWhereInput = { studentId: { in: studentIds } };
    if (month) {
      const [y, m] = month.split('-').map(Number);
      where.date = { gte: new Date(Date.UTC(y, m - 1, 1)), lt: new Date(Date.UTC(y, m, 1)) };
    }
    // The status filter narrows the list; the summary keeps counting every status of the month.
    const listWhere: Prisma.DailyAttendanceWhereInput = status ? { ...where, status } : where;
    const enrolment = await currentEnrolmentWhere();
    const [rows, total, groups] = await Promise.all([
      prisma.dailyAttendance.findMany({
        where: listWhere,
        orderBy: [{ date: 'desc' }, { studentId: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true, date: true, status: true, firstCheckIn: true, lastCheckOut: true, note: true,
          student: {
            select: {
              studentId: true, studentCode: true, fullNameEn: true, fullNameLo: true,
              // The class they are in this school year.
              classStudents: { where: enrolment, take: 1, select: { class: { select: { classNameEn: true, classNameLo: true } } } },
            },
          },
        },
      }),
      prisma.dailyAttendance.count({ where: listWhere }),
      prisma.dailyAttendance.groupBy({ by: ['status'], where, _count: { _all: true } }),
    ]);
    const summary = { present: 0, late: 0, absent: 0, excused: 0 };
    for (const g of groups) summary[g.status] = g._count._all;
    const items = rows.map(({ student: { classStudents, ...student }, ...day }) => ({
      ...day,
      student: { ...student, class: classStudents[0]?.class ?? null },
    }));
    return { items, total, page, limit, summary };
  }

  async findChildGrades(studentId, parentUserId) {
    const link = await prisma.parentStudent.findUnique({
      where: { uq_parent_student: { parentUserId: parseInt(parentUserId), studentId: parseInt(studentId) } }
    });
    if (!link) {
      throw Object.assign(new Error('Unauthorized or not your child'), { statusCode: 403 });
    }

    // Parents see only grades a teacher or admin has published; drafts stay hidden.
    const grades = await prisma.grade.findMany({
      where: { studentId: parseInt(studentId), isPublished: true },
      include: {
        classSubject: { include: { subject: true, class: true, term: true } },
        gradeType: true,
      },
      orderBy: { recordedAt: 'desc' }
    });
    return grades.map(({ classSubject, ...g }) => ({
      ...g,
      // Same top-level ids as GradeRepository's flattenGrade (the report card groups by subjectId).
      subjectId: classSubject.subjectId,
      classId: classSubject.classId,
      termId: classSubject.termId,
      // `subject.class` kept for the existing parent grades screen.
      subject: { ...classSubject.subject, class: classSubject.class },
      class: classSubject.class,
      term: classSubject.term,
    }));
  }

  async findChildWallet(studentId, parentUserId) {
    const link = await prisma.parentStudent.findUnique({
      where: { uq_parent_student: { parentUserId: parseInt(parentUserId), studentId: parseInt(studentId) } }
    });
    if (!link) {
      throw Object.assign(new Error('Unauthorized or not your child'), { statusCode: 403 });
    }

    return prisma.walletAccount.findUnique({
      where: { studentId: parseInt(studentId) },
      include: {
        transactions: {
          orderBy: { createdAt: 'desc' },
          take: 20,
          include: {
            shop: { select: { shopId: true, shopNameEn: true, shopNameLo: true } },
            refund: { select: { transactionId: true, createdAt: true } },
          },
        }
      }
    });
  }
  /** One page of a child's wallet history, newest first (empty when the child has no wallet yet). */
  async findChildTransactions(studentId, parentUserId, { page, limit }: { page: number; limit: number }) {
    await this.assertChild(studentId, parentUserId);
    const wallet = await prisma.walletAccount.findUnique({ where: { studentId: parseInt(studentId) }, select: { walletId: true } });
    if (!wallet) return { items: [], total: 0, page, limit };
    const where = { walletId: wallet.walletId };
    const [items, total] = await Promise.all([
      prisma.walletTransaction.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { transactionId: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        include: {
          shop: { select: { shopId: true, shopNameEn: true, shopNameLo: true } },
          refund: { select: { transactionId: true, createdAt: true } },
        },
      }),
      prisma.walletTransaction.count({ where }),
    ]);
    return { items, total, page, limit };
  }

  async getAnnouncements(parentUserId, paging?: { page: number; limit: number }, search?: string) {
    // Classes the parent's children are in this year, for class-targeted announcements.
    const enrolments = await prisma.classStudent.findMany({
      where: {
        ...(await currentEnrolmentWhere()),
        student: { parentStudents: { some: { parentUserId: parseInt(parentUserId) } } },
      },
      select: { classId: true },
    });
    const classIds = enrolments.map((e) => e.classId);

    const where = {
      AND: [
        {
          OR: [
            { targetAudience: { in: ['all', 'parents'] } },
            { targetAudience: 'class', classId: { in: classIds } },
          ],
        },
        { OR: [{ expiryDate: null }, { expiryDate: { gte: new Date() } }] },
        ...(search ? [{ OR: [
          { titleLo: { contains: search } }, { titleEn: { contains: search } },
          { contentLo: { contains: search } }, { contentEn: { contains: search } },
        ] }] : []),
      ],
    } as Prisma.AnnouncementWhereInput;
    const orderBy = [{ publishDate: 'desc' as const }, { announcementId: 'desc' as const }];
    if (!paging) return prisma.announcement.findMany({ where, orderBy });
    const [items, total] = await Promise.all([
      prisma.announcement.findMany({ where, orderBy, include: { class: { select: { classNameEn: true, classNameLo: true } } }, skip: (paging.page - 1) * paging.limit, take: paging.limit }),
      prisma.announcement.count({ where }),
    ]);
    return { items, total, ...paging };
  }

  async getChildSchedule(studentId, parentUserId) {
    const link = await prisma.parentStudent.findUnique({
      where: { uq_parent_student: { parentUserId: parseInt(parentUserId), studentId: parseInt(studentId) } }
    });
    if (!link) throw Object.assign(new Error('Unauthorized'), { statusCode: 403 });

    const studentClasses = await prisma.classStudent.findMany({
      where: { studentId: parseInt(studentId), ...(await currentEnrolmentWhere()) },
      select: { classId: true }
    });
    const classIds = studentClasses.map(sc => sc.classId);

    const rows = await prisma.schedule.findMany({
      where: { classSubject: { classId: { in: classIds } } },
      include: scheduleInclude,
      orderBy: [
        { dayOfWeek: 'asc' },
        { startTime: 'asc' }
      ]
    });
    return rows.map(flattenSchedule);
  }

  async getLeaveRequests(studentId, parentUserId, paging?: { page: number; limit: number }) {
    const link = await prisma.parentStudent.findUnique({
      where: { uq_parent_student: { parentUserId: parseInt(parentUserId), studentId: parseInt(studentId) } }
    });
    if (!link) throw Object.assign(new Error('Unauthorized'), { statusCode: 403 });

    const where = { studentId: parseInt(studentId) };
    const orderBy = [{ requestedAt: 'desc' as const }, { leaveId: 'desc' as const }];
    if (!paging) return prisma.leaveRequest.findMany({ where, orderBy });
    const [items, total] = await Promise.all([
      prisma.leaveRequest.findMany({ where, orderBy, skip: (paging.page - 1) * paging.limit, take: paging.limit }),
      prisma.leaveRequest.count({ where }),
    ]);
    return { items, total, ...paging };
  }

  /** One page of leave requests for every child linked to this parent, newest first, with the child's name. */
  async getAllLeaveRequests(parentUserId: number, paging: { page: number; limit: number }, search?: string) {
    const where = {
      student: { parentStudents: { some: { parentUserId } } },
      ...(search ? {
        OR: [
          { reason: { contains: search } },
          { student: { fullNameLo: { contains: search } } },
          { student: { fullNameEn: { contains: search } } },
        ],
      } : {}),
    };
    const orderBy = [{ requestedAt: 'desc' as const }, { leaveId: 'desc' as const }];
    const [items, total] = await Promise.all([
      prisma.leaveRequest.findMany({
        where, orderBy, skip: (paging.page - 1) * paging.limit, take: paging.limit,
        include: { student: { select: { studentId: true, fullNameEn: true, fullNameLo: true } } },
      }),
      prisma.leaveRequest.count({ where }),
    ]);
    return { items, total, ...paging };
  }

  async createLeaveRequest(studentId, parentUserId, data) {
    const link = await prisma.parentStudent.findUnique({
      where: { uq_parent_student: { parentUserId: parseInt(parentUserId), studentId: parseInt(studentId) } }
    });
    if (!link) throw Object.assign(new Error('Unauthorized'), { statusCode: 403 });

    const created = await prisma.leaveRequest.create({
      data: {
        studentId: parseInt(studentId),
        parentUserId: parseInt(parentUserId),
        startDate: new Date(data.startDate),
        endDate: new Date(data.endDate),
        reason: data.reason,
        documentUrl: data.documentUrl,
        status: 'pending'
      },
      include: {
        student: {
          select: {
            fullNameLo: true,
            fullNameEn: true,
            studentCode: true,
            classStudents: {
              where: { leftAt: null },
              take: 1,
              orderBy: { enrolledAt: 'desc' },
              include: { class: { select: { classNameLo: true, classNameEn: true, homeroomTeacherId: true } } }
            }
          }
        }
      }
    });

    // Notify homeroom teacher
    const classStudent = created.student?.classStudents?.[0];
    const homeroomTeacherId = classStudent?.class?.homeroomTeacherId;
    if (homeroomTeacherId) {
      const studentName = created.student.fullNameLo || created.student.fullNameEn;
      const className = classStudent.class.classNameLo || classStudent.class.classNameEn;
      const start = created.startDate.toISOString().slice(0, 10);
      const end = created.endDate.toISOString().slice(0, 10);

      await prisma.notification.create({
        data: {
          recipientUserId: homeroomTeacherId,
          studentId: parseInt(studentId),
          type: 'general',
          channel: 'app_push',
          titleLo: 'ຄຳຂໍລາພັກຂອງນັກຮຽນ',
          titleEn: 'Student Leave Request',
          messageLo: `ນັກຮຽນ ${studentName} (${className}) ຂໍລາພັກ ວັນທີ ${start} ຫາ ${end}`,
          messageEn: `Student ${studentName} (${className}) requested leave from ${start} to ${end}`,
          link: '/teacher/leaves',
        }
      }).catch(() => {});
    }

    return created;
  }

  async getSpendingLimits(studentId, parentUserId) {
    const link = await prisma.parentStudent.findUnique({
      where: { uq_parent_student: { parentUserId: parseInt(parentUserId), studentId: parseInt(studentId) } }
    });
    if (!link) throw Object.assign(new Error('Unauthorized'), { statusCode: 403 });

    return prisma.spendingLimit.findUnique({
      where: { studentId: parseInt(studentId) }
    });
  }

  async updateSpendingLimits(studentId, parentUserId, data) {
    const link = await prisma.parentStudent.findUnique({
      where: { uq_parent_student: { parentUserId: parseInt(parentUserId), studentId: parseInt(studentId) } }
    });
    if (!link) throw Object.assign(new Error('Unauthorized'), { statusCode: 403 });

    return prisma.spendingLimit.upsert({
      where: { studentId: parseInt(studentId) },
      update: {
        dailyMax: data.dailyMax ? parseFloat(data.dailyMax) : null,
        weeklyMax: data.weeklyMax ? parseFloat(data.weeklyMax) : null,
        perTransactionMax: data.perTransactionMax ? parseFloat(data.perTransactionMax) : null,
        alertThreshold: data.alertThreshold ? parseFloat(data.alertThreshold) : null,
        setBy: parseInt(parentUserId)
      },
      create: {
        studentId: parseInt(studentId),
        dailyMax: data.dailyMax ? parseFloat(data.dailyMax) : null,
        weeklyMax: data.weeklyMax ? parseFloat(data.weeklyMax) : null,
        perTransactionMax: data.perTransactionMax ? parseFloat(data.perTransactionMax) : null,
        alertThreshold: data.alertThreshold ? parseFloat(data.alertThreshold) : null,
        setBy: parseInt(parentUserId)
      }
    });
  }

  // The child's cards, newest first — so a parent can see which one to report lost.
  async getChildCards(studentId, parentUserId) {
    const link = await prisma.parentStudent.findUnique({
      where: { uq_parent_student: { parentUserId: parseInt(parentUserId), studentId: parseInt(studentId) } }
    });
    if (!link) throw Object.assign(new Error('Unauthorized or not your child'), { statusCode: 403 });

    return prisma.card.findMany({
      where: { studentId: parseInt(studentId) },
      orderBy: { issuedDate: 'desc' },
      select: { cardId: true, cardUid: true, status: true, issuedDate: true, expiredDate: true, notes: true },
    });
  }

  /**
   * A parent blocks a lost card at once, so nobody can spend the wallet with it
   * or tap in with it. Only the school can issue a new card or re-activate one.
   */
  async reportCardLost(studentId, cardId, parentUserId) {
    const link = await prisma.parentStudent.findUnique({
      where: { uq_parent_student: { parentUserId: parseInt(parentUserId), studentId: parseInt(studentId) } }
    });
    if (!link) throw Object.assign(new Error('Unauthorized or not your child'), { statusCode: 403 });

    const card = await prisma.card.findFirst({ where: { cardId: parseInt(cardId), studentId: parseInt(studentId) } });
    if (!card) throw Object.assign(new Error('Card not found'), { statusCode: 404 });
    if (card.status !== 'active') throw Object.assign(new Error(`Card is already ${card.status}`), { statusCode: 409 });

    // Keep the school's own note; add the report after it.
    const report = `Reported lost by parent on ${schoolDateString(new Date())}`;
    return prisma.card.update({
      where: { cardId: card.cardId },
      data: { status: 'lost', notes: (card.notes ? `${card.notes} · ${report}` : report).slice(0, 255) },
      select: { cardId: true, cardUid: true, status: true, issuedDate: true, expiredDate: true, notes: true },
    });
  }
}

export default new ParentRepository();
