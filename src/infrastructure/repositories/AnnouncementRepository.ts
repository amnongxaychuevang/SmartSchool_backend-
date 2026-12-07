import type { Prisma } from '@prisma/client';
import prisma from '../database/PrismaClient';
import roleRepository from './RoleRepository';
import { teacherClassesWhere } from './AcademicYear';

/**
 * What one reader may see. Staff who manage announcements: everything (undefined). A parent:
 * "all", "parents" and their children's current classes. A teacher or other staff: "all",
 * "teachers" and the classes they teach.
 */
export async function visibleTo(user: { userId: number; role: string }): Promise<Prisma.AnnouncementWhereInput | undefined> {
  const access = await roleRepository.accessFor(user.role);
  if (access?.portal === 'admin' && access.permissions.includes('announcements.manage')) return undefined;
  if (access?.portal === 'parent') {
    const rows = await prisma.classStudent.findMany({
      where: { leftAt: null, student: { parentStudents: { some: { parentUserId: user.userId } } } },
      select: { classId: true },
    });
    return { OR: [{ targetAudience: { in: ['all', 'parents'] } }, { targetAudience: 'class', classId: { in: rows.map((r) => r.classId) } }] };
  }
  const classes = access?.portal === 'teacher'
    ? await prisma.class.findMany({ where: await teacherClassesWhere(user.userId), select: { classId: true } })
    : [];
  return { OR: [{ targetAudience: { in: ['all', 'teachers'] } }, { targetAudience: 'class', classId: { in: classes.map((c) => c.classId) } }] };
}


class AnnouncementRepository {
  /**
   * `visibleTo` limits the list to what one reader may see (see AnnouncementController);
   * left out, every announcement (for staff who manage them).
   */
  async findAll({ page = 1, limit = 10, search = '', visibleTo = undefined as Prisma.AnnouncementWhereInput | undefined } = {}) {
    const skip = (page - 1) * limit;
    const searchWhere: Prisma.AnnouncementWhereInput = search ? {
      OR: [
        { titleEn: { contains: search } },
        { titleLo: { contains: search } },
        { contentEn: { contains: search } },
        { contentLo: { contains: search } },
      ]
    } : {};
    const where: Prisma.AnnouncementWhereInput = visibleTo ? { AND: [searchWhere, visibleTo] } : searchWhere;

    const [data, total] = await Promise.all([
      prisma.announcement.findMany({
        where,
        skip,
        take: limit,
        orderBy: { publishDate: 'desc' },
        include: {
          author: { select: { fullNameEn: true, fullNameLo: true } },
          class: { select: { classNameEn: true, classNameLo: true } },
        }
      }),
      prisma.announcement.count({ where })
    ]);

    return { data, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } };
  }

  async findById(id, visibleTo?: Prisma.AnnouncementWhereInput) {
    return prisma.announcement.findFirst({
      where: { announcementId: parseInt(id), ...(visibleTo ? { AND: [visibleTo] } : {}) },
      include: { author: { select: { fullNameEn: true, fullNameLo: true } } }
    });
  }

  async create(data) {
    return prisma.announcement.create({
      data
    });
  }

  async update(id, data) {
    return prisma.announcement.update({
      where: { announcementId: parseInt(id) },
      data
    });
  }

  async delete(id) {
    return prisma.announcement.delete({
      where: { announcementId: parseInt(id) }
    });
  }
}

export default new AnnouncementRepository();
