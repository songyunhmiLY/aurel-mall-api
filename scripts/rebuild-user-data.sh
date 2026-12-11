#!/usr/bin/env bash
#
# ══════════════════════════════════════════════════════════════════════════════
#  用户数据全量清理 + 初始用户树重建脚本（直接操作 MySQL）
# ══════════════════════════════════════════════════════════════════════════════
#
#  用途：清空所有会员及其全部关联记录，然后把 users 自增 ID 归 1，
#        重建 18 个系统账户构成的初始邀请树 / 市场树。
#
#  安全：执行前必须手工输入咒语（默认 godIScomming，区分大小写）；
#        默认先用 mysqldump 全量备份，备份失败即中止。
#
#  用法（可在任意目录执行，脚本会自动定位仓库根目录）：
#    cd /data/aurel-mall/src/aurel-mall-api
#    bash scripts/rebuild-user-data.sh
#
#  连接方式（按优先级自动选择，无需手工改脚本）：
#    1) 显式设置 MYSQL_CMD / MYSQLDUMP_CMD 时使用自定义命令；
#    2) 检测到仓库根目录有 docker-compose.yml 且 docker compose 可用时，
#       自动走 `docker compose exec -T mysql`，密码与库名取容器内的
#       MYSQL_ROOT_PASSWORD / MYSQL_DATABASE（服务器无 mysql 客户端时走此路）；
#    3) 以上都不可用时，用宿主机 mysql 客户端 + 下方 DB_* 环境变量连接。
#
#  连接参数（仅第 3 种方式需要，均有默认值）：
#    DB_HOST=127.0.0.1  DB_PORT=3306  DB_USER=root
#    DB_PASS=root_dev_password  DB_NAME=aurel_mall
#    SKIP_BACKUP=1          跳过备份（不推荐）
#    BACKUP_FILE=xxx.sql    指定备份文件路径（默认存仓库根目录）
#
#  ─────────────────────────────────────────────────────────────────────────────
#  会被【清理】的表（用户及其全部关联记录，共 49 张）
#
#   身份/用户核心：users, user_identities, user_kyc, user_password_credentials,
#                  user_addresses, user_messages, user_payment_passwords,
#                  user_bank_accounts, user_positions
#   两棵树：       invite_tree_nodes, market_tree_nodes,
#                  market_tree_open_slots, market_tree_operations
#   钱包/资金：    wallet_accounts, wallet_holds, wallet_ledger_entries,
#                  consumption_transfers, withdrawal_applications,
#                  withdrawal_settlements, admin_wallet_adjustments,
#                  cash_ledger_entries
#   订单/报单：    orders, order_items, payments, settlement_compensations,
#                  order_refunds, startup_sub_orders, filings,
#                  filing_settlements, filing_daily_checks
#   奖励/分红：    reward_ledger_entries, position_dividend_periods,
#                  position_dividend_exclusions, position_dividend_records,
#                  red_packet_signups, red_packet_payouts, red_packet_claims,
#                  red_packet_daily_accruals
#   身份权益：     cofounder_enrollments, cofounder_activations,
#                  cofounder_accruals, cofounder_payout_batches,
#                  cofounder_payouts, cofounder_schedule_slots,
#                  studio_enrollments, studio_accruals,
#                  ops_team_enrollments, ops_team_accruals
#   客服：         feedback
#
#  会被【原位重置】的全局单行表（删行会导致应用报错，故只改值）：
#    filing_counters.last_sequence = 0
#    cofounder_pools.balance_fen   = 0
#    ops_team_seats.enrollment_id  = NULL
#
#  【不受影响】的表（商品/分类/内容/配置/管理员，共 19 张，一行都不动）：
#    products, product_skus, product_images, sku_stocks, mall_categories,
#    banners, articles, tickers, faq, agreements, cms_images, media_assets,
#    admin_users, admin_settings, market_threshold_revisions,
#    positions, withdrawal_display_sources, red_packet_pool_overrides,
#    red_packet_rounds
#  ─────────────────────────────────────────────────────────────────────────────
# ══════════════════════════════════════════════════════════════════════════════

set -euo pipefail

SPELL='godIScomming'

