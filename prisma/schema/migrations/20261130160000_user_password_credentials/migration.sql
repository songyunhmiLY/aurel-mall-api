-- 后台创建的空白用户的账号密码登录凭据。一个用户最多一条，账号全局唯一。
CREATE TABLE `user_password_credentials` (
    `id`            BIGINT       NOT NULL AUTO_INCREMENT,
    `user_id`       BIGINT       NOT NULL,
    `account`       VARCHAR(64)  NOT NULL,
    `password_hash` VARCHAR(255) NOT NULL,
    `created_at`    DATETIME(3)  NOT NULL,
    `updated_at`    DATETIME(3)  NOT NULL,
    PRIMARY KEY (`id`),
    UNIQUE INDEX `user_password_credentials_user_id_uq` (`user_id`),
    UNIQUE INDEX `user_password_credentials_account_uq` (`account`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
