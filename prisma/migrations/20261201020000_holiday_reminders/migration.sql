-- Day-off reminders: remember when everyone was told about a school closure.
-- AlterTable
ALTER TABLE `school_events` ADD COLUMN `reminder_sent_at` DATETIME(3) NULL;