DB_HOST="${DB_HOST:-127.0.0.1}"
DB_PORT="${DB_PORT:-3306}"
DB_USER="${DB_USER:-root}"
DB_PASS="${DB_PASS:-root_dev_password}"
DB_NAME="${DB_NAME:-aurel_mall}"

# 脚本可能从任意目录调用；统一按仓库根目录解析 compose 文件与默认备份路径。
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
COMPOSE_FILE="$REPO_ROOT/docker-compose.yml"

compose_ready() {
  [[ -f "$COMPOSE_FILE" ]] && command -v docker >/dev/null 2>&1 && \
    docker compose -f "$COMPOSE_FILE" --project-directory "$REPO_ROOT" version >/dev/null 2>&1
}

SQL_MODE=''
detect_sql_mode() {
  if [[ -n "${MYSQL_CMD:-}" ]]; then
    SQL_MODE='custom'
  elif compose_ready; then
    SQL_MODE='compose'
  elif command -v mysql >/dev/null 2>&1; then
    SQL_MODE='local'
  else
    echo "错误：找不到 mysql 客户端，且 docker compose 不可用。请安装 mysql 客户端或设置 MYSQL_CMD/MYSQLDUMP_CMD。" >&2
    exit 1
  fi
}
detect_sql_mode

run_sql() {
  local sql="$1"
  case "$SQL_MODE" in
    custom)
      printf '%s\n' "$sql" | eval "$MYSQL_CMD"
      ;;
    compose)
      # 容器内已注入 MYSQL_ROOT_PASSWORD / MYSQL_DATABASE（来自仓库 .env）。
      printf '%s\n' "$sql" | docker compose -f "$COMPOSE_FILE" --project-directory "$REPO_ROOT" \
        exec -T mysql sh -c \
        'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql -uroot --database="${MYSQL_DATABASE:-aurel_mall}" --default-character-set=utf8mb4 --batch'
      ;;
    local)
      printf '%s\n' "$sql" | MYSQL_PWD="$DB_PASS" \
        mysql --host="$DB_HOST" --port="$DB_PORT" --user="$DB_USER" \
              --database="$DB_NAME" --default-character-set=utf8mb4 --batch
      ;;
  esac
}

run_dump() {
  local out="$1"
  case "$SQL_MODE" in
    custom)
      if [[ -n "${MYSQLDUMP_CMD:-}" ]]; then
        eval "$MYSQLDUMP_CMD" > "$out"
      else
        echo "错误：设置了 MYSQL_CMD 但未设置 MYSQLDUMP_CMD，无法确定备份命令。" >&2
        exit 1
      fi
      ;;
    compose)
      docker compose -f "$COMPOSE_FILE" --project-directory "$REPO_ROOT" \
        exec -T mysql sh -c \
        'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysqldump -uroot --single-transaction --routines --triggers --hex-blob "${MYSQL_DATABASE:-aurel_mall}"' \
        > "$out"
      ;;
    local)
      MYSQL_PWD="$DB_PASS" mysqldump \
        --host="$DB_HOST" --port="$DB_PORT" --user="$DB_USER" \
        --single-transaction --routines --triggers --hex-blob \
        "$DB_NAME" > "$out"
      ;;
  esac
}

case "$SQL_MODE" in
  compose) CONNECTION="docker compose 容器 mysql（密码/库名取容器内环境变量）" ;;
  custom)  CONNECTION="自定义 MYSQL_CMD" ;;
  local)   CONNECTION="$DB_HOST:$DB_PORT/$DB_NAME（宿主机 mysql 客户端）" ;;
esac
echo "╔══════════════════════════════════════════════════════════════╗"
echo "║  警告：此操作将删除【所有用户】及其全部关联记录，不可撤销！  ║"
echo "║  连接方式：$CONNECTION                                      ║"
echo "║  商品、分类、内容活动、配置、管理员账号不会被动。            ║"
echo "╚══════════════════════════════════════════════════════════════╝"
echo

# ── 咒语确认 ────────────────────────────────────────────────────────────────
read -r -s -p "请输入确认咒语（区分大小写）后按回车：" ANSWER
echo
if [[ "$ANSWER" != "$SPELL" ]]; then
  echo "咒语不正确，已中止。数据库未做任何改动。"
  exit 1
