import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../../infrastructure/notifications/NotificationDispatcher', () => ({
  default: { notifyParents: vi.fn().mockResolvedValue(undefined) },
}));

import dispatcher from '../../../infrastructure/notifications/NotificationDispatcher';
import ScanCard from './ScanCard';

// School day 08:00-17:00; most tests use a school with a lunch exit 12:00-13:00 (Vientiane = UTC+7).
const LUNCH = { lunchBreak: true };
const NOW = new Date('2026-12-01T01:10:00Z'); // 08:10 Vientiane
const card = {
  cardId: 9,
  studentId: 5,
  status: 'active',
  student: { fullNameEn: 'Noy', fullNameLo: 'ນ້ອຍ', studentCode: 'S005', photoUrl: null, classStudents: [] },
};

function setup(lastLog: { logType: string; logTime: Date } | null, stored: unknown = LUNCH, rules: object = {}) {
  const attendanceRepository = {
    withStudentLock: vi.fn(async (_id: number, fn: (tx: unknown) => unknown) => fn('tx')),
    getLastLogToday: vi.fn().mockResolvedValue(lastLog),
    create: vi.fn(async (data) => ({ ...data, logId: 1, logTime: new Date() })),
  };
  const dailyAttendanceRepository = {
    recordCheckIn: vi.fn().mockResolvedValue(undefined),
    recordCheckOut: vi.fn().mockResolvedValue(undefined),
    clearCheckOut: vi.fn().mockResolvedValue(undefined),
    recordAfternoonReturn: vi.fn().mockResolvedValue(undefined),
  };
  const useCase = new ScanCard(
    { findByUid: vi.fn().mockResolvedValue(card) },
    attendanceRepository,
    dailyAttendanceRepository,
    { get: vi.fn().mockResolvedValue(stored) },
    { rulesFor: vi.fn().mockResolvedValue(rules) },
  );
  return { useCase, attendanceRepository, dailyAttendanceRepository };
}

const ago = (seconds: number) => new Date(NOW.getTime() - seconds * 1000);

describe('ScanCard', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.mocked(dispatcher.notifyParents).mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it('records the first scan of the day as a check-in and notifies parents', async () => {
    const { useCase, attendanceRepository, dailyAttendanceRepository } = setup(null);
    const result = await useCase.execute('UID-5', 'Main Gate');

    expect(result.duplicate).toBeUndefined();
    expect(result.logType).toBe('check_in');
    expect(attendanceRepository.withStudentLock).toHaveBeenCalledWith(5, expect.any(Function));
    expect(attendanceRepository.create).toHaveBeenCalledWith(expect.objectContaining({ logType: 'check_in' }), 'tx');
    expect(dailyAttendanceRepository.recordCheckIn).toHaveBeenCalled();
    expect(dispatcher.notifyParents).toHaveBeenCalledTimes(1);
  });

  it('does not log or notify a second read of the same card within the duplicate window', async () => {
    const { useCase, attendanceRepository, dailyAttendanceRepository } = setup({ logType: 'check_in', logTime: ago(2) });
    const result = await useCase.execute('UID-5', 'Main Gate');

    expect(result).toMatchObject({ duplicate: true, duplicateReason: 'duplicate', logType: 'check_in', studentId: 5 });
    expect(attendanceRepository.create).not.toHaveBeenCalled();
    expect(dailyAttendanceRepository.recordCheckIn).not.toHaveBeenCalled();
    expect(dispatcher.notifyParents).not.toHaveBeenCalled();
  });

  it('does not turn a tap soon after arriving into a check-out', async () => {
    const { useCase, attendanceRepository } = setup({ logType: 'check_in', logTime: ago(10 * 60) });
    const result = await useCase.execute('UID-5', 'Main Gate');

    expect(result).toMatchObject({ duplicate: true, duplicateReason: 'min_stay' });
    expect(attendanceRepository.create).not.toHaveBeenCalled();
  });

  it('records the check-out after the minimum stay', async () => {
    const { useCase, attendanceRepository } = setup({ logType: 'check_in', logTime: ago(31 * 60) });
    const result = await useCase.execute('UID-5', 'Main Gate');

    expect(result.logType).toBe('check_out');
    expect(attendanceRepository.create).toHaveBeenCalledWith(expect.objectContaining({ logType: 'check_out' }), 'tx');
    expect(dispatcher.notifyParents).toHaveBeenCalledTimes(1);
  });

  it('records minutes late on the first arrival (08:10)', async () => {
    const { useCase, attendanceRepository, dailyAttendanceRepository } = setup(null);
    const result = await useCase.execute('UID-5', 'Main Gate');

    expect(result.lateMinutes).toBe(10);
    expect(attendanceRepository.create).toHaveBeenCalledWith(expect.objectContaining({ lateMinutes: 10, earlyLeaveMinutes: null }), 'tx');
    expect(dailyAttendanceRepository.recordCheckIn).toHaveBeenCalledWith(5, NOW, true);
  });

  it('records class time missed on an early check-out (lunch not counted)', async () => {
    const { useCase, dailyAttendanceRepository } = setup({ logType: 'check_in', logTime: ago(31 * 60) });
    const result = await useCase.execute('UID-5', 'Main Gate');

    expect(result.earlyLeaveMinutes).toBe(470); // 08:10-17:00 minus the lunch hour
    expect(result.lunchOut).toBe(false);
    expect(dailyAttendanceRepository.recordCheckOut).toHaveBeenCalledWith(5, NOW);
  });

  it('marks a check-out during lunch as a lunch out', async () => {
    vi.setSystemTime(new Date('2026-12-01T05:05:00Z')); // 12:05
    const { useCase } = setup({ logType: 'check_in', logTime: new Date('2026-12-01T01:00:00Z') });
    const result = await useCase.execute('UID-5', 'Main Gate');

    expect(result).toMatchObject({ logType: 'check_out', lunchOut: true, lunchEnd: '13:00' });
  });

  it('counts coming back late from lunch as afternoon lateness', async () => {
    vi.setSystemTime(new Date('2026-12-01T06:20:00Z')); // 13:20
    const { useCase, attendanceRepository, dailyAttendanceRepository } = setup({ logType: 'check_out', logTime: new Date('2026-12-01T05:05:00Z') });
    const result = await useCase.execute('UID-5', 'Main Gate');

    expect(result).toMatchObject({ logType: 'check_in', afternoon: true, lateMinutes: 20 });
    expect(attendanceRepository.create).toHaveBeenCalledWith(expect.objectContaining({ lateMinutes: 20 }), 'tx');
    expect(dailyAttendanceRepository.recordAfternoonReturn).toHaveBeenCalled();
  });

  it('does not count coming back after going out at another time as late', async () => {
    const { useCase, attendanceRepository, dailyAttendanceRepository } = setup({ logType: 'check_out', logTime: ago(10 * 60) });
    const result = await useCase.execute('UID-5', 'Main Gate');

    expect(result.logType).toBe('check_in');
    expect(attendanceRepository.create).toHaveBeenCalledWith(expect.objectContaining({ lateMinutes: null }), 'tx');
    expect(dailyAttendanceRepository.recordCheckIn).not.toHaveBeenCalled();
    expect(dailyAttendanceRepository.clearCheckOut).toHaveBeenCalledWith(5, NOW);
  });

  it('does not count leaving after the class was dismissed early', async () => {
    vi.setSystemTime(new Date('2026-12-01T07:10:00Z')); // 14:10
    const { useCase } = setup({ logType: 'check_in', logTime: new Date('2026-12-01T01:00:00Z') }, LUNCH, { dismissedAt: '14:00' });
    const result = await useCase.execute('UID-5', 'Main Gate');

    expect(result).toMatchObject({ logType: 'check_out', earlyLeaveMinutes: 0, dismissedAt: '14:00' });
  });

  it('excuses lateness on a day with approved leave', async () => {
    const { useCase } = setup(null, null, { excused: true });
    const result = await useCase.execute('UID-5', 'Main Gate');

    expect(result).toMatchObject({ lateMinutes: 0, excused: true });
  });

  it('uses the school setting when one is saved', async () => {
    const { useCase } = setup({ logType: 'check_in', logTime: ago(6 * 60) }, { duplicateSeconds: 10, minStayMinutes: 5 });
    const result = await useCase.execute('UID-5', 'Main Gate');

    expect(result.logType).toBe('check_out');
  });
});

