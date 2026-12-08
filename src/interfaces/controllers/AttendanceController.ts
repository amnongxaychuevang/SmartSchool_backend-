import notifyClassDismissal from '../../application/use-cases/attendance/NotifyClassDismissal';
import ScanCard from '../../application/use-cases/attendance/ScanCard';
import cardRepository from '../../infrastructure/repositories/CardRepository';
import attendanceRepository from '../../infrastructure/repositories/AttendanceRepository';
import dailyAttendanceRepository from '../../infrastructure/repositories/DailyAttendanceRepository';
import periodAttendanceRepository from '../../infrastructure/repositories/PeriodAttendanceRepository';
import { schoolDateString } from '../../domain/schoolTime';
import { teacherHasClass } from '../../infrastructure/repositories/AcademicYear';
import MarkAutoAbsences from '../../application/use-cases/attendance/MarkAutoAbsences';
import auditLogRepository from '../../infrastructure/repositories/AuditLogRepository';
import settingsRepository from '../../infrastructure/repositories/SettingsRepository';
import punctualityRepository from '../../infrastructure/repositories/PunctualityRepository';

// Teachers may only read/mark attendance for their own classes.
const assertTeacherClass = async (user, classId: number) => {
  if (user?.role === 'teacher' && !(await teacherHasClass(user.userId, classId))) {
    throw Object.assign(new Error('You do not teach this class'), { statusCode: 403 });
  }
};

const scanCardUseCase = new ScanCard(
  cardRepository,
  attendanceRepository,
  dailyAttendanceRepository,
  settingsRepository,
  punctualityRepository,
);

const markAutoAbsences = new MarkAutoAbsences();