fi
echo "咒语正确，开始执行。"

# ── 备份 ────────────────────────────────────────────────────────────────────
if [[ "${SKIP_BACKUP:-0}" != "1" ]]; then
  BACKUP_FILE="${BACKUP_FILE:-$REPO_ROOT/backup_before_user_rebuild_$(date +%Y%m%d_%H%M%S).sql}"
  echo "正在备份到 $BACKUP_FILE ..."
  run_dump "$BACKUP_FILE"
  if [[ ! -s "$BACKUP_FILE" ]]; then
    echo "备份文件为空，已中止。"
    exit 1
  fi
  echo "备份完成：$BACKUP_FILE ($(wc -c < "$BACKUP_FILE") bytes)"
else
  echo "警告：已按要求跳过备份。"
fi

# ── 1. 清理用户相关数据 ─────────────────────────────────────────────────────
echo "正在清理用户相关记录 ..."
run_sql "$(cat <<'SQL'
SET @OLD_FK = @@SESSION.FOREIGN_KEY_CHECKS;
SET SESSION FOREIGN_KEY_CHECKS = 0;

DELETE FROM user_messages;
DELETE FROM user_addresses;
DELETE FROM user_kyc;
DELETE FROM user_password_credentials;
DELETE FROM user_payment_passwords;
DELETE FROM user_bank_accounts;
DELETE FROM user_positions;
DELETE FROM user_identities;
DELETE FROM feedback;

DELETE FROM market_tree_operations;
DELETE FROM market_tree_open_slots;
DELETE FROM market_tree_nodes;
DELETE FROM invite_tree_nodes;

DELETE FROM admin_wallet_adjustments;
DELETE FROM withdrawal_settlements;
DELETE FROM withdrawal_applications;
DELETE FROM wallet_ledger_entries;
DELETE FROM wallet_holds;
DELETE FROM consumption_transfers;
DELETE FROM wallet_accounts;
DELETE FROM cash_ledger_entries;

DELETE FROM order_refunds;
DELETE FROM settlement_compensations;
DELETE FROM order_items;
DELETE FROM payments;
DELETE FROM orders;
DELETE FROM filing_settlements;
DELETE FROM filings;
DELETE FROM startup_sub_orders;
DELETE FROM filing_daily_checks;

DELETE FROM position_dividend_records;
DELETE FROM position_dividend_exclusions;
DELETE FROM position_dividend_periods;
DELETE FROM reward_ledger_entries;
DELETE FROM red_packet_claims;
DELETE FROM red_packet_payouts;
DELETE FROM red_packet_signups;
DELETE FROM red_packet_daily_accruals;

DELETE FROM cofounder_payouts;
DELETE FROM cofounder_payout_batches;
DELETE FROM cofounder_accruals;
DELETE FROM cofounder_activations;
DELETE FROM cofounder_enrollments;
DELETE FROM cofounder_schedule_slots;
DELETE FROM studio_accruals;
DELETE FROM studio_enrollments;
DELETE FROM ops_team_accruals;
DELETE FROM ops_team_enrollments;

DELETE FROM users;

-- 全局单行表原位重置（不删行，应用依赖其存在）
INSERT INTO filing_counters (id, slot, last_sequence, updated_at)
  VALUES (1, 1, 0, NOW(3))
  ON DUPLICATE KEY UPDATE last_sequence = 0, updated_at = NOW(3);
INSERT INTO cofounder_pools (id, slot, balance_fen, updated_at)
  VALUES (1, 1, 0, NOW(3))
  ON DUPLICATE KEY UPDATE balance_fen = 0, updated_at = NOW(3);
INSERT INTO ops_team_seats (id, slot, enrollment_id, updated_at)
  VALUES (1, 1, NULL, NOW(3))
  ON DUPLICATE KEY UPDATE enrollment_id = NULL, updated_at = NOW(3);

-- 自增 ID 归 1
ALTER TABLE users                 AUTO_INCREMENT = 1;
ALTER TABLE invite_tree_nodes     AUTO_INCREMENT = 1;
ALTER TABLE market_tree_nodes     AUTO_INCREMENT = 1;
ALTER TABLE market_tree_open_slots AUTO_INCREMENT = 1;
ALTER TABLE wallet_accounts       AUTO_INCREMENT = 1;

