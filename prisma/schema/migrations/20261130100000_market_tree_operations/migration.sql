-- 市场树管理操作审计：移动、摘除、手动入座各记一行，保留操作前快照便于追溯。
CREATE TABLE `market_tree_operations` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `op_type` VARCHAR(32) NOT NULL,
    `operator_admin_id` BIGINT NOT NULL,
    `source_user_id` BIGINT NOT NULL,
    `target_user_id` BIGINT NOT NULL,
    `subtree_size` INT NOT NULL,
    `snapshot` MEDIUMTEXT NOT NULL,
    `created_at` DATETIME(3) NOT NULL,
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
