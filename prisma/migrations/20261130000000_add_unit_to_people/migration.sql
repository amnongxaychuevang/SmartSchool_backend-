-- Address "unit" (ໜ່ວຍ) for teachers, parents and students
ALTER TABLE `teachers` ADD COLUMN `unit` VARCHAR(50) NULL;
ALTER TABLE `parents` ADD COLUMN `unit` VARCHAR(50) NULL;
ALTER TABLE `students` ADD COLUMN `unit` VARCHAR(50) NULL;
