import { describe, expect, it } from 'vitest';
import { dayStatusFromLesson, defaultPeriodStatus, forgotCardNotice, registerState, summarizeStatuses, weekdayOf } from './periodAttendance';

describe('defaultPeriodStatus', () => {
  it('carries a day away (absent or on leave) into the lesson', () => {
    expect(defaultPeriodStatus('absent')).toBe('absent');
    expect(defaultPeriodStatus('excused')).toBe('excused');
  });

  it('starts everyone else as present, even if late at the gate', () => {
    expect(defaultPeriodStatus('late')).toBe('present');
    expect(defaultPeriodStatus('present')).toBe('present');
    expect(defaultPeriodStatus(undefined)).toBe('present');
    expect(defaultPeriodStatus(null)).toBe('present');
  });
});

describe('summarizeStatuses', () => {
  it('counts each status', () => {
    expect(summarizeStatuses(['present', 'absent', 'late', 'late', 'present'])).toEqual({
      total: 5, present: 2, absent: 1, late: 2, excused: 0,
    });
  });

  it('is all zero for an empty register', () => {
    expect(summarizeStatuses([])).toEqual({ total: 0, present: 0, absent: 0, late: 0, excused: 0 });
  });
});

describe('weekdayOf', () => {
  it('reads the calendar day, whatever the server zone', () => {
    expect(weekdayOf('2026-12-08')).toBe(2); // Tuesday
    expect(weekdayOf('2026-12-13')).toBe(0); // Sunday
  });
});

describe('registerState', () => {
  const base = { checked: false, date: '2026-12-08', today: '2026-12-08', now: '09:00', start: '08:55', end: '09:45' };
  it('a taken register is checked whatever the time', () => {
    expect(registerState({ ...base, checked: true, date: '2026-12-01' })).toBe('checked');
  });
  it('follows the lesson time today', () => {
    expect(registerState({ ...base, now: '08:00' })).toBe('later');
    expect(registerState(base)).toBe('now');
    expect(registerState({ ...base, now: '09:45' })).toBe('missing');
  });
  it('past days are missed, future days are later', () => {
    expect(registerState({ ...base, date: '2026-12-07' })).toBe('missing');
    expect(registerState({ ...base, date: '2026-12-09' })).toBe('later');
  });
  it('the morning register is due all day today', () => {
    expect(registerState({ ...base, start: undefined, end: undefined, now: '16:00' })).toBe('now');
  });
});

describe('dayStatusFromLesson (forgot the card)', () => {
  it('fills a missing day record from a lesson the student was in', () => {
    expect(dayStatusFromLesson(null, 'present')).toBe('present');
    expect(dayStatusFromLesson(null, 'late')).toBe('late');
  });
  it('lifts the cut-off absence when the student was in class', () => {
    expect(dayStatusFromLesson({ status: 'absent', source: 'auto' }, 'present')).toBe('present');
  });
  it('never touches a card tap, a leave or an admin mark, nor acts on an absence', () => {
    expect(dayStatusFromLesson({ status: 'late', source: 'card' }, 'present')).toBeNull();
    expect(dayStatusFromLesson({ status: 'excused', source: 'leave' }, 'present')).toBeNull();
    expect(dayStatusFromLesson({ status: 'absent', source: 'teacher' }, 'present')).toBeNull();
    expect(dayStatusFromLesson(null, 'absent')).toBeNull();
    expect(dayStatusFromLesson(null, 'excused')).toBeNull();
  });
});

describe('forgotCardNotice', () => {
  const base = { nameEn: 'Noy', nameLo: 'ນ້ອຍ', subjectEn: 'Maths', subjectLo: 'ຄະນິດສາດ', time: '08:00', wasAbsent: false };
  it('names the lesson that showed the child in school', () => {
    const n = forgotCardNotice(base);
    expect(n.messageLo).toContain('ຄະນິດສາດ');
    expect(n.messageLo).toContain('08:00');
    expect(n.messageEn).not.toContain('corrected');
  });
  it('says an earlier absence is corrected', () => {
    const n = forgotCardNotice({ ...base, wasAbsent: true });
    expect(n.messageEn).toContain('corrected to present');
    expect(n.messageLo).toContain('ແກ້ເປັນ');
  });
});
