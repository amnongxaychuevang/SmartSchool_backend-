import prisma from '../database/PrismaClient';

export class ChatRepository {
  /**
   * List all conversations for a user (teacher or parent)
   */
  async listConversations(userId: number) {
    const conversations = await prisma.chatConversation.findMany({
      where: {
        OR: [
          { teacherId: userId },
          { parentId: userId },
        ],
      },
      orderBy: { lastMessageAt: 'desc' },
      include: {
        teacher: {
          select: {
            userId: true,
            fullNameEn: true,
            fullNameLo: true,
            avatarUrl: true,
            phoneNumber: true,
            role: { select: { code: true } },
          },
        },
        parent: {
          select: {
            userId: true,
            fullNameEn: true,
            fullNameLo: true,
            avatarUrl: true,
            phoneNumber: true,
            role: { select: { code: true } },
          },
        },
        student: {
          select: {
            studentId: true,
            studentCode: true,
            fullNameEn: true,
            fullNameLo: true,
            photoUrl: true,
          },
        },
        messages: {
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    });

    // Compute unread counts for each conversation for this user
    const conversationIds = conversations.map((c) => c.conversationId);
    const unreadCounts = await prisma.chatMessage.groupBy({
      by: ['conversationId'],
      where: {
        conversationId: { in: conversationIds },
        senderId: { not: userId },
        isRead: false,
      },
      _count: { messageId: true },
    });

    const unreadMap = new Map<number, number>();
    for (const item of unreadCounts) {
      unreadMap.set(item.conversationId, item._count.messageId);
    }

    return conversations.map((c) => ({
      ...c,
      unreadCount: unreadMap.get(c.conversationId) || 0,
    }));
  }

  /**
   * Find or create conversation between a teacher and parent, optionally regarding a student
   */
  async getOrCreateConversation(teacherId: number, parentId: number, studentId?: number) {
    const existing = await prisma.chatConversation.findFirst({
      where: {
        teacherId,
        parentId,
        studentId: studentId ?? null,
      },
      include: {
        teacher: { select: { userId: true, fullNameEn: true, fullNameLo: true, avatarUrl: true, phoneNumber: true } },
        parent: { select: { userId: true, fullNameEn: true, fullNameLo: true, avatarUrl: true, phoneNumber: true } },
        student: { select: { studentId: true, studentCode: true, fullNameEn: true, fullNameLo: true } },
      },
    });

    if (existing) return existing;

    return prisma.chatConversation.create({
      data: {
        teacherId,
        parentId,
        studentId: studentId ?? null,
      },
      include: {
        teacher: { select: { userId: true, fullNameEn: true, fullNameLo: true, avatarUrl: true, phoneNumber: true } },
        parent: { select: { userId: true, fullNameEn: true, fullNameLo: true, avatarUrl: true, phoneNumber: true } },
        student: { select: { studentId: true, studentCode: true, fullNameEn: true, fullNameLo: true } },
      },
    });
  }

  /**
   * Get messages in a conversation with pagination
   */
  async getMessages(conversationId: number, page = 1, limit = 50) {
    const skip = (page - 1) * limit;

    const [messages, total] = await Promise.all([
      prisma.chatMessage.findMany({
        where: { conversationId },
        orderBy: { createdAt: 'asc' },
        skip,
        take: limit,
        include: {
          sender: {
            select: {
              userId: true,
              fullNameEn: true,
              fullNameLo: true,
              avatarUrl: true,
            },
          },
        },
      }),
      prisma.chatMessage.count({ where: { conversationId } }),
    ]);

    return { messages, total, page, limit };
  }

  /**
   * Send a new message
   */
  async sendMessage(data: {
    conversationId: number;
    senderId: number;
    content: string;
    attachmentUrl?: string;
  }) {
    const now = new Date();

    const [message] = await Promise.all([
      prisma.chatMessage.create({
        data: {
          conversationId: data.conversationId,
          senderId: data.senderId,
          content: data.content,
          attachmentUrl: data.attachmentUrl ?? null,
          createdAt: now,
        },
        include: {
          sender: {
            select: {
              userId: true,
              fullNameEn: true,
              fullNameLo: true,
              avatarUrl: true,
            },
          },
        },
      }),
      prisma.chatConversation.update({
        where: { conversationId: data.conversationId },
        data: {
          lastMessage: data.content,
          lastMessageAt: now,
        },
      }),
    ]);

    return message;
  }

  /**
   * Mark all messages in a conversation as read (for messages sent by the other party)
   */
  async markAsRead(conversationId: number, userId: number) {
    return prisma.chatMessage.updateMany({
      where: {
        conversationId,
        senderId: { not: userId },
        isRead: false,
      },
      data: {
        isRead: true,
        readAt: new Date(),
      },
    });
  }

  /** The conversation, only when this user is its teacher or parent (otherwise null). */
  async findForMember(conversationId: number, userId: number) {
    return prisma.chatConversation.findFirst({
      where: { conversationId, OR: [{ teacherId: userId }, { parentId: userId }] },
      select: { conversationId: true, teacherId: true, parentId: true, studentId: true },
    });
  }

  /**
   * Who this user may message. A parent: the homeroom and subject teachers of their
   * children's current classes. A teacher: the parents of the students in the classes they
   * lead or teach. Nobody else, so a conversation always has a real school link.
   */
  async getAvailableContacts(userId: number, portal: 'teacher' | 'parent') {
    // phoneNumber: teachers and parents may call each other from the chat (a school decision).
    const person = { userId: true, fullNameEn: true, fullNameLo: true, avatarUrl: true, phoneNumber: true } as const;
    const currentClasses = { where: { leftAt: null } } as const;

    if (portal === 'parent') {
      const links = await prisma.parentStudent.findMany({
        where: { parentUserId: userId },
        select: {
          student: {
            select: {
              studentId: true, studentCode: true, fullNameEn: true, fullNameLo: true, photoUrl: true,
              classStudents: {
                ...currentClasses,
                select: {
                  class: {
                    select: {
                      classNameEn: true, classNameLo: true,
                      homeroomTeacher: { select: person },
                      classSubjects: { select: { teacher: { select: person }, subject: { select: { subjectNameEn: true, subjectNameLo: true } } } },
                    },
                  },
                },
              },
            },
          },
        },
        orderBy: { student: { fullNameEn: 'asc' } },
      });
      // One entry per (teacher, child): a teacher of two of the children is listed for each,
      // so the parent can open a separate conversation about each child.
      const contacts: any[] = [];
      for (const { student } of links) {
        const cls0 = student.classStudents[0]?.class;
        const about = {
          studentId: student.studentId,
          studentName: student.fullNameEn,
          studentNameLo: student.fullNameLo,
          studentCode: student.studentCode,
          studentPhotoUrl: student.photoUrl,
          classNameEn: cls0?.classNameEn ?? null,
          classNameLo: cls0?.classNameLo ?? null,
        };
        const byTeacher = new Map<number, any>();
        for (const { class: cls } of student.classStudents) {
          if (cls.homeroomTeacher) {
            const entry = byTeacher.get(cls.homeroomTeacher.userId) ?? { ...cls.homeroomTeacher, ...about, subjects: [] };
            entry.isHomeroom = true;
            entry.role = 'Homeroom Teacher';
            byTeacher.set(cls.homeroomTeacher.userId, entry);
          }
          for (const cs of cls.classSubjects) {
            if (!cs.teacher) continue;
            const entry = byTeacher.get(cs.teacher.userId) ?? { ...cs.teacher, ...about, isHomeroom: false, role: 'Teacher', subjects: [] };
            if (cs.subject && !entry.subjects.some((s: any) => s.subjectNameEn === cs.subject!.subjectNameEn)) entry.subjects.push(cs.subject);
            byTeacher.set(cs.teacher.userId, entry);
          }
        }
        // Homeroom teacher first, then subject teachers by name.
        contacts.push(...[...byTeacher.values()].sort((a, b) => Number(b.isHomeroom) - Number(a.isHomeroom) || a.fullNameEn.localeCompare(b.fullNameEn)));
      }
      return contacts;
    }

    // Teacher: classes they lead, plus classes where they teach a subject.
    const classes = await prisma.class.findMany({
      where: { OR: [{ homeroomTeacherId: userId }, { classSubjects: { some: { teacherId: userId } } }] },
      select: {
        classId: true, classNameEn: true, classNameLo: true, homeroomTeacherId: true,
        classStudents: {
          ...currentClasses,
          select: {
            student: {
              select: {
                studentId: true, studentCode: true, fullNameEn: true, fullNameLo: true,
                parentStudents: { select: { relationship: true, parent: { select: person } } },
              },
            },
          },
        },
      },
    });
    // The teacher's own homeroom class first, then by class name.
    classes.sort((a, b) => Number(b.homeroomTeacherId === userId) - Number(a.homeroomTeacherId === userId)
      || a.classNameEn.localeCompare(b.classNameEn, undefined, { numeric: true }));
    // One entry per (parent, student), so a parent of two pupils can be reached about each.
    const parents = new Map<string, any>();
    for (const cls of classes) {
      const students = [...cls.classStudents].sort((a, b) => a.student.fullNameEn.localeCompare(b.student.fullNameEn));
      for (const { student } of students) {
        for (const { parent, relationship } of student.parentStudents) {
          const key = `${parent.userId}:${student.studentId}`;
          if (!parents.has(key)) {
            parents.set(key, {
              ...parent,
              role: 'Parent',
              relationship,
              studentId: student.studentId,
              studentName: student.fullNameEn,
              studentNameLo: student.fullNameLo,
              studentCode: student.studentCode,
              classId: cls.classId,
              classNameEn: cls.classNameEn,
              classNameLo: cls.classNameLo,
              isHomeroom: cls.homeroomTeacherId === userId,
            });
          }
        }
      }
    }
    return [...parents.values()];
  }
}

export default new ChatRepository();
