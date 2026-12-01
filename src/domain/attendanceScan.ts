import { parseClockTime, schoolMinutesOfDay } from './schoolTime';

// School setting "attendanceScan": gate rules.
// A hands-free scanner can read the same card twice in a second, and a student who
// taps again a few minutes after arriving must not be logged (and reported) as leaving.
export interface AttendanceScanSettings {
  /** Any scan of the same student within this many seconds repeats the last one. */
  duplicateSeconds: number;
  /** After a check-in, scans are ignored for this many minutes (0 = off). */
  minStayMinutes: number;
  /** "HH:MM" school time: arriving after this is late. */
  schoolStart: string;
  /** "HH:MM" school time: leaving before this is an early leave. */
  schoolEnd: string;
  /** Lunch break: students may go out and come back; that time is not class time. */
  lunchBreak: boolean;
  lunchStart: string;
  lunchEnd: string;
}

// A typical Lao school day: 08:00-17:00 with a midday break.
export const ATTENDANCE_SCAN_DEFAULTS: AttendanceScanSettings = {
  duplicateSeconds: 60,
  minStayMinutes: 30,
  schoolStart: '08:00',
  schoolEnd: '17:00',
  lunchBreak: false, // students scan in at the start and out at the end only; schools with a lunch exit turn it on
  lunchStart: '12:00',
  lunchEnd: '13:00',
};

export const CLOCK_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

export const ATTENDANCE_SCAN_LIMITS = {
  duplicateSeconds: { min: 5, max: 3600 },
  minStayMinutes: { min: 0, max: 600 },
} as const;

function intInRange(value: unknown, range: { min: number; max: number }, fallback: number): number {
  return Number.isInteger(value) && (value as number) >= range.min && (value as number) <= range.max
    ? (value as number)
    : fallback;
}

const clock = (value: unknown, fallback: string) => (typeof value === 'string' && CLOCK_PATTERN.test(value) ? value : fallback);

/** Fills gaps in a stored setting with the defaults (no row yet, partial or bad values). */
export function readAttendanceScanSettings(value: unknown): AttendanceScanSettings {
  const v = (value && typeof value === 'object' ? value : {}) as Partial<AttendanceScanSettings>;
  const d = ATTENDANCE_SCAN_DEFAULTS;
  const settings: AttendanceScanSettings = {
    duplicateSeconds: intInRange(v.duplicateSeconds, ATTENDANCE_SCAN_LIMITS.duplicateSeconds, d.duplicateSeconds),
    minStayMinutes: intInRange(v.minStayMinutes, ATTENDANCE_SCAN_LIMITS.minStayMinutes, d.minStayMinutes),
    schoolStart: clock(v.schoolStart, d.schoolStart),
    schoolEnd: clock(v.schoolEnd, d.schoolEnd),
    lunchBreak: typeof v.lunchBreak === 'boolean' ? v.lunchBreak : d.lunchBreak,
    lunchStart: clock(v.lunchStart, d.lunchStart),
    lunchEnd: clock(v.lunchEnd, d.lunchEnd),
  };
  // A lunch break outside the school day (or upside down) is ignored.
  if (!(settings.schoolStart < settings.lunchStart && settings.lunchStart < settings.lunchEnd && settings.lunchEnd < settings.schoolEnd)) {
    settings.lunchBreak = false;
  }
  return settings;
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

// ─── Punctuality ─────────────────────────────────────────────

/** What changes the school day for one student on one date. */
export interface DayRules {
  /** "HH:MM": the student's class was let go early that day (teacher absent, event...). */
  dismissedAt?: string | null;
  /** An approved leave covers the day: nothing is late or early. */
  excused?: boolean;
}

/** Minutes of class time between two clock minutes (lunch break not counted). */
export function classMinutesBetween(from: number, to: number, settings: AttendanceScanSettings): number {
  if (to <= from) return 0;
  let minutes = to - from;
  if (settings.lunchBreak) {
    const overlap = Math.min(to, parseClockTime(settings.lunchEnd)) - Math.max(from, parseClockTime(settings.lunchStart));
    if (overlap > 0) minutes -= overlap;
  }
  return minutes;
}

/** When class really ends for this student today: the normal end, or an earlier dismissal. */
export function effectiveEnd(settings: AttendanceScanSettings, rules: DayRules = {}): number {
  const end = parseClockTime(settings.schoolEnd);
  return rules.dismissedAt && CLOCK_PATTERN.test(rules.dismissedAt) ? Math.min(end, parseClockTime(rules.dismissedAt)) : end;
}

/** A check-out during the lunch break (the student is expected back). */
export function isLunchOut(time: Date, settings: AttendanceScanSettings): boolean {
  if (!settings.lunchBreak) return false;
  const t = schoolMinutesOfDay(time);
  return t >= parseClockTime(settings.lunchStart) && t < parseClockTime(settings.lunchEnd);
}

/** Minutes late arriving in the morning. */
export function morningLate(firstCheckIn: Date, settings: AttendanceScanSettings, rules: DayRules = {}): number {
  if (rules.excused) return 0;
  return classMinutesBetween(parseClockTime(settings.schoolStart), schoolMinutesOfDay(firstCheckIn), settings);
}

/** Minutes late coming back from the lunch break. */
export function afternoonLate(returnedAt: Date, settings: AttendanceScanSettings, rules: DayRules = {}): number {
  if (rules.excused || !settings.lunchBreak) return 0;
  const back = Math.min(schoolMinutesOfDay(returnedAt), effectiveEnd(settings, rules));
  return Math.max(0, back - parseClockTime(settings.lunchEnd));
}

/** Class minutes missed by leaving before the (effective) end of the day. */
export function earlyLeave(leftAt: Date, settings: AttendanceScanSettings, rules: DayRules = {}): number {
  if (rules.excused) return 0;
  return classMinutesBetween(schoolMinutesOfDay(leftAt), effectiveEnd(settings, rules), settings);
}

/**
 * One student's day, from the gate times kept in daily_attendance:
 * late = morning + after lunch; early = class time missed after the final departure.
 * `dismissedEarly` marks a departure before the normal end that a dismissal covers.
 */
export function dayPunctuality(
  day: { firstCheckIn: Date | null; afternoonCheckIn: Date | null; lastCheckOut: Date | null },
  settings: AttendanceScanSettings,
  rules: DayRules = {},
) {
  const late = (day.firstCheckIn ? morningLate(day.firstCheckIn, settings, rules) : 0)
    + (day.afternoonCheckIn ? afternoonLate(day.afternoonCheckIn, settings, rules) : 0);
  const early = day.lastCheckOut ? earlyLeave(day.lastCheckOut, settings, rules) : 0;
  const dismissedEarly = !!day.lastCheckOut && !!rules.dismissedAt && !rules.excused && early === 0
    && classMinutesBetween(schoolMinutesOfDay(day.lastCheckOut), parseClockTime(settings.schoolEnd), settings) > 0;
  return { late, early, dismissedEarly, excused: !!rules.excused };
}