SET SESSION FOREIGN_KEY_CHECKS = @OLD_FK;
SQL
)"

# ── 2. 重建初始用户树 ───────────────────────────────────────────────────────
echo "正在重建初始用户树 ..."
run_sql "$(cat <<'SQL'
SET @now = NOW(3);

-- 18 个系统账户。9 个系统码用户邀请人均为根；8 个自由码账户按确认挂在根下。
-- 昵称规则：系统-邀请码（根账户固定为「系统根账户」）。
-- is_sys_invite：直接邀请人为根（000000 属系统码），故除根外全部为 1。
INSERT INTO users
  (id, status, nickname, avatar_url, phone, invite_code,
   member, seated, is_sys_invite, messages_read_at,
   last_login_ip, last_login_at, created_at, updated_at)
VALUES
  (1,  'active', '系统根账户',    NULL, NULL, '000000', 1, 1, 0, NULL, NULL, NULL, @now, @now),
  (2,  'active', '系统-111111',   NULL, NULL, '111111', 1, 1, 1, NULL, NULL, NULL, @now, @now),
  (3,  'active', '系统-222222',   NULL, NULL, '222222', 1, 1, 1, NULL, NULL, NULL, @now, @now),
  (4,  'active', '系统-333333',   NULL, NULL, '333333', 1, 1, 1, NULL, NULL, NULL, @now, @now),
  (5,  'active', '系统-444444',   NULL, NULL, '444444', 1, 1, 1, NULL, NULL, NULL, @now, @now),
  (6,  'active', '系统-555555',   NULL, NULL, '555555', 1, 1, 1, NULL, NULL, NULL, @now, @now),
  (7,  'active', '系统-666666',   NULL, NULL, '666666', 1, 1, 1, NULL, NULL, NULL, @now, @now),
  (8,  'active', '系统-777777',   NULL, NULL, '777777', 1, 1, 1, NULL, NULL, NULL, @now, @now),
  (9,  'active', '系统-888888',   NULL, NULL, '888888', 1, 1, 1, NULL, NULL, NULL, @now, @now),
  (10, 'active', '系统-999999',   NULL, NULL, '999999', 1, 1, 1, NULL, NULL, NULL, @now, @now),
  (11, 'active', '系统-100001',   NULL, NULL, '100001', 1, 1, 1, NULL, NULL, NULL, @now, @now),
  (12, 'active', '系统-100002',   NULL, NULL, '100002', 1, 1, 1, NULL, NULL, NULL, @now, @now),
  (13, 'active', '系统-100003',   NULL, NULL, '100003', 1, 1, 1, NULL, NULL, NULL, @now, @now),
  (14, 'active', '系统-200001',   NULL, NULL, '200001', 1, 1, 1, NULL, NULL, NULL, @now, @now),
  (15, 'active', '系统-200002',   NULL, NULL, '200002', 1, 1, 1, NULL, NULL, NULL, @now, @now),
  (16, 'active', '系统-200003',   NULL, NULL, '200003', 1, 1, 1, NULL, NULL, NULL, @now, @now),
  (17, 'active', '系统-300001',   NULL, NULL, '300001', 1, 1, 1, NULL, NULL, NULL, @now, @now),
  (18, 'active', '系统-300002',   NULL, NULL, '300002', 1, 1, 1, NULL, NULL, NULL, @now, @now);

-- 根账户身份：保留 system_root，避免应用启动时再建一个根。
INSERT INTO user_identities (user_id, provider, identifier, union_id, created_at)
  VALUES (1, 'system_root', 'root', NULL, @now);

-- 三个钱包账户全部建好，余额为 0。
INSERT INTO wallet_accounts (user_id, wallet_type, balance_fen, frozen_fen, updated_at)
SELECT u.id, t.wallet_type, 0, 0, @now
FROM users u
CROSS JOIN (
  SELECT 'consumption' AS wallet_type
  UNION ALL SELECT 'points'
  UNION ALL SELECT 'withdrawable'
) AS t;

