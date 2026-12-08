-- A teacher may attach a photo of a document (e.g. a medical certificate) to a leave request.
ALTER TABLE `teacher_leaves` ADD COLUMN `document_url` VARCHAR(255) NULL;