class AttendanceController {
  // POST /attendance/auto-absence/run — run today's auto-absence marking now, without waiting for the cut-off.
  async runAutoAbsence(req, res, next) {
    try {
      const result = await markAutoAbsences.execute();
      auditLogRepository.log({
        userId: req.user.userId,
        action: 'create',
        entityType: 'auto_absence',
        detail: result,
        ipAddress: req.ip,
      });
      res.json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }

  async scanCard(req, res, next) {
    try {
      const { cardUid, gateLocation } = req.body;

      const result = await scanCardUseCase.execute(cardUid, gateLocation);

      // A repeat scan changes nothing, so the live feed is not told about it.
      if (!result.duplicate && req.app.get('socketManager')) {
        req.app.get('socketManager').toPermission(['attendance.manual_tap', 'attendance.manage'], 'live-feed-update', result);
      }

      res.json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }

  // POST /attendance/manual-entry { studentId, reason, note?, gateLocation? } — record a gate pass for a student without their card.
  async manualEntry(req, res, next) {
    try {
      const { studentId, reason, note, gateLocation } = req.body;
      const remark = note ? `${reason}: ${note}` : reason;
      const result = await scanCardUseCase.executeManual(Number(studentId), gateLocation || undefined, { by: req.user.userId, remark });
      if (!result.duplicate) {
        auditLogRepository.log({
          userId: req.user.userId, action: 'create', entityType: 'attendance_manual_entry', entityId: result.logId,
          detail: { studentId: Number(studentId), logType: result.logType, reason, note: note || undefined, gateLocation: gateLocation || undefined },
          ipAddress: req.ip,
        });
        req.app.get('socketManager')?.toPermission(['attendance.manual_tap', 'attendance.manage'], 'live-feed-update', result);
      }
      res.json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }

  // GET /attendance/manual-entry/students?search= — active students to pick from (no students.view needed).
  async manualEntryStudents(req, res, next) {
    try {
      const students = await attendanceRepository.searchStudentsForManualEntry(String(req.query.search ?? ''));
      res.json({ success: true, data: { students } });
    } catch (error) {
      next(error);
    }
  }

  // GET /attendance/scans/today?gate=&manual=1&page=&limit= — today's gate logs for the kiosk, from the database.
  async listTodayScans(req, res, next) {
    try {
      const { gate, manual, page, limit } = req.query;
      const result = await attendanceRepository.listToday({
        manual: manual === '1' || manual === 'true',
        gate: typeof gate === 'string' && gate.trim() ? gate.trim() : undefined,
        page: page ? Number(page) : undefined,
        limit: limit ? Number(limit) : undefined,
      });
      res.json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }

  // GET /attendance/dismissals?from=&to=&classId= — classes let go early (teachers: their class only)
  async listDismissals(req, res, next) {
    try {
      const classId = req.query.classId ? Number(req.query.classId) : undefined;
      if (req.user?.role === 'teacher') {
        if (!classId) throw Object.assign(new Error('classId is required'), { statusCode: 400 });
        await assertTeacherClass(req.user, classId);
      }
      const dismissals = await punctualityRepository.listDismissals({ from: String(req.query.from), to: String(req.query.to), classId });
      res.json({ success: true, data: { dismissals } });
    } catch (error) {
      next(error);
    }
  }

  // POST /attendance/dismissals { classId, date, dismissedAt, reason } — one per class and day (saving again updates it)
  async saveDismissal(req, res, next) {
    try {
      const { classId, date, dismissedAt, reason } = req.body;
      await assertTeacherClass(req.user, Number(classId));
      const dismissal = await punctualityRepository.saveDismissal({ classId: Number(classId), date, dismissedAt, reason, createdBy: req.user.userId });
      // Parents need to know to come early (today or later only).
      notifyClassDismissal.execute({ classId: Number(classId), days: [date], dismissedAt, reason })
        .catch((err) => console.error('[Dismissal] Parent notification error:', err));
      auditLogRepository.log({
        userId: req.user.userId, action: 'create', entityType: 'class_dismissal', entityId: dismissal.id,
        detail: { classId: Number(classId), date, dismissedAt, reason }, ipAddress: req.ip,
      });
      res.status(201).json({ success: true, data: { dismissal } });
    } catch (error) {
      next(error);
    }
  }

  // DELETE /attendance/dismissals/:id
  async deleteDismissal(req, res, next) {
    try {
      const id = Number(req.params.id);
      const existing = await punctualityRepository.findDismissal(id);
      if (!existing) throw Object.assign(new Error('Dismissal not found'), { statusCode: 404 });
      await assertTeacherClass(req.user, existing.classId);
      await punctualityRepository.deleteDismissal(id);
      auditLogRepository.log({
        userId: req.user.userId, action: 'delete', entityType: 'class_dismissal', entityId: id,
        detail: { classId: existing.classId, dismissedAt: existing.dismissedAt, reason: existing.reason }, ipAddress: req.ip,
      });
      res.json({ success: true });
    } catch (error) {
      next(error);
    }
  }

  // GET /attendance/daily?classId=&date=YYYY-MM-DD
  async listDaily(req, res, next) {
    try {
      const { classId, date } = req.query;
      await assertTeacherClass(req.user, Number(classId));
      const records = await dailyAttendanceRepository.findForClass(Number(classId), String(date));
      res.json({ success: true, data: { records } });
    } catch (error) {
      next(error);
    }
  }

  // PUT /attendance/daily  { classId, date, records: [{ studentId, status, note? }] }
  async saveDaily(req, res, next) {
    try {
      const { classId, date, records } = req.body;
      await assertTeacherClass(req.user, classId);
      const saved = await dailyAttendanceRepository.saveForClass(classId, date, records, req.user.userId);
      res.json({ success: true, data: { records: saved } });
    } catch (error) {
      next(error);
    }
  }

  // GET /attendance/periods?date= — the teacher's lessons that day and the morning register(s) they keep.
  async listPeriods(req, res, next) {
    try {
      res.json({ success: true, data: await periodAttendanceRepository.teacherDay(req.user.userId, String(req.query.date)) });
    } catch (error) {
      next(error);
    }
  }

  // GET /attendance/periods/:scheduleId?date= — one lesson's register.
  async getPeriod(req, res, next) {
    try {
      res.json({ success: true, data: await periodAttendanceRepository.roster(Number(req.params.scheduleId), String(req.query.date), req.user) });
    } catch (error) {
      next(error);
    }
  }

  // GET /reports/lesson-attendance?from&to&classId&status&skipped — lesson records for the school.
  async lessonReport(req, res, next) {
    try {
      const q = req.query;
      const result = await periodAttendanceRepository.lessonPage({
        from: String(q.from),
        to: String(q.to),
        classId: q.classId ? Number(q.classId) : undefined,
        status: q.status || undefined,
        skippedOnly: q.skipped === '1' || q.skipped === 'true',
        page: Number(q.page) || 1,
        limit: Number(q.limit) || 20,
      });
      res.json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }

  // PUT /attendance/periods/:scheduleId { date, records: [{ studentId, status, note? }] }
  async savePeriod(req, res, next) {
    try {
      const { date, records } = req.body;
      if (date > schoolDateString(new Date())) {
        return res.status(400).json({ success: false, message: 'A lesson cannot be marked before its day' });
      }
      const summary = await periodAttendanceRepository.save(Number(req.params.scheduleId), date, records, req.user);
      res.json({ success: true, data: { summary } });
    } catch (error) {
      next(error);
    }
  }
}

export default new AttendanceController();
