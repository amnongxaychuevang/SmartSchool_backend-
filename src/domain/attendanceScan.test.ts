import { describe, it, expect } from 'vitest';
import { ATTENDANCE_SCAN_DEFAULTS, earlyLeaveMinutes, lateMinutes, readAttendanceScanSettings, scanRepeatReason } from './attendanceScan';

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

describe('punctuality', () => {
  const times = { schoolStart: '07:30', schoolEnd: '16:00' };

  it('counts minutes late after the school start, in Vientiane time', () => {
    expect(lateMinutes(new Date('2026-12-01T00:30:00Z'), times)).toBe(0); // 07:30
    expect(lateMinutes(new Date('2026-12-01T00:42:00Z'), times)).toBe(12); // 07:42
    expect(lateMinutes(new Date('2026-12-01T00:10:00Z'), times)).toBe(0); // early arrival
  });

  it('counts minutes left before the school end', () => {
    expect(earlyLeaveMinutes(new Date('2026-12-01T08:35:00Z'), times)).toBe(25); // 15:35
    expect(earlyLeaveMinutes(new Date('2026-12-01T09:00:00Z'), times)).toBe(0); // 16:00
    expect(earlyLeaveMinutes(new Date('2026-12-01T10:15:00Z'), times)).toBe(0); // after school
  });

  it('reads school times and falls back on bad ones', () => {
    expect(readAttendanceScanSettings({ schoolStart: '08:00', schoolEnd: '15:30' })).toMatchObject({ schoolStart: '08:00', schoolEnd: '15:30' });
    expect(readAttendanceScanSettings({ schoolStart: '8:00', schoolEnd: '25:00' })).toMatchObject({ schoolStart: '07:30', schoolEnd: '16:00' });
  });
});
