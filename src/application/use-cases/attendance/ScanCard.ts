import dispatcher from '../../../infrastructure/notifications/NotificationDispatcher';
import { earlyLeaveMinutes, lateMinutes, readAttendanceScanSettings, scanRepeatReason } from '../../../domain/attendanceScan';

class ScanCard {
  cardRepository: any;
  attendanceRepository: any;
  dailyAttendanceRepository: any;
  settingsRepository: { get(key: string): Promise<unknown> };

  constructor(cardRepository, attendanceRepository, dailyAttendanceRepository, settingsRepository) {
    this.cardRepository = cardRepository;
    this.attendanceRepository = attendanceRepository;
    this.dailyAttendanceRepository = dailyAttendanceRepository;
    this.settingsRepository = settingsRepository;
  }

  async execute(cardUid, gateLocation) {
    if (!cardUid) {
      throw new Error('Card UID is required');
    }

    const card = await this.cardRepository.findByUid(cardUid);
    if (!card) {
      throw Object.assign(new Error('Card not found'), { statusCode: 404 });
    }
    if (card.status !== 'active') {
      throw Object.assign(new Error(`Card is ${card.status}`), { statusCode: 409 });
    }

    const settings = readAttendanceScanSettings(await this.settingsRepository.get('attendanceScan'));

    // Decide and write under a lock on the student, so two reads of the same card
    // arriving together cannot both become new logs.
    const outcome = await this.attendanceRepository.withStudentLock(card.studentId, async (tx) => {
      const lastLog = await this.attendanceRepository.getLastLogToday(card.studentId, tx);
      const now = new Date();
      const repeat = scanRepeatReason(lastLog, now, settings);
      if (repeat) return { repeat, log: lastLog };

      const logType = lastLog && lastLog.logType === 'check_in' ? 'check_out' : 'check_in';
      const log = await this.attendanceRepository.create({
        studentId: card.studentId,
        cardId: card.cardId,
        logType,
        gateLocationEn: gateLocation,
        gateLocationLo: gateLocation,
        // Late only counts on the day's first arrival, not on coming back after going out.
        lateMinutes: logType === 'check_in' && !lastLog ? lateMinutes(now, settings) : null,
        earlyLeaveMinutes: logType === 'check_out' ? earlyLeaveMinutes(now, settings) : null,
      }, tx);
      return { repeat: null, log };
    });

    const student = card.student;
    const studentView = student ? {
      fullNameLo: student.fullNameLo,
      fullNameEn: student.fullNameEn,
      studentCode: student.studentCode,
      photoUrl: student.photoUrl,
      class: student.classStudents?.[0]?.class ?? null,
    } : null;

    // A repeat scan: nothing new is recorded and parents are not notified again.
    if (outcome.repeat) {
      return {
        success: true,
        duplicate: true,
        duplicateReason: outcome.repeat,
        logId: outcome.log.logId,
        logType: outcome.log.logType,
        gateLocation: outcome.log.gateLocationEn ?? null,
        lateMinutes: outcome.log.lateMinutes ?? null,
        earlyLeaveMinutes: outcome.log.earlyLeaveMinutes ?? null,
        studentId: card.studentId,
        cardUid,
        time: outcome.log.logTime,
        student: studentView,
      };
    }

    const attendanceLog = outcome.log;
    const logType = attendanceLog.logType;

    if (logType === 'check_in' && attendanceLog.lateMinutes == null) {
      // Coming back after going out earlier today.
      await this.dailyAttendanceRepository.clearCheckOut(card.studentId, attendanceLog.logTime);
    } else if (logType === 'check_in') {
      await this.dailyAttendanceRepository.recordCheckIn(card.studentId, attendanceLog.logTime, attendanceLog.lateMinutes ?? 0);
    } else {
      await this.dailyAttendanceRepository.recordCheckOut(card.studentId, attendanceLog.logTime, attendanceLog.earlyLeaveMinutes ?? 0);
    }

    const timeStr = new Date(attendanceLog.logTime).toLocaleString('en-GB', {
      timeZone: 'Asia/Vientiane',
      hour: '2-digit',
      minute: '2-digit',
    });
    const nameEn = student?.fullNameEn || `Student #${card.studentId}`;
    const nameLo = student?.fullNameLo || nameEn;
    const actionEn = logType === 'check_in' ? 'arrived at school' : 'left school';
    const actionLo = logType === 'check_in' ? 'ມາຮອດໂຮງຮຽນ' : 'ອອກຈາກໂຮງຮຽນ';

    dispatcher.notifyParents(
      card.studentId,
      logType as any,
      `${nameEn} ${actionEn} at ${timeStr}.`,
      `${nameLo} ${actionLo} ເວລາ ${timeStr}.`,
    ).catch(err => console.error('Failed to notify parents:', err));

    return {
      success: true,
      logId: attendanceLog.logId,
      logType,
      gateLocation: attendanceLog.gateLocationEn ?? null,
      lateMinutes: attendanceLog.lateMinutes ?? null,
      earlyLeaveMinutes: attendanceLog.earlyLeaveMinutes ?? null,
      studentId: card.studentId,
      cardUid,
      time: attendanceLog.logTime,
      student: studentView,
    };
  }
}

export default ScanCard;
