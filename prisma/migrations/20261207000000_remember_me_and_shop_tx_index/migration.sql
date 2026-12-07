-- "Remember me" sign-in: false = session ends 12 hours after sign-in; existing tokens stay persistent.
-- AlterTable
ALTER TABLE `refresh_tokens` ADD COLUMN `persistent` BOOLEAN NOT NULL DEFAULT true;

-- Shop takings and payouts look up a shop's wallet transactions by date.
-- CreateIndex
CREATE INDEX `wallet_transactions_shop_id_created_at_idx` ON `wallet_transactions`(`shop_id`, `created_at`);
