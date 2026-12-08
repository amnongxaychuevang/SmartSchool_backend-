-- A teacher is homeroom teacher of one class per academic year.
-- Before deploying, check for clashes (must return no rows):
--   SELECT academic_year, homeroom_teacher_id, COUNT(*) FROM classes
--   WHERE homeroom_teacher_id IS NOT NULL GROUP BY 1, 2 HAVING COUNT(*) > 1;
CREATE UNIQUE INDEX `classes_academic_year_homeroom_teacher_id_key` ON `classes`(`academic_year`, `homeroom_teacher_id`);
