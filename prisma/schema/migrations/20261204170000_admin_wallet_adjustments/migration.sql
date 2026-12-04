-- 后台调账单：运营手工调整用户积分/消费账户（可加可扣）。
-- 钱包流水以 biz_type=admin_adjust、biz_id=调账单号 关联；
-- 若涉及真实现金收付，另记一条现金流水（biz_type=wallet_adjust）。
CREATE TABLE `admin_wallet_adjustments` (
    `id`                BIGINT       NOT NULL AUTO_INCREMENT,
    `user_id`           BIGINT       NOT NULL,
    `wallet_type`       VARCHAR(32)  NOT NULL,
    `direction`         VARCHAR(16)  NOT NULL,
    `amount_fen`        BIGINT       NOT NULL,
    `remark`            VARCHAR(255) NOT NULL,
    `cash_direction`    VARCHAR(16)  NOT NULL DEFAULT 'none',
    `cash_amount_fen`   BIGINT       NOT NULL DEFAULT 0,
    `operator_admin_id` BIGINT       NOT NULL,
    `created_at`        DATETIME(3)  NOT NULL,
    PRIMARY KEY (`id`),
    INDEX `admin_wallet_adjustment_user_occurred_idx` (`user_id`, `created_at`),
    INDEX `admin_wallet_adjustment_cash_idx` (`cash_direction`, `created_at`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
