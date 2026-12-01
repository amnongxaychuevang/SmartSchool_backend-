-- Gate punctuality: minutes late / minutes left early, per scan and per day.
ALTER TABLE `attendance_logs`
    ADD COLUMN `late_minutes` INTEGER NULL,
    ADD COLUMN `early_leave_minutes` INTEGER NULL;

ALTER TABLE `daily_attendance`
    ADD COLUMN `late_minutes` INTEGER NULL,
    ADD COLUMN `last_check_out` DATETIME(3) NULL,
    ADD COLUMN `early_leave_minutes` INTEGER NULL;

-- Backfill from existing card data with the default school day (07:30-16:00,
-- Asia/Vientiane = UTC+7). A school that sets other times gets them from then on.
UPDATE `daily_attendance`
SET `late_minutes` = GREATEST(0, ((HOUR(`first_check_in`) + 7) % 24) * 60 + MINUTE(`first_check_in`) - 450)
WHERE `first_check_in` IS NOT NULL AND `source` = 'card';

UPDATE `daily_attendance` d
JOIN (
    SELECT `student_id`, DATE(DATE_ADD(`log_time`, INTERVAL 7 HOUR)) AS `day`, MAX(`log_time`) AS `last_out`
    FROM `attendance_logs`
    WHERE `log_type` = 'check_out'
    GROUP BY `student_id`, DATE(DATE_ADD(`log_time`, INTERVAL 7 HOUR))
) x ON x.`student_id` = d.`student_id` AND x.`day` = d.`date`
SET d.`last_check_out` = x.`last_out`,
    d.`early_leave_minutes` = GREATEST(0, 960 - (((HOUR(x.`last_out`) + 7) % 24) * 60 + MINUTE(x.`last_out`)));
