// Period (per-lesson) attendance: each subject teacher marks who was in their lesson.
// The day's own status (gate taps, approved leave, the homeroom teacher's morning
// register) is kept separately; it only decides how a lesson's register starts.

export type AttendanceStatus = 'present' | 'absent' | 'late' | 'excused';

/**
 * How a student starts on a lesson's register that hasn't been saved yet:
 * away for the day (absent / on leave) carries over; anyone else is in class.
 * Being late at the gate says nothing about a later lesson, so it starts present.
 */
export function defaultPeriodStatus(dayStatus?: AttendanceStatus | null): AttendanceStatus {
  return dayStatus === 'absent' || dayStatus === 'excused' ? dayStatus : 'present';
}

export interface StatusSummary {
  total: number;
  present: number;
  absent: number;
  late: number;
  excused: number;
}

/** Counts per status, for "checked: 1 absent · 2 late" on a lesson card. */
export function summarizeStatuses(statuses: AttendanceStatus[]): StatusSummary {
  const out: StatusSummary = { total: statuses.length, present: 0, absent: 0, late: 0, excused: 0 };
  for (const s of statuses) out[s] += 1;
  return out;
}

/** Day of the week (0 = Sunday) of a "YYYY-MM-DD" school date. */
export function weekdayOf(ymd: string): number {
  return new Date(`${ymd.slice(0, 10)}T00:00:00.000Z`).getUTCDay();
}

export type RegisterState = 'checked' | 'now' | 'missing' | 'later';

/**
 * Where a register stands on the teacher's day: taken; due now (the lesson is on, or
 * for a morning register, any time today); missed (its time or day has passed); or
 * still to come. `start`/`end` are "HH:MM"; leave them out for the morning register.
 */
export function registerState(o: {
  checked: boolean;
  date: string;
  today: string;
  now: string;
  start?: string;
  end?: string;
}): RegisterState {
  if (o.checked) return 'checked';
  if (o.date < o.today) return 'missing';
  if (o.date > o.today) return 'later';
  if (!o.start || !o.end) return 'now';
  if (o.now < o.start) return 'later';
  if (o.now < o.end) return 'now';
  return 'missing';
}

/**
 * What a lesson register means for the day's own record. The gate decides the day;
 * a lesson only fills the gap a forgotten card leaves: a student marked in class
 * (present / late) with no record yet, or marked absent by the daily cut-off for
 * want of a tap, was in school. Returns the day status to set, or null to leave it
 * (a card tap, an approved leave and an admin's mark are never overridden).
 */
export function dayStatusFromLesson(
  day: { status: AttendanceStatus; source: 'card' | 'auto' | 'teacher' | 'leave' } | null,
  lesson: AttendanceStatus,
): AttendanceStatus | null {
  if (lesson !== 'present' && lesson !== 'late') return null;
  if (!day) return lesson;
  if (day.source === 'auto' && day.status === 'absent') return lesson;
  return null;
}

/**
 * The parents' notice when a lesson shows their child in school without a card tap.
 * `wasAbsent`: the daily cut-off had already marked them absent (and may have told
 * the parents so), so the notice says that is corrected.
 */
export function forgotCardNotice(o: {
  nameEn: string;
  nameLo: string;
  subjectEn: string;
  subjectLo: string;
  time: string;
  wasAbsent: boolean;
}): { messageEn: string; messageLo: string } {
  const en = `${o.nameEn} did not tap their card at the gate today (card forgotten?), but the teacher marked them in class: ${o.subjectEn} at ${o.time}.`;
  const lo = `${o.nameLo} ບໍ່ໄດ້ແຕະບັດເຂົ້າໂຮງຮຽນມື້ນີ້ (ອາດລືມບັດ), ແຕ່ອາຈານຢືນຢັນວ່າຢູ່ໃນຊົ່ວໂມງ ${o.subjectLo} ເວລາ ${o.time}.`;
  return o.wasAbsent
    ? { messageEn: `${en} Today's absence is corrected to present.`, messageLo: `${lo} ສະຖານະ "ຂາດ" ຂອງມື້ນີ້ ໄດ້ແກ້ເປັນ "ມາຮຽນ" ແລ້ວ.` }
    : { messageEn: en, messageLo: lo };
}
