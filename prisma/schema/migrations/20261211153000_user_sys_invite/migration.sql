-- 用户维度「系统邀请」标记：直接邀请人的邀请码为 6 位全相同数字时置 1。
-- 新用户在 bindInviterInTx 建立邀请关系时固化；此处回填存量用户。
ALTER TABLE `users`
    ADD COLUMN `is_sys_invite` BOOLEAN NOT NULL DEFAULT false AFTER `seated`;

-- 存量回填：按邀请树里直接上级的邀请码判断。
UPDATE `users` u
    JOIN `invite_tree_nodes` n ON n.user_id = u.id
    JOIN `users` inviter ON inviter.id = n.parent_user_id
SET u.is_sys_invite = true
WHERE inviter.invite_code IN (
    '000000', '111111', '222222', '333333', '444444',
    '555555', '666666', '777777', '888888', '999999'
);
