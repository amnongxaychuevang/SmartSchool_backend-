-- Shop product categories: each shop names its own groups (was a fixed list).
-- CreateTable
CREATE TABLE `shop_product_categories` (
    `category_id` INTEGER NOT NULL AUTO_INCREMENT,
    `shop_id` INTEGER NOT NULL,
    `name_lo` VARCHAR(60) NOT NULL,
    `name_en` VARCHAR(60) NULL,
    `sort_order` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `shop_product_categories_shop_id_name_lo_key`(`shop_id`, `name_lo`),
    PRIMARY KEY (`category_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `shop_product_categories` ADD CONSTRAINT `shop_product_categories_shop_id_fkey` FOREIGN KEY (`shop_id`) REFERENCES `shops`(`shop_id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- Each shop gets a category for every fixed category its products used.
INSERT INTO `shop_product_categories` (`shop_id`, `name_lo`, `name_en`, `sort_order`)
SELECT DISTINCT `p`.`shop_id`,
  CASE `p`.`category` WHEN 'food' THEN 'ອາຫານ' WHEN 'drink' THEN 'ເຄື່ອງດື່ມ' WHEN 'snack' THEN 'ຂະໜົມ' WHEN 'stationery' THEN 'ເຄື່ອງຂຽນ' ELSE 'ອື່ນໆ' END,
  CASE `p`.`category` WHEN 'food' THEN 'Food' WHEN 'drink' THEN 'Drinks' WHEN 'snack' THEN 'Snacks' WHEN 'stationery' THEN 'Stationery' ELSE 'Other' END,
  CASE `p`.`category` WHEN 'food' THEN 1 WHEN 'drink' THEN 2 WHEN 'snack' THEN 3 WHEN 'stationery' THEN 4 ELSE 9 END
FROM `shop_products` `p`;

-- AlterTable: products point at their shop's category.
ALTER TABLE `shop_products` ADD COLUMN `category_id` INTEGER NULL;

UPDATE `shop_products` `p`
JOIN `shop_product_categories` `c`
  ON `c`.`shop_id` = `p`.`shop_id`
 AND `c`.`name_lo` = CASE `p`.`category` WHEN 'food' THEN 'ອາຫານ' WHEN 'drink' THEN 'ເຄື່ອງດື່ມ' WHEN 'snack' THEN 'ຂະໜົມ' WHEN 'stationery' THEN 'ເຄື່ອງຂຽນ' ELSE 'ອື່ນໆ' END
SET `p`.`category_id` = `c`.`category_id`;

ALTER TABLE `shop_products` DROP COLUMN `category`;

CREATE INDEX `shop_products_category_id_idx` ON `shop_products`(`category_id`);

ALTER TABLE `shop_products` ADD CONSTRAINT `shop_products_category_id_fkey` FOREIGN KEY (`category_id`) REFERENCES `shop_product_categories`(`category_id`) ON DELETE SET NULL ON UPDATE CASCADE;
