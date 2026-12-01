import { describe, it, expect } from 'vitest';
import { ATTENDANCE_SCAN_DEFAULTS, afternoonLate, dayPunctuality, earlyLeave, isLunchOut, morningLate, readAttendanceScanSettings, scanRepeatReason } from './attendanceScan';

const s = { duplicateSeconds: 60, minStayMinutes: 30 };
const at = (iso: string) => new Date(iso);
const checkIn = { logType: 'check_in', logTime: at('2026-12-01T00:30:00Z') };
const checkOut = { logType: 'check_out', logTime: at('2026-12-01T09:00:00Z') };

describe('attendanceScan settings', () => {
  it('uses the defaults when nothing is stored', () => {
    expect(readAttendanceScanSettings(undefined)).toEqual(ATTENDANCE_SCAN_DEFAULTS);
    expect(readAttendanceScanSettings(null)).toEqual(ATTENDANCE_SCAN_DEFAULTS);
  });

  it('keeps valid values and replaces out-of-range or non-integer ones', () => {
    expect(readAttendanceScanSettings({ duplicateSeconds: 10, minStayMinutes: 0 })).toMatchObject({ duplicateSeconds: 10, minStayMinutes: 0 });
    expect(readAttendanceScanSettings({ duplicateSeconds: 1, minStayMinutes: -5 })).toEqual(ATTENDANCE_SCAN_DEFAULTS);
    expect(readAttendanceScanSettings({ duplicateSeconds: '60', minStayMinutes: 2.5 })).toEqual(ATTENDANCE_SCAN_DEFAULTS);
  });
});

describe('scanRepeatReason', () => {
  it('records the first scan of the day', () => {
    expect(scanRepeatReason(null, at('2026-12-01T00:30:00Z'), s)).toBeNull();
  });

  it('treats a scan inside the duplicate window as a repeat, whatever the last log was', () => {
    expect(scanRepeatReason(checkIn, at('2026-12-01T00:30:59Z'), s)).toBe('duplicate');
    expect(scanRepeatReason(checkOut, at('2026-12-01T09:00:30Z'), s)).toBe('duplicate');
  });

  it('ignores scans soon after a check-in, so a second tap is not a check-out', () => {
    expect(scanRepeatReason(checkIn, at('2026-12-01T00:35:00Z'), s)).toBe('min_stay');
    expect(scanRepeatReason(checkIn, at('2026-12-01T00:59:59Z'), s)).toBe('min_stay');
  });

  it('records the check-out once the minimum stay has passed', () => {
    expect(scanRepeatReason(checkIn, at('2026-12-01T01:00:00Z'), s)).toBeNull();
  });

  it('lets a student back in after a check-out once the duplicate window has passed', () => {
    expect(scanRepeatReason(checkOut, at('2026-12-01T09:01:00Z'), s)).toBeNull();
  });

  it('has no minimum stay when it is set to 0', () => {
    expect(scanRepeatReason(checkIn, at('2026-12-01T00:32:00Z'), { duplicateSeconds: 60, minStayMinutes: 0 })).toBeNull();
  });
});

describe('punctuality (08:00-17:00, lunch 12:00-13:00)', () => {
  // This suite covers a school WITH a lunch exit (the default has none).
  const day = { ...ATTENDANCE_SCAN_DEFAULTS, lunchBreak: true };
  // Vientiane is UTC+7: 08:00 local = 01:00Z.
  const local = (hhmm: string) => new Date(`2026-12-01T${String(Number(hhmm.slice(0, 2)) - 7).padStart(2, '0')}:${hhmm.slice(3)}:00Z`);

  it('uses 08:00-17:00 with no lunch exit by default (scan in, scan out)', () => {
    expect(readAttendanceScanSettings(undefined)).toMatchObject({ schoolStart: '08:00', schoolEnd: '17:00', lunchBreak: false });
  });

  it('counts morning lateness, without the lunch break', () => {
    expect(morningLate(local('08:00'), day)).toBe(0);
    expect(morningLate(local('08:12'), day)).toBe(12);
    expect(morningLate(local('13:30'), day)).toBe(270); // 4 h morning + 30 min afternoon
  });

  it('counts coming back late from lunch', () => {
    expect(afternoonLate(local('12:55'), day)).toBe(0);
    expect(afternoonLate(local('13:20'), day)).toBe(20);
  });

  it('treats going out at lunch as a lunch out, and not returning as missing the afternoon', () => {
    expect(isLunchOut(local('12:05'), day)).toBe(true);
    expect(isLunchOut(local('11:50'), day)).toBe(false);
    expect(earlyLeave(local('12:05'), day)).toBe(240); // 13:00-17:00
    expect(earlyLeave(local('16:30'), day)).toBe(30);
    expect(earlyLeave(local('10:00'), day)).toBe(360); // 10-12 + 13-17
  });

  it('does not count leaving after an early dismissal', () => {
    expect(earlyLeave(local('14:05'), day, { dismissedAt: '14:00' })).toBe(0);
    expect(earlyLeave(local('13:30'), day, { dismissedAt: '14:00' })).toBe(30);
  });

  it('excuses the whole day under an approved leave', () => {
    expect(morningLate(local('10:00'), day, { excused: true })).toBe(0);
    expect(earlyLeave(local('10:00'), day, { excused: true })).toBe(0);
  });

  it('sums a day and flags departures covered by a dismissal', () => {
    const d = { firstCheckIn: local('08:10'), afternoonCheckIn: local('13:15'), lastCheckOut: local('17:05') };
    expect(dayPunctuality(d, day)).toEqual({ late: 25, early: 0, dismissedEarly: false, excused: false });
    const dismissed = { firstCheckIn: local('07:55'), afternoonCheckIn: null, lastCheckOut: local('14:10') };
    expect(dayPunctuality(dismissed, day, { dismissedAt: '14:00' })).toEqual({ late: 0, early: 0, dismissedEarly: true, excused: false });
    expect(dayPunctuality(dismissed, day)).toMatchObject({ early: 170, dismissedEarly: false });
  });

  it('turns off a lunch break that does not fit inside the school day', () => {
    expect(readAttendanceScanSettings({ lunchStart: '18:00', lunchEnd: '19:00' }).lunchBreak).toBe(false);
  });
});
