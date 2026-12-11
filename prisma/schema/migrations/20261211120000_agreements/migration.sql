CREATE TABLE `agreements` (
    `id`         BIGINT       NOT NULL AUTO_INCREMENT,
    `kind`       VARCHAR(32)  NOT NULL,
    `platform`   VARCHAR(32)  NOT NULL,
    `title`      VARCHAR(200) NOT NULL,
    `body`       MEDIUMTEXT   NOT NULL,
    `created_at` DATETIME(3)  NOT NULL,
    `updated_at` DATETIME(3)  NOT NULL,
    PRIMARY KEY (`id`),
    UNIQUE KEY `agreements_kind_platform_uq` (`kind`, `platform`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

SET @terms_body = '<p>版本 1.0 · 2026 年 12 月。继续使用即表示接受本版本。</p><h3>1. 服务说明</h3><p>康链荟向注册用户提供商城浏览、下单与账户管理等服务。使用本服务即表示你已阅读并同意本说明。</p><h3>2. 账户</h3><p>注册须填写已有会员的邀请码。请妥善保管登录信息，不得将账户出借或转让给他人。</p><h3>3. 交易与支付</h3><p>下单、付款与售后等具体规则，以系统当时展示及平台已公布规则为准。请在提交订单前核对商品、金额与收货信息。</p><h3>4. 使用规范</h3><p>不得利用本服务从事违法或侵害他人合法权益的活动，不得干扰系统正常运行。</p>';
SET @privacy_body = '<p>版本 1.0 · 2026 年 12 月。本政策说明我们如何处理你的个人信息。</p><h3>1. 信息收集</h3><p>为提供注册登录、下单履约与客户服务，我们可能收集你主动填写的账号、收货与收款等信息，以及为完成交易所必要的订单记录。</p><h3>2. 信息使用</h3><p>上述信息用于身份核验、订单处理、客户服务及保障账户安全。我们不会向无关第三方出售你的个人信息。</p><h3>3. 信息保存与保护</h3><p>我们将采取合理的安全措施保护所收集的信息，并在为实现服务目的所必要的期限内保存。</p><h3>4. 你的权利</h3><p>如需查询、更正或与个人信息处理相关的其他请求，可通过「联系客服」与我们联系。</p>';

INSERT INTO `agreements` (`kind`, `platform`, `title`, `body`, `created_at`, `updated_at`) VALUES
('terms', 'default', '用户协议', @terms_body, '2026-12-11 12:00:00', '2026-12-11 12:00:00'),
('terms', 'h5', '用户协议', @terms_body, '2026-12-11 12:00:00', '2026-12-11 12:00:00'),
('terms', 'mp-weixin', '用户协议', @terms_body, '2026-12-11 12:00:00', '2026-12-11 12:00:00'),
('terms', 'app', '用户协议', @terms_body, '2026-12-11 12:00:00', '2026-12-11 12:00:00'),
('privacy', 'default', '隐私政策', @privacy_body, '2026-12-11 12:00:00', '2026-12-11 12:00:00'),
('privacy', 'h5', '隐私政策', @privacy_body, '2026-12-11 12:00:00', '2026-12-11 12:00:00'),
('privacy', 'mp-weixin', '隐私政策', @privacy_body, '2026-12-11 12:00:00', '2026-12-11 12:00:00'),
('privacy', 'app', '隐私政策', @privacy_body, '2026-12-11 12:00:00', '2026-12-11 12:00:00');
