-- CreateTable
CREATE TABLE `period_attendance` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `schedule_id` INTEGER NULL,
    `class_subject_id` INTEGER NOT NULL,
    `date` DATE NOT NULL,
    `period_start` TIME NOT NULL,
    `student_id` INTEGER NOT NULL,
    `status` ENUM('present', 'absent', 'late', 'excused') NOT NULL,
    `note` VARCHAR(255) NULL,
    `recorded_by` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `period_attendance_class_subject_id_date_idx`(`class_subject_id`, `date`),
    INDEX `period_attendance_student_id_date_idx`(`student_id`, `date`),
    INDEX `period_attendance_date_status_idx`(`date`, `status`),
    UNIQUE INDEX `period_attendance_schedule_id_date_student_id_key`(`schedule_id`, `date`, `student_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `period_attendance` ADD CONSTRAINT `period_attendance_schedule_id_fkey` FOREIGN KEY (`schedule_id`) REFERENCES `schedules`(`schedule_id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `period_attendance` ADD CONSTRAINT `period_attendance_class_subject_id_fkey` FOREIGN KEY (`class_subject_id`) REFERENCES `class_subjects`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `period_attendance` ADD CONSTRAINT `period_attendance_student_id_fkey` FOREIGN KEY (`student_id`) REFERENCES `students`(`student_id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `period_attendance` ADD CONSTRAINT `period_attendance_recorded_by_fkey` FOREIGN KEY (`recorded_by`) REFERENCES `users`(`user_id`) ON DELETE SET NULL ON UPDATE CASCADE;

