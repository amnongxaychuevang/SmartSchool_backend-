-- Built-in "shopkeeper" role: a shop's seller. Fixed code (the shop form lists these users),
-- cannot be deleted, and has only the point-of-sale permission.
-- A role created earlier with this code becomes the built-in one.
INSERT INTO `roles` (`code`, `name_en`, `name_lo`, `portal`, `is_system`)
SELECT 'shopkeeper', 'Shopkeeper', 'ຄົນຂາຍຮ້ານ', 'admin', 1
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM `roles` WHERE `code` = 'shopkeeper');

UPDATE `roles` SET `is_system` = 1, `portal` = 'admin' WHERE `code` = 'shopkeeper';

DELETE `rp` FROM `role_permissions` `rp`
JOIN `roles` `r` ON `r`.`role_id` = `rp`.`role_id`
WHERE `r`.`code` = 'shopkeeper' AND `rp`.`permission` <> 'finance.pos';

INSERT IGNORE INTO `role_permissions` (`role_id`, `permission`)
SELECT `role_id`, 'finance.pos' FROM `roles` WHERE `code` = 'shopkeeper';
