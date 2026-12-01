-- Shop products for the point of sale, and the line items of each purchase.
-- CreateTable
CREATE TABLE `shop_products` (
    `product_id` INTEGER NOT NULL AUTO_INCREMENT,
    `shop_id` INTEGER NOT NULL,
    `name_lo` VARCHAR(100) NOT NULL,
    `name_en` VARCHAR(100) NULL,
    `category` VARCHAR(20) NOT NULL DEFAULT 'other',
    `price` DECIMAL(10, 2) NOT NULL,
    `photo_url` VARCHAR(255) NULL,
    `is_available` BOOLEAN NOT NULL DEFAULT true,
    `sort_order` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `shop_products_shop_id_is_available_idx`(`shop_id`, `is_available`),
    PRIMARY KEY (`product_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `wallet_transaction_items` (
    `item_id` INTEGER NOT NULL AUTO_INCREMENT,
    `transaction_id` INTEGER NOT NULL,
    `product_id` INTEGER NULL,
    `name_lo` VARCHAR(100) NOT NULL,
    `name_en` VARCHAR(100) NULL,
    `unit_price` DECIMAL(10, 2) NOT NULL,
    `quantity` INTEGER NOT NULL,
    `line_total` DECIMAL(10, 2) NOT NULL,

    INDEX `wallet_transaction_items_transaction_id_idx`(`transaction_id`),
    INDEX `wallet_transaction_items_product_id_idx`(`product_id`),
    PRIMARY KEY (`item_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `shop_products` ADD CONSTRAINT `shop_products_shop_id_fkey` FOREIGN KEY (`shop_id`) REFERENCES `shops`(`shop_id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `wallet_transaction_items` ADD CONSTRAINT `wallet_transaction_items_transaction_id_fkey` FOREIGN KEY (`transaction_id`) REFERENCES `wallet_transactions`(`transaction_id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `wallet_transaction_items` ADD CONSTRAINT `wallet_transaction_items_product_id_fkey` FOREIGN KEY (`product_id`) REFERENCES `shop_products`(`product_id`) ON DELETE SET NULL ON UPDATE CASCADE;
