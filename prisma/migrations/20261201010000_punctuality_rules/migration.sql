-- Punctuality is now worked out from gate times with the current rules (lunch break,
-- class dismissals, approved leave), so the stored per-day minutes are replaced by the
-- lunch return time, and early dismissals get their own table.

-- AlterTable
ALTER TABLE `daily_attendance` DROP COLUMN `early_leave_minutes`,
    DROP COLUMN `late_minutes`,
    ADD COLUMN `afternoon_check_in` DATETIME(3) NULL;

-- CreateTable
CREATE TABLE `class_dismissals` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `class_id` INTEGER NOT NULL,
    `date` DATE NOT NULL,
    `dismissed_at` VARCHAR(5) NOT NULL,
    `reason` VARCHAR(255) NOT NULL,
    `created_by` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `class_dismissals_date_idx`(`date`),
    UNIQUE INDEX `class_dismissals_class_id_date_key`(`class_id`, `date`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `class_dismissals` ADD CONSTRAINT `class_dismissals_class_id_fkey` FOREIGN KEY (`class_id`) REFERENCES `classes`(`class_id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `class_dismissals` ADD CONSTRAINT `class_dismissals_created_by_fkey` FOREIGN KEY (`created_by`) REFERENCES `users`(`user_id`) ON DELETE SET NULL ON UPDATE CASCADE;

