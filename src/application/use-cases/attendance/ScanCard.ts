import dispatcher from '../../../infrastructure/notifications/NotificationDispatcher';
import {
  afternoonLate, earlyLeave, isLunchOut, morningLate, readAttendanceScanSettings, scanRepeatReason, type DayRules,
} from '../../../domain/attendanceScan';

class ScanCard {
  cardRepository: any;
  attendanceRepository: any;
  dailyAttendanceRepository: any;
  settingsRepository: { get(key: string): Promise<unknown> };
  punctualityRepository: { rulesFor(studentId: number, when: Date): Promise<DayRules> };

  constructor(cardRepository, attendanceRepository, dailyAttendanceRepository, settingsRepository, punctualityRepository) {
    this.cardRepository = cardRepository;
    this.attendanceRepository = attendanceRepository;
    this.dailyAttendanceRepository = dailyAttendanceRepository;
    this.settingsRepository = settingsRepository;
    this.punctualityRepository = punctualityRepository;
  }

  async execute(cardUid: string, gateLocation?: string) {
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
    return this.record({ studentId: card.studentId, cardId: card.cardId, cardUid, student: card.student }, gateLocation);
  }

  /**
   * Staff record a gate pass for a student without their card (forgotten, lost, reader
   * down). Same rules as a scan; the log is flagged manual with who did it and why.
   */
  async executeManual(studentId: number, gateLocation: string | undefined, manual: { by: number; remark: string }) {
    const subject = await this.cardRepository.findStudentForScan(studentId);
    if (!subject) {
      throw Object.assign(new Error('Student not found'), { statusCode: 404 });
    }
    if (subject.status !== 'active') {
      throw Object.assign(new Error(`Student is ${subject.status}`), { statusCode: 409 });
    }
    return this.record({ studentId, cardId: subject.cardId, cardUid: subject.cardUid, student: subject.student }, gateLocation, manual);
  }

  private async record(
    card: { studentId: number; cardId: number | null; cardUid: string | null; student: any },
    gateLocation: string | undefined,
    manual?: { by: number; remark: string },
  ) {
    const cardUid = card.cardUid;

    const [stored, rules] = await Promise.all([
      this.settingsRepository.get('attendanceScan'),
      this.punctualityRepository.rulesFor(card.studentId, new Date()),
    ]);
    const settings = readAttendanceScanSettings(stored);

    // Decide and write under a lock on the student, so two reads of the same card
    // arriving together cannot both become new logs.
    const outcome = await this.attendanceRepository.withStudentLock(card.studentId, async (tx) => {
      const lastLog = await this.attendanceRepository.getLastLogToday(card.studentId, tx);
      const now = new Date();
      const repeat = scanRepeatReason(lastLog, now, settings);
      if (repeat) return { repeat, log: lastLog };

      const logType = lastLog && lastLog.logType === 'check_in' ? 'check_out' : 'check_in';
      // first = the day's arrival; afternoon = back from a lunch-break check-out;
      // return = back after going out at another time (no lateness).
      const kind = logType === 'check_out' ? 'out'
        : !lastLog ? 'first'
          : isLunchOut(new Date(lastLog.logTime), settings) ? 'afternoon' : 'return';
      const log = await this.attendanceRepository.create({
        studentId: card.studentId,
        cardId: card.cardId,
        logType,
        gateLocationEn: gateLocation,
        gateLocationLo: gateLocation,
        ...(manual ? { isManualEntry: true, manualEntryBy: manual.by, remark: manual.remark } : {}),
        // Minutes as they stand at this scan, for the kiosk; reports recompute from gate times.
        lateMinutes: kind === 'first' ? morningLate(now, settings, rules) : kind === 'afternoon' ? afternoonLate(now, settings, rules) : null,
        // A lunch-break exit is not an early leave unless they fail to come back (the report sees that).
        earlyLeaveMinutes: kind === 'out' && !isLunchOut(now, settings) ? earlyLeave(now, settings, rules) : null,
      }, tx);
      return { repeat: null, log, kind };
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

    const lunchOut = outcome.kind === 'out' && isLunchOut(new Date(attendanceLog.logTime), settings);
    if (outcome.kind === 'first') {
      await this.dailyAttendanceRepository.recordCheckIn(card.studentId, attendanceLog.logTime, (attendanceLog.lateMinutes ?? 0) > 0);
    } else if (outcome.kind === 'afternoon') {
      await this.dailyAttendanceRepository.recordAfternoonReturn(card.studentId, attendanceLog.logTime);
    } else if (outcome.kind === 'return') {
      await this.dailyAttendanceRepository.clearCheckOut(card.studentId, attendanceLog.logTime);
    } else {
      await this.dailyAttendanceRepository.recordCheckOut(card.studentId, attendanceLog.logTime);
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
      // For the kiosk: a lunch-break exit (expected back by lunchEnd), an afternoon
      // return, an early class dismissal or an approved leave for today.
      lunchOut,
      lunchEnd: lunchOut ? settings.lunchEnd : null,
      afternoon: outcome.kind === 'afternoon',
      dismissedAt: rules.dismissedAt ?? null,
      excused: !!rules.excused,
      studentId: card.studentId,
      cardUid,
      time: attendanceLog.logTime,
      student: studentView,
    };
  }
}

export default ScanCard;
