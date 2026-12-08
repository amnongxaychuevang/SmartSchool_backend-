import { pageQuerySchema } from '../validators/schemas';
import teacherLeaveRepository from '../../infrastructure/repositories/TeacherLeaveRepository';
import auditLogRepository from '../../infrastructure/repositories/AuditLogRepository';
import punctualityRepository from '../../infrastructure/repositories/PunctualityRepository';
import notifyClassDismissal from '../../application/use-cases/attendance/NotifyClassDismissal';

class TeacherLeaveController {
  // ── Teacher portal ──
  async listMine(req, res, next) {
    try {
      const { page, limit } = pageQuerySchema.parse(req.query);
      // With ?page: one page ({ items, total }); without: every leave, as before.
      if (page) return res.json({ success: true, data: await teacherLeaveRepository.listMine(req.user.userId, { page, limit: limit ?? 20 }) });
      res.json({ success: true, data: { leaves: await teacherLeaveRepository.listMine(req.user.userId) } });
    } catch (error) {
      next(error);
    }
  }

  async create(req, res, next) {
    try {
      const leave = await teacherLeaveRepository.create(req.user.userId, req.body);
      const socketManager = req.app.get('socketManager');
      if (socketManager) {
        socketManager.toPermission('teachers.leave_manage', 'new-notification', {
          titleLo: 'ຄຳຂໍລາພັກໃໝ່ຈາກຄູ',
          titleEn: 'New Teacher Leave Request',
          messageLo: 'ມີຄຳຂໍລາພັກໃໝ່ຈາກຄູ ລໍຖ້າການອະນຸມັດ',
          messageEn: 'A teacher submitted a new leave request pending approval',
          link: '/admin/teacher-leaves',
        });
      }
      res.status(201).json({ success: true, data: { leave } });
    } catch (error) {
      next(error);
    }
  }

  async cancel(req, res, next) {
    try {
      await teacherLeaveRepository.cancel(req.user.userId, Number(req.params.id));
      res.json({ success: true });
    } catch (error) {
      next(error);
    }
  }

  // ── Admin ──
  async list(req, res, next) {
    try {
      const result = await teacherLeaveRepository.list({
        status: req.query.status,
        search: typeof req.query.search === 'string' ? req.query.search.trim() : '',
        page: Math.max(1, parseInt(req.query.page) || 1),
        limit: Math.min(100, Math.max(1, parseInt(req.query.limit) || 15)),
      });
      res.json({ success: true, data: result.data, meta: result.meta });
    } catch (error) {
      next(error);
    }
  }

  // GET /teacher-leaves/:id/approval-context — the teacher's classes and the school days the leave covers.
  async approvalContext(req, res, next) {
    try {
      res.json({ success: true, data: await teacherLeaveRepository.approvalContext(Number(req.params.id)) });
    } catch (error) {
      next(error);
    }
  }

  async decide(req, res, next) {
    try {
      const leaveId = Number(req.params.id);
      const dismiss = req.body.status === 'approved' ? req.body.dismiss : undefined;
      // Check the classes before deciding, so a bad request changes nothing.
      let context: Awaited<ReturnType<typeof teacherLeaveRepository.approvalContext>> | null = null;
      if (dismiss) {
        context = await teacherLeaveRepository.approvalContext(leaveId);
        const allowed = new Set(context.classes.map((c) => c.classId));
        if (dismiss.classIds.some((id: number) => !allowed.has(Number(id)))) {
          throw Object.assign(new Error('The teacher does not teach one of these classes'), { statusCode: 400 });
        }
      }

      const leave = await teacherLeaveRepository.decide(leaveId, req.body.status, req.user.userId, req.body.note);

      // No substitute: let the chosen classes out early on each school day of the leave.
      let dismissals = 0;
      if (dismiss && context && context.schoolDays.length) {
        const teacherName = leave?.teacher?.user?.fullNameLo || leave?.teacher?.user?.fullNameEn || '';
        const reason = `ຄູລາພັກ / Teacher on leave${teacherName ? `: ${teacherName}` : ''}`.slice(0, 255);
        for (const classId of new Set<number>(dismiss.classIds.map(Number))) {
          for (const date of context.schoolDays) {
            await punctualityRepository.saveDismissal({ classId, date, dismissedAt: dismiss.dismissedAt, reason, createdBy: req.user.userId });
            dismissals += 1;
          }
          if (dismiss.notifyParents !== false) {
            // Parents are told when to collect, not why the teacher is away.
            notifyClassDismissal.execute({ classId, days: context.schoolDays, dismissedAt: dismiss.dismissedAt, reason: null })
              .catch((err) => console.error('[TeacherLeave] Parent notification error:', err));
          }
        }
        auditLogRepository.log({
          userId: req.user.userId, action: 'create', entityType: 'class_dismissal',
          detail: { teacherLeaveId: leaveId, classIds: dismiss.classIds, days: context.schoolDays, dismissedAt: dismiss.dismissedAt },
          ipAddress: req.ip,
        });
      }
      await auditLogRepository.log({
        userId: req.user.userId,
        action: req.body.status === 'approved' ? 'approve' : 'reject',
        entityType: 'teacher_leave',
        entityId: req.params.id,
        detail: { teacherUserId: leave?.teacherUserId, note: req.body.note || undefined },
        ipAddress: req.ip,
      });

      const socketManager = req.app.get('socketManager');
      if (socketManager && leave?.teacherUserId) {
        const isApproved = req.body.status === 'approved';
        socketManager.toUser(leave.teacherUserId, 'new-notification', {
          titleLo: isApproved ? 'ຄຳຂໍລາພັກໄດ້ຮັບການອະນຸມັດ' : 'ຄຳຂໍລາພັກຖືກປະຕິເສດ',
          titleEn: isApproved ? 'Leave Request Approved' : 'Leave Request Rejected',
          messageLo: `ຄຳຂໍລາພັກຂອງທ່ານໄດ້ຮັບການ${isApproved ? 'ອະນຸມັດ' : 'ປະຕິເສດ'}ແລ້ວ`,
          messageEn: `Your leave request has been ${req.body.status}`,
          link: '/teacher/my-leave',
        });
      }

      res.json({ success: true, data: { leave, dismissals } });
    } catch (error) {
      next(error);
    }
  }
}

export default new TeacherLeaveController();
