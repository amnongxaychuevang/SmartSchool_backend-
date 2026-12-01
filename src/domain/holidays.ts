import { parseClockTime, schoolMinutesOfDay } from './schoolTime';

/**
 * Lao public holidays (days off) as announced by the Prime Minister's Office each
 * year, weekend holidays moved to a substitute weekday. Imported into the school
 * calendar on request; the school reviews them there and adds anything announced
 * later (the yearly notice lists eight holidays; add the ones not listed here).
 *
 * 2026: Prime Minister's Office notice, reported by Vientiane Times (29 Dec 2025).
 */
export interface PublicHoliday {
  start: string; // YYYY-MM-DD
  end: string;
  titleLo: string;
  titleEn: string;
  /** False for holidays that apply only to some people (school stays open). */
  schoolClosed: boolean;
  noteLo?: string;
  noteEn?: string;
}

export const LAO_PUBLIC_HOLIDAYS: Record<number, PublicHoliday[]> = {
  2026: [
    { start: '2026-01-01', end: '2026-01-01', titleLo: 'ວັນປີໃໝ່ສາກົນ', titleEn: "International New Year's Day", schoolClosed: true },
    {
      start: '2026-03-09', end: '2026-03-09', titleLo: 'ວັນແມ່ຍິງສາກົນ (ຊົດເຊີຍ)', titleEn: "International Women's Day (substitute)", schoolClosed: true,
      noteLo: 'ວັນທີ 8 ມີນາ ຕົງກັບວັນອາທິດ, ພັກຊົດເຊີຍວັນຈັນທີ 9 ມີນາ.', noteEn: 'March 8 is a Sunday; the substitute holiday is Monday March 9.',
    },
    { start: '2026-04-14', end: '2026-04-16', titleLo: 'ບຸນປີໃໝ່ລາວ', titleEn: 'Lao New Year (Pi Mai)', schoolClosed: true },
    { start: '2026-05-01', end: '2026-05-01', titleLo: 'ວັນກຳມະກອນສາກົນ', titleEn: 'International Labour Day', schoolClosed: true },
    {
      start: '2026-07-20', end: '2026-07-20', titleLo: 'ວັນສ້າງຕັ້ງສະຫະພັນແມ່ຍິງລາວ', titleEn: "Lao Women's Union Founding Day", schoolClosed: false,
      noteLo: 'ພັກສະເພາະພະນັກງານຍິງ; ໂຮງຮຽນເປີດຕາມປົກກະຕິ.', noteEn: 'A day off for female employees only; school is open.',
    },
    { start: '2026-12-02', end: '2026-12-02', titleLo: 'ວັນຊາດ', titleEn: 'National Day', schoolClosed: true },
  ],
};

// ─── Reminder ────────────────────────────────────────────────

/** School setting "holidayReminder": tell everyone the school day before a day off. */
export interface HolidayReminderSettings {
  enabled: boolean;
  sendTime: string; // "HH:MM" school time
}

export const HOLIDAY_REMINDER_DEFAULTS: HolidayReminderSettings = { enabled: true, sendTime: '16:00' };

export function readHolidayReminderSettings(value: unknown): HolidayReminderSettings {
  const v = (value && typeof value === 'object' ? value : {}) as Partial<HolidayReminderSettings>;
  return {
    enabled: typeof v.enabled === 'boolean' ? v.enabled : HOLIDAY_REMINDER_DEFAULTS.enabled,
    sendTime: typeof v.sendTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v.sendTime) ? v.sendTime : HOLIDAY_REMINDER_DEFAULTS.sendTime,
  };
}

export function isHolidayReminderDue(now: Date, settings: HolidayReminderSettings): boolean {
  return settings.enabled && schoolMinutesOfDay(now) >= parseClockTime(settings.sendTime);
}

export const nextDay = (ymd: string) => {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

/**
 * Is today the day to announce a day off starting on `start`? Yes when no school day
 * lies between today and it: the day before, or Friday for a Monday holiday.
 */
export function isReminderDay(today: string, start: string, isSchoolDay: (ymd: string) => boolean): boolean {
  if (start <= today) return false;
  for (let d = nextDay(today); d < start; d = nextDay(d)) {
    if (isSchoolDay(d)) return false;
  }
  return true;
}

/** The first school day after `end`, when classes start again (searches up to 60 days). */
export function reopenDay(end: string, isSchoolDay: (ymd: string) => boolean): string | null {
  let d = nextDay(end);
  for (let i = 0; i < 60; i++, d = nextDay(d)) {
    if (isSchoolDay(d)) return d;
  }
  return null;
}

const LAO_MONTHS = ['ມັງກອນ', 'ກຸມພາ', 'ມີນາ', 'ເມສາ', 'ພຶດສະພາ', 'ມິຖຸນາ', 'ກໍລະກົດ', 'ສິງຫາ', 'ກັນຍາ', 'ຕຸລາ', 'ພະຈິກ', 'ທັນວາ'];
const EN_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const LAO_DAYS = ['ວັນອາທິດ', 'ວັນຈັນ', 'ວັນອັງຄານ', 'ວັນພຸດ', 'ວັນພະຫັດ', 'ວັນສຸກ', 'ວັນເສົາ'];
const EN_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** "ວັນພຸດ 2 ທັນວາ 2026" / "Wednesday 2 December 2026" for a YYYY-MM-DD date. */
export function longDate(ymd: string, lang: 'lo' | 'en'): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  const day = d.getUTCDay();
  const month = d.getUTCMonth();
  return lang === 'lo'
    ? `${LAO_DAYS[day]} ${d.getUTCDate()} ${LAO_MONTHS[month]} ${d.getUTCFullYear()}`
    : `${EN_DAYS[day]} ${d.getUTCDate()} ${EN_MONTHS[month]} ${d.getUTCFullYear()}`;
}

/** The reminder text for one day off. */
export function holidayReminderText(event: { titleLo: string; titleEn: string; start: string; end: string }, reopen: string | null) {
  const single = event.start === event.end;
  const whenLo = single ? longDate(event.start, 'lo') : `${longDate(event.start, 'lo')} – ${longDate(event.end, 'lo')}`;
  const whenEn = single ? longDate(event.start, 'en') : `${longDate(event.start, 'en')} – ${longDate(event.end, 'en')}`;
  return {
    titleLo: `ແຈ້ງວັນພັກ: ${event.titleLo}`.slice(0, 150),
    titleEn: `Day off: ${event.titleEn}`.slice(0, 150),
    messageLo: `ໂຮງຮຽນປິດ ${whenLo} ເນື່ອງໃນ${event.titleLo}.${reopen ? ` ເປີດຮຽນຄືນ ${longDate(reopen, 'lo')}.` : ''}`,
    messageEn: `School is closed ${whenEn} for ${event.titleEn}.${reopen ? ` Classes resume ${longDate(reopen, 'en')}.` : ''}`,
  };
}
