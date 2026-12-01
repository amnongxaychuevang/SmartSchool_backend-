import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../../infrastructure/notifications/NotificationDispatcher', () => ({
  default: { notifyParents: vi.fn().mockResolvedValue(undefined) },
}));

import dispatcher from '../../../infrastructure/notifications/NotificationDispatcher';
import ScanCard from './ScanCard';

const NOW = new Date('2026-12-01T00:40:00Z'); // 07:40 Vientiane
const card = {
  cardId: 9,
  studentId: 5,
  status: 'active',
  student: { fullNameEn: 'Noy', fullNameLo: 'ນ້ອຍ', studentCode: 'S005', photoUrl: null, classStudents: [] },
};

function setup(lastLog: { logType: string; logTime: Date } | null, stored: unknown = null) {
  const attendanceRepository = {
    withStudentLock: vi.fn(async (_id: number, fn: (tx: unknown) => unknown) => fn('tx')),
    getLastLogToday: vi.fn().mockResolvedValue(lastLog),
    create: vi.fn(async (data) => ({ ...data, logId: 1, logTime: NOW })),
  };
  const dailyAttendanceRepository = { recordCheckIn: vi.fn().mockResolvedValue(undefined) };
  const useCase = new ScanCard(
    { findByUid: vi.fn().mockResolvedValue(card) },
    attendanceRepository,
    dailyAttendanceRepository,
    { get: vi.fn().mockResolvedValue(stored) },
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

  it('uses the school setting when one is saved', async () => {
    const { useCase } = setup({ logType: 'check_in', logTime: ago(6 * 60) }, { duplicateSeconds: 10, minStayMinutes: 5 });
    const result = await useCase.execute('UID-5', 'Main Gate');

    expect(result.logType).toBe('check_out');
  });
});
