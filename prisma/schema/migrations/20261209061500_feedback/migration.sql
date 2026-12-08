-- 用户问题反馈：游客可提交，后台查看后进入处理中，完成后记录处理人和备注。
CREATE TABLE `feedback` (
    `id`                   BIGINT       NOT NULL AUTO_INCREMENT,
    `user_id`              BIGINT       NULL,
    `content`              TEXT         NOT NULL,
    `contact`              VARCHAR(128) NULL,
    `status`               VARCHAR(16)  NOT NULL DEFAULT 'unread',
    `viewed_at`            DATETIME(3)  NULL,
    `viewed_by_admin_id`   BIGINT       NULL,
    `handled_at`           DATETIME(3)  NULL,
    `handled_by`           VARCHAR(50)  NULL,
    `handling_note`        VARCHAR(500) NULL,
    `created_at`           DATETIME(3)  NOT NULL,
    `updated_at`           DATETIME(3)  NOT NULL,
    PRIMARY KEY (`id`),
    INDEX `feedback_status_created_idx` (`status`, `created_at`),
    INDEX `feedback_user_idx` (`user_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
