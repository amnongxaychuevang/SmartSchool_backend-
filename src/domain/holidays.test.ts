import { describe, it, expect } from 'vitest';
import { holidayReminderText, isHolidayReminderDue, isReminderDay, LAO_PUBLIC_HOLIDAYS, longDate, readHolidayReminderSettings, reopenDay } from './holidays';

// Monday-Friday school week; 2026-12-02 (Wed) is National Day.
const weekday = (ymd: string) => { const d = new Date(`${ymd}T12:00:00Z`).getUTCDay(); return d >= 1 && d <= 5; };
const closed = new Set(['2026-12-02']);
const isSchoolDay = (ymd: string) => weekday(ymd) && !closed.has(ymd);

describe('holiday reminders', () => {
  it('reminds the day before', () => {
    expect(isReminderDay('2026-12-01', '2026-12-02', isSchoolDay)).toBe(true);
    expect(isReminderDay('2026-11-30', '2026-12-02', isSchoolDay)).toBe(false); // Tuesday is a school day in between
  });

  it('reminds on Friday for a Monday holiday', () => {
    // 2026-03-09 is a Monday
    expect(isReminderDay('2026-03-06', '2026-03-09', isSchoolDay)).toBe(true);
    expect(isReminderDay('2026-03-05', '2026-03-09', isSchoolDay)).toBe(false);
  });

  it('never reminds for a day off that has started', () => {
    expect(isReminderDay('2026-12-02', '2026-12-02', isSchoolDay)).toBe(false);
  });

  it('finds the day classes resume', () => {
    expect(reopenDay('2026-12-02', isSchoolDay)).toBe('2026-12-03');
    expect(reopenDay('2026-04-16', isSchoolDay)).toBe('2026-04-17');
    expect(reopenDay('2026-05-01', isSchoolDay)).toBe('2026-05-04'); // Friday holiday -> Monday
  });

  it('writes the message in Lao and English', () => {
    const text = holidayReminderText({ titleLo: 'ວັນຊາດ', titleEn: 'National Day', start: '2026-12-02', end: '2026-12-02' }, '2026-12-03');
    expect(text.titleLo).toBe('ແຈ້ງວັນພັກ: ວັນຊາດ');
    expect(text.messageLo).toBe('ໂຮງຮຽນປິດ ວັນພຸດ 2 ທັນວາ 2026 ເນື່ອງໃນວັນຊາດ. ເປີດຮຽນຄືນ ວັນພະຫັດ 3 ທັນວາ 2026.');
    expect(text.messageEn).toBe('School is closed Wednesday 2 December 2026 for National Day. Classes resume Thursday 3 December 2026.');
  });

  it('sends after the set time, when enabled', () => {
    const s = readHolidayReminderSettings(undefined);
    expect(s).toEqual({ enabled: true, sendTime: '16:00' });
    expect(isHolidayReminderDue(new Date('2026-12-01T08:59:00Z'), s)).toBe(false); // 15:59
    expect(isHolidayReminderDue(new Date('2026-12-01T09:00:00Z'), s)).toBe(true); // 16:00
    expect(isHolidayReminderDue(new Date('2026-12-01T09:00:00Z'), { ...s, enabled: false })).toBe(false);
  });

  it('lists the 2026 holidays with weekday-correct dates', () => {
    const list = LAO_PUBLIC_HOLIDAYS[2026]!;
    expect(list.map((h) => h.start)).toEqual(['2026-01-01', '2026-03-09', '2026-04-14', '2026-05-01', '2026-07-20', '2026-12-02']);
    expect(longDate('2026-03-09', 'en')).toBe('Monday 9 March 2026');
    expect(list.find((h) => h.start === '2026-07-20')!.schoolClosed).toBe(false);
  });
});
