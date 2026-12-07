import prisma from '../database/PrismaClient';

class CardRepository {
  /** The list filters as a Prisma where — used by the list and its export. */
  listWhere({ studentId, classId, status, search }: any = {}) {
    const q = typeof search === 'string' ? search.trim() : '';
    const cls = Number(classId);
    return {
      ...(studentId ? { studentId: parseInt(studentId) } : {}),
      ...(Number.isInteger(cls) && cls > 0 ? { student: { classStudents: { some: { classId: cls, leftAt: null } } } } : {}),
      ...(status ? { status } : {}),
      // Card UID, student code or either name.
      ...(q ? {
        OR: [
          { cardUid: { contains: q } },
          { student: { studentCode: { contains: q } } },
          { student: { fullNameEn: { contains: q } } },
          { student: { fullNameLo: { contains: q } } },
        ],
      } : {}),
    };
  }

  async findMany({ studentId, classId, status, search, page = 1, limit = 20 }: any = {}) {
    const skip = (page - 1) * limit;
    const where = this.listWhere({ studentId, classId, status, search });

    const [cards, total] = await Promise.all([
      prisma.card.findMany({
        where,
        skip,
        take: limit,
        orderBy: { issuedDate: 'desc' },
        include: {
          student: {
            select: {
              studentId: true,
              studentCode: true,
              fullNameEn: true,
              fullNameLo: true,
              photoUrl: true,
              bloodType: true,
              gender: true,
              dateOfBirth: true,
              classStudents: {
                where: { leftAt: null },
                take: 1,
                orderBy: { enrolledAt: 'desc' },
                select: { class: { select: { classId: true, classNameEn: true, classNameLo: true } } },
              },
              parentStudents: {
                take: 1,
                orderBy: { isPrimaryContact: 'desc' },
                select: { parent: { select: { phoneNumber: true } } },
              },
            },
          },
          issuer: {
            select: { userId: true, fullNameEn: true, fullNameLo: true },
          },
        },
      }),
      prisma.card.count({ where }),
    ]);

    return { cards, total, page, limit };
  }

  async findByCardUid(cardUid) {
    return prisma.card.findUnique({
      where: { cardUid },
      include: {
        student: true,
      },
    });
  }

  /**
   * ICardRepository contract — used by the attendance scan use-case.
   * Returns the minimal shape the use-case needs, or null if the card doesn't exist.
   */
  async findByUid(cardUid) {
    const card = await prisma.card.findUnique({
      where: { cardUid },
      include: {
        student: {
          select: {
            studentId: true,
            studentCode: true,
            fullNameEn: true,
            fullNameLo: true,
            photoUrl: true,
            classStudents: {
              where: { leftAt: null },
              orderBy: { enrolledAt: 'desc' },
              take: 1,
              select: { class: { select: { classId: true, classNameEn: true, classNameLo: true } } },
            },
          },
        },
      },
    });
    if (!card) return null;
    return { cardId: card.cardId, studentId: card.studentId, status: card.status, student: card.student };
  }

  /** A student for an on-behalf gate entry: status, active card (if any) and the scan view fields. */
  async findStudentForScan(studentId: number) {
    const student = await prisma.student.findUnique({
      where: { studentId },
      select: {
        studentId: true,
        studentCode: true,
        fullNameEn: true,
        fullNameLo: true,
        photoUrl: true,
        status: true,
        classStudents: {
          where: { leftAt: null },
          orderBy: { enrolledAt: 'desc' },
          take: 1,
          select: { class: { select: { classId: true, classNameEn: true, classNameLo: true } } },
        },
        cards: { where: { status: 'active' }, take: 1, select: { cardId: true, cardUid: true } },
      },
    });
    if (!student) return null;
    const { cards, status, ...view } = student;
    return { status, cardId: cards[0]?.cardId ?? null, cardUid: cards[0]?.cardUid ?? null, student: view };
  }

  /** Exact-UID lookup for the point of sale: the card, its student's current class and wallet. */
  async findForPos(cardUid: string) {
    return prisma.card.findUnique({
      where: { cardUid },
      include: {
        student: {
          select: {
            studentId: true, studentCode: true, fullNameEn: true, fullNameLo: true, photoUrl: true,
            classStudents: {
              where: { leftAt: null },
              orderBy: { enrolledAt: 'desc' },
              take: 1,
              select: { class: { select: { classId: true, classNameEn: true, classNameLo: true } } },
            },
            walletAccount: { select: { walletId: true, balance: true, status: true } },
          },
        },
      },
    });
  }

  async create(data) {
    return prisma.card.create({
      data,
      include: {
        student: { select: { studentId: true, studentCode: true, fullNameEn: true, fullNameLo: true, photoUrl: true } },
        issuer: { select: { userId: true, fullNameEn: true, fullNameLo: true } },
      },
    });
  }

  async update(cardId, data) {
    return prisma.card.update({
      where: { cardId: parseInt(cardId) },
      data,
      include: {
        student: { select: { studentId: true, studentCode: true, fullNameEn: true, fullNameLo: true, photoUrl: true } },
        issuer: { select: { userId: true, fullNameEn: true, fullNameLo: true } },
      },
    });
  }

  async delete(cardId) {
    return prisma.card.delete({ where: { cardId: parseInt(cardId) } });
  }
}

export default new CardRepository();