-- 邀请树：根为唯一父节点，其余 17 个 depth=1、path=/1/{id}/。
INSERT INTO invite_tree_nodes (user_id, parent_user_id, depth, path, joined_at)
SELECT id,
       CASE WHEN id = 1 THEN NULL ELSE 1 END,
       CASE WHEN id = 1 THEN 0 ELSE 1 END,
       CASE WHEN id = 1 THEN '/1/' ELSE CONCAT('/1/', id, '/') END,
       @now
FROM users;

-- 市场树：严格三三制槽位，与邀请树相互独立。
INSERT INTO market_tree_nodes
  (user_id, parent_user_id, slot, child_count, depth, path, placed_at)
VALUES
  (1,  NULL, NULL, 3, 0, '/1/',                       @now),  -- 000000 根
  (2,  1, 1, 3, 1, '/1/2/',                          @now),  -- 111111
  (3,  1, 2, 3, 1, '/1/3/',                          @now),  -- 222222
  (4,  1, 3, 3, 1, '/1/4/',                          @now),  -- 333333
  (11, 2, 1, 0, 2, '/1/2/11/',                       @now),  -- 100001 自由码
  (12, 2, 2, 0, 2, '/1/2/12/',                       @now),  -- 100002 自由码
  (13, 2, 3, 0, 2, '/1/2/13/',                       @now),  -- 100003 自由码
  (14, 3, 1, 0, 2, '/1/3/14/',                       @now),  -- 200001 自由码
  (15, 3, 2, 0, 2, '/1/3/15/',                       @now),  -- 200002 自由码
  (16, 3, 3, 0, 2, '/1/3/16/',                       @now),  -- 200003 自由码
  (17, 4, 1, 0, 2, '/1/4/17/',                       @now),  -- 300001 自由码
  (18, 4, 2, 0, 2, '/1/4/18/',                       @now),  -- 300002 自由码
  (5,  4, 3, 3, 2, '/1/4/5/',                        @now),  -- 444444
  (6,  5, 1, 1, 3, '/1/4/5/6/',                      @now),  -- 555555
  (7,  5, 2, 0, 3, '/1/4/5/7/',                      @now),  -- 666666
  (8,  5, 3, 1, 3, '/1/4/5/8/',                      @now),  -- 777777
  (9,  6, 1, 0, 4, '/1/4/5/6/9/',                    @now),  -- 888888
  (10, 8, 1, 0, 4, '/1/4/5/8/10/',                   @now);  -- 999999

-- 空闲槽位表：复用应用 rebuildOpenSlots 的同一条 SQL，保证自洽。
INSERT INTO market_tree_open_slots
  (parent_user_id, slot, parent_depth, parent_path, open_count)
SELECT node.user_id, pos.slot, node.depth, node.path, 3 - node.child_count
FROM market_tree_nodes AS node
JOIN (SELECT 1 AS slot UNION ALL SELECT 2 UNION ALL SELECT 3) AS pos
  ON pos.slot > node.child_count;
SQL
)"

# ── 3. 校验 ─────────────────────────────────────────────────────────────────
echo "校验结果："
run_sql "$(cat <<'SQL'
SELECT 'users' AS 项目, COUNT(*) AS 数量 FROM users
UNION ALL SELECT 'invite_tree_nodes', COUNT(*) FROM invite_tree_nodes
UNION ALL SELECT 'market_tree_nodes', COUNT(*) FROM market_tree_nodes
UNION ALL SELECT 'market_tree_open_slots', COUNT(*) FROM market_tree_open_slots
UNION ALL SELECT 'wallet_accounts', COUNT(*) FROM wallet_accounts
UNION ALL SELECT 'products(应保持原值)', COUNT(*) FROM products
UNION ALL SELECT 'admin_users(应保持原值)', COUNT(*) FROM admin_users;

SELECT u.id, u.invite_code, u.nickname,
       i.parent_user_id AS invite_parent,
       m.parent_user_id AS market_parent, m.slot, m.depth
FROM users u
JOIN invite_tree_nodes i ON i.user_id = u.id
JOIN market_tree_nodes m ON m.user_id = u.id
ORDER BY u.id;
SQL
)"

echo "完成。"
