-- Shop sellers: a user bound to one shop sells only for that shop at the point of sale.
-- AlterTable
ALTER TABLE `users` ADD COLUMN `pos_shop_id` INTEGER NULL;

-- CreateIndex
CREATE INDEX `users_pos_shop_id_idx` ON `users`(`pos_shop_id`);

-- AddForeignKey
ALTER TABLE `users` ADD CONSTRAINT `users_pos_shop_id_fkey` FOREIGN KEY (`pos_shop_id`) REFERENCES `shops`(`shop_id`) ON DELETE SET NULL ON UPDATE CASCADE;