describe('ScanCard.executeManual (on behalf, no card)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  const subject = (status = 'active') => ({ status, cardId: null, cardUid: null, student: card.student });

  function setupManual(status = 'active') {
    const base = setup(null);
    (base.useCase as any).cardRepository = { findStudentForScan: vi.fn().mockResolvedValue(subject(status)) };
    return base;
  }

  it('records a check-in flagged manual, with who and why, under the same rules', async () => {
    const { useCase, attendanceRepository, dailyAttendanceRepository } = setupManual();
    const result = await useCase.executeManual(5, 'Main Gate', { by: 77, remark: 'forgot_card' });

    expect(result.logType).toBe('check_in');
    expect(result.lateMinutes).toBe(10);
    expect(attendanceRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ studentId: 5, cardId: null, isManualEntry: true, manualEntryBy: 77, remark: 'forgot_card' }),
      'tx',
    );
    expect(dailyAttendanceRepository.recordCheckIn).toHaveBeenCalled();
  });

  it('refuses a student who is not active', async () => {
    const { useCase, attendanceRepository } = setupManual('transferred');
    await expect(useCase.executeManual(5, undefined, { by: 77, remark: 'lost_card' })).rejects.toMatchObject({ statusCode: 409 });
    expect(attendanceRepository.create).not.toHaveBeenCalled();
  });

  it('does not flag card scans as manual', async () => {
    const { useCase, attendanceRepository } = setup(null);
    await useCase.execute('UID-5', 'Main Gate');
    expect(attendanceRepository.create.mock.calls[0][0].isManualEntry).toBeUndefined();
  });
});

describe('ScanCard with the default day (scan in at 08:00, out at 17:00, no lunch exit)', () => {
  afterEach(() => vi.useRealTimers());

  it('counts a midday check-out as leaving early, not as lunch', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T05:05:00Z')); // 12:05
    const { useCase } = setup({ logType: 'check_in', logTime: new Date('2026-12-01T01:00:00Z') }, null);
    const result = await useCase.execute('UID-5', 'Main Gate');
    expect(result.lunchOut).toBe(false);
    expect(result.earlyLeaveMinutes).toBe(295); // 12:05 -> 17:00
  });

  it('has no early minutes for the 17:00 check-out', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T10:00:00Z')); // 17:00
    const { useCase } = setup({ logType: 'check_in', logTime: new Date('2026-12-01T01:00:00Z') }, null);
    const result = await useCase.execute('UID-5', 'Main Gate');
    expect(result.logType).toBe('check_out');
    expect(result.earlyLeaveMinutes ?? 0).toBe(0);
  });
});
