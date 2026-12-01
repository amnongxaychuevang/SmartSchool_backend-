import { parseClockTime, schoolMinutesOfDay } from './schoolTime';

// School setting "attendanceScan": gate rules.
// A hands-free scanner can read the same card twice in a second, and a student who
// taps again a few minutes after arriving must not be logged (and reported) as leaving.
export interface AttendanceScanSettings {
  /** Any scan of the same student within this many seconds repeats the last one. */
  duplicateSeconds: number;
  /** After a check-in, scans are ignored for this many minutes (0 = off). */
  minStayMinutes: number;
  /** "HH:MM" school time: a first arrival after this is late by the difference. */
  schoolStart: string;
  /** "HH:MM" school time: a last departure before this is an early leave by the difference. */
  schoolEnd: string;
}

export const ATTENDANCE_SCAN_DEFAULTS: AttendanceScanSettings = {
  duplicateSeconds: 60,
  minStayMinutes: 30,
  schoolStart: '07:30',
  schoolEnd: '16:00',
};

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

export const ATTENDANCE_SCAN_LIMITS = {
  duplicateSeconds: { min: 5, max: 3600 },
  minStayMinutes: { min: 0, max: 600 },
} as const;

function intInRange(value: unknown, range: { min: number; max: number }, fallback: number): number {
  return Number.isInteger(value) && (value as number) >= range.min && (value as number) <= range.max
    ? (value as number)
    : fallback;
}

/** Fills gaps in a stored setting with the defaults (no row yet, partial or bad values). */
export function readAttendanceScanSettings(value: unknown): AttendanceScanSettings {
  const v = (value && typeof value === 'object' ? value : {}) as Partial<AttendanceScanSettings>;
  return {
    duplicateSeconds: intInRange(v.duplicateSeconds, ATTENDANCE_SCAN_LIMITS.duplicateSeconds, ATTENDANCE_SCAN_DEFAULTS.duplicateSeconds),
    minStayMinutes: intInRange(v.minStayMinutes, ATTENDANCE_SCAN_LIMITS.minStayMinutes, ATTENDANCE_SCAN_DEFAULTS.minStayMinutes),
    schoolStart: typeof v.schoolStart === 'string' && CLOCK.test(v.schoolStart) ? v.schoolStart : ATTENDANCE_SCAN_DEFAULTS.schoolStart,
    schoolEnd: typeof v.schoolEnd === 'string' && CLOCK.test(v.schoolEnd) ? v.schoolEnd : ATTENDANCE_SCAN_DEFAULTS.schoolEnd,
  };
}

export type ScanRepeatReason = 'duplicate' | 'min_stay';

/**
 * Why a new scan should repeat the student's last log instead of recording a new one,
 * or null when it is a real check-in/check-out.
 */
export function scanRepeatReason(
  last: { logType: string; logTime: Date } | null | undefined,
  now: Date,
  settings: AttendanceScanSettings,
): ScanRepeatReason | null {
  if (!last) return null;
  const elapsedMs = now.getTime() - new Date(last.logTime).getTime();
  if (elapsedMs < settings.duplicateSeconds * 1000) return 'duplicate';
  if (last.logType === 'check_in' && elapsedMs < settings.minStayMinutes * 60_000) return 'min_stay';
  return null;
}

/** Minutes after the school start (0 when on time), on the school's clock. */
export function lateMinutes(time: Date, settings: Pick<AttendanceScanSettings, 'schoolStart'>): number {
  return Math.max(0, schoolMinutesOfDay(time) - parseClockTime(settings.schoolStart));
}

/** Minutes before the school end (0 when at or after it), on the school's clock. */
export function earlyLeaveMinutes(time: Date, settings: Pick<AttendanceScanSettings, 'schoolEnd'>): number {
  return Math.max(0, parseClockTime(settings.schoolEnd) - schoolMinutesOfDay(time));
}
