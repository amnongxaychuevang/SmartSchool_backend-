import { notificationPurgeCutoffs } from '../../domain/notificationRetention';
import notificationRepository from '../repositories/NotificationRepository';
import { startDailyJob } from './dailyJob';

/** Once a day: deletes read notifications older than 30 days and any older than 90 days. */
export function startNotificationCleanupJob() {
  return startDailyJob(
    'NotificationCleanup',
    async () => true,
    async (now) => ({ deleted: await notificationRepository.purgeOld(notificationPurgeCutoffs(now)) }),
  );
}
