-- 素材库：后台统一上传的图片/视频，供各处引用其网络地址。
-- provider=cos 走对象存储；provider=database 仅图片在未配置 COS 时回退。
CREATE TABLE `media_assets` (
    `id`                BIGINT       NOT NULL AUTO_INCREMENT,
    `kind`              VARCHAR(16)  NOT NULL,
    `mime`              VARCHAR(64)  NOT NULL,
    `size_bytes`        BIGINT       NOT NULL,
    `url`               VARCHAR(1024) NOT NULL,
    `provider`          VARCHAR(16)  NOT NULL,
    `ref`               VARCHAR(512) NOT NULL,
    `original_name`     VARCHAR(255) NOT NULL,
    `uploader_admin_id` BIGINT       NOT NULL,
    `created_at`        DATETIME(3)  NOT NULL,
    PRIMARY KEY (`id`),
    INDEX `media_assets_kind_created_idx` (`kind`, `created_at`),
    INDEX `media_assets_uploader_idx` (`uploader_admin_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
