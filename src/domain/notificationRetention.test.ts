import { describe, it, expect } from 'vitest';
import { notificationPurgeCutoffs } from './notificationRetention';

describe('notificationPurgeCutoffs', () => {
  it('keeps read notifications 30 days and any notification 90 days', () => {
    const now = new Date('2026-12-07T10:00:00Z');
    const { readBefore, anyBefore } = notificationPurgeCutoffs(now);
    expect(readBefore.toISOString()).toBe('2026-11-07T10:00:00.000Z');
    expect(anyBefore.toISOString()).toBe('2026-09-08T10:00:00.000Z');
  });
});
