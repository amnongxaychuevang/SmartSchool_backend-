import { describe, expect, it } from 'vitest';
import { daysBetween, dismissalNoticeText } from './dismissalNotice';

describe('daysBetween', () => {
  it('lists every day inclusive, across a month end', () => {
    expect(daysBetween('2026-11-29', '2026-12-02')).toEqual(['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02']);
  });
  it('is empty when the range is reversed and capped by max', () => {
    expect(daysBetween('2026-12-02', '2026-12-01')).toEqual([]);
    expect(daysBetween('2026-01-01', '2026-12-31', 5)).toHaveLength(5);
  });
});

describe('dismissalNoticeText', () => {
  it('names the class, time and day, without a reason by default', () => {
    const t = dismissalNoticeText({ classLo: 'ມ.1/1', classEn: 'M1/1', days: ['2026-12-03'], dismissedAt: '12:00' });
    expect(t.titleEn).toBe('Early dismissal: M1/1');
    expect(t.messageEn).toContain('12:00');
    expect(t.messageEn).toContain('3');
    expect(t.messageEn).not.toContain('(');
    expect(t.messageLo).toContain('ມ.1/1');
  });
  it('summarises long ranges with a count of school days', () => {
    const t = dismissalNoticeText({ classLo: 'A', classEn: 'A', days: ['2026-12-01', '2026-12-03', '2026-12-04', '2026-12-07'], dismissedAt: '11:30', reason: 'Sports day' });
    expect(t.messageEn).toContain('(4 school days)');
    expect(t.messageEn).toContain('(Sports day)');
  });
});
