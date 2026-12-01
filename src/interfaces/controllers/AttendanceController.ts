import ScanCard from '../../application/use-cases/attendance/ScanCard';
import cardRepository from '../../infrastructure/repositories/CardRepository';
import attendanceRepository from '../../infrastructure/repositories/AttendanceRepository';
import dailyAttendanceRepository from '../../infrastructure/repositories/DailyAttendanceRepository';
import { teacherHasClass } from '../../infrastructure/repositories/AcademicYear';
import MarkAutoAbsences from '../../application/use-cases/attendance/MarkAutoAbsences';
import auditLogRepository from '../../infrastructure/repositories/AuditLogRepository';
import settingsRepository from '../../infrastructure/repositories/SettingsRepository';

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

  // GET /attendance/scans/today?gate=&page=&limit= — today's gate logs for the kiosk, from the database.
  async listTodayScans(req, res, next) {
    try {
      const { gate, page, limit } = req.query;
      const result = await attendanceRepository.listToday({
        gate: typeof gate === 'string' && gate.trim() ? gate.trim() : undefined,
        page: page ? Number(page) : undefined,
        limit: limit ? Number(limit) : undefined,
      });
      res.json({ success: true, data: result });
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
}

export default new AttendanceController();
