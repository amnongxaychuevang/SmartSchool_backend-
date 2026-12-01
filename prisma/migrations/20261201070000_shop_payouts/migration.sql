-- Daily payouts from the school to each shop for its cashless takings.
-- CreateTable
CREATE TABLE `shop_payouts` (
    `payout_id` INTEGER NOT NULL AUTO_INCREMENT,
    `shop_id` INTEGER NOT NULL,
    `business_date` DATE NOT NULL,
    `sales_amount` DECIMAL(12, 2) NOT NULL,
    `amount` DECIMAL(12, 2) NOT NULL,
    `method` VARCHAR(20) NOT NULL,
    `reference_no` VARCHAR(80) NULL,
    `slip_url` VARCHAR(255) NULL,
    `note` VARCHAR(255) NULL,
    `paid_by` INTEGER NULL,
    `paid_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `shop_payouts_business_date_idx`(`business_date`),
    UNIQUE INDEX `shop_payouts_shop_id_business_date_key`(`shop_id`, `business_date`),
    PRIMARY KEY (`payout_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `shop_payouts` ADD CONSTRAINT `shop_payouts_shop_id_fkey` FOREIGN KEY (`shop_id`) REFERENCES `shops`(`shop_id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `shop_payouts` ADD CONSTRAINT `shop_payouts_paid_by_fkey` FOREIGN KEY (`paid_by`) REFERENCES `users`(`user_id`) ON DELETE SET NULL ON UPDATE CASCADE;
