-- 记录用户最后一次登录的客户端 IP 与时间，两列均可空，历史账号不回填。
ALTER TABLE `users`
    ADD COLUMN `last_login_ip` VARCHAR(64) NULL AFTER `messages_read_at`,
    ADD COLUMN `last_login_at` DATETIME(3) NULL AFTER `last_login_ip`;
