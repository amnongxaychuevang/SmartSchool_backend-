// School setting "attendanceScan": guards the gate against repeat scans.
// A hands-free scanner can read the same card twice in a second, and a student who
// taps again a few minutes after arriving must not be logged (and reported) as leaving.
export interface AttendanceScanSettings {
  /** Any scan of the same student within this many seconds repeats the last one. */
  duplicateSeconds: number;
  /** After a check-in, scans are ignored for this many minutes (0 = off). */
  minStayMinutes: number;
}

export const ATTENDANCE_SCAN_DEFAULTS: AttendanceScanSettings = {
  duplicateSeconds: 60,
  minStayMinutes: 30,
};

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
