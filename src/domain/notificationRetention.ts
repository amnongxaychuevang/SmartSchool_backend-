/**
 * How long in-app notifications are kept. Read ones go after READ_DAYS; anything
 * (even never read) goes after MAX_DAYS, so the feed and the table never grow forever.
 */
export const NOTIFICATION_READ_DAYS = 30;
export const NOTIFICATION_MAX_DAYS = 90;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The two cut-off instants for a clean-up run at `now`. */
export function notificationPurgeCutoffs(now: Date) {
  return {
    readBefore: new Date(now.getTime() - NOTIFICATION_READ_DAYS * DAY_MS),
    anyBefore: new Date(now.getTime() - NOTIFICATION_MAX_DAYS * DAY_MS),
  };
}
