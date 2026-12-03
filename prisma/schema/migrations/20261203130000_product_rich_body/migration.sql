-- 商品详情升级为富文本正文，容量对齐资讯正文（MEDIUMTEXT）。
ALTER TABLE `products` MODIFY `body` MEDIUMTEXT NULL;
