-- H5 短信登录：手机号升级为全局唯一登录键。
-- 上线前已核对生产库无重复非空号码；MySQL 唯一索引允许多个 NULL。
ALTER TABLE `users`
    DROP INDEX `users_phone_idx`,
    ADD UNIQUE INDEX `users_phone_uq` (`phone`);
