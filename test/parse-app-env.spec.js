"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const dotenv_1 = require("dotenv");
const app_env_1 = require("../src/config/app-env");
const locked_runtime_1 = require("../src/config/locked-runtime");
const example = (0, dotenv_1.parse)((0, node_fs_1.readFileSync)((0, node_path_1.join)(__dirname, '..', '.env.example')));
const compose = (0, node_fs_1.readFileSync)((0, node_path_1.join)(__dirname, '..', 'docker-compose.yml'), 'utf8');
const longSecret = 'test-only-secret-0123456789abcdefghij';
describe('locked runtime config', () => {
    it('parses the documented example and freezes it', () => {
        const env = (0, app_env_1.parseAppEnv)(example);
        expect(env.allowClockOverride).toBe(false);
        expect(env.allowPreviewAuth).toBe(false);
        expect(env.wechatMiniAppId).toBeNull();
        expect(env.wechatMiniAppSecret).toBeNull();
        expect(env.adminBootstrapUsername).toBeNull();
        expect(env.adminBootstrapPassword).toBeNull();
        expect(env.wechatPayNotifyUrl).toBeNull();
        expect(env.port).toBe(3000);
        expect(env.marketingManagerMarketThresholdDefault).toBe('2000000');
        expect(env.locked.startupZoneUnitPriceFen).toBe(100_000);
        expect(env.locked.filingWithdrawalRatioBps).toBe(2000);
        expect(env.locked.filingDailyCheckTime).toBe('00:01');
        expect(env.locked.startupSalesRatioBps).toBe(500);
        expect(env.locked.startupPointRatioBps).toBe(200);
        expect(env.locked.startupAwardSplit).toEqual({
            withdrawableBps: 8500,
            pointsBps: 500,
            consumptionBps: 1000,
        });
        expect(env.locked.mallAwardSplit).toEqual({
            withdrawableBps: 8500,
            pointsBps: 1000,
            consumptionBps: 500,
        });
        expect(env.locked.redPacketDailyAccrualBps).toBe(300);
        expect(env.locked.redPacketRoundPayThresholdFen).toBe(500_000);
        expect(env.locked.redPacketRoundClaimCapFen).toBe(800_000);
        expect(env.locked.cofounderDividendRatioBps).toBe(200);
        expect(env.locked.cofounderStartupDividendRatioBps).toBe(200);
        expect(env.locked.cofounderMallDividendRatioBps).toBe(200);
        expect(env.locked.studioStartupSubsidyRatioBps).toBe(200);
        expect(env.locked.studioMallSubsidyRatioBps).toBe(200);
        expect(env.locked.opsTeamStartupDividendRatioBps).toBe(500);
        expect(env.locked.opsTeamMallDividendRatioBps).toBe(700);
        expect(env.locked).not.toHaveProperty('operationsTeamDividendRatioBps');
        expect(env.locked).not.toHaveProperty('opsTeamDividendRatioBps');
        expect(env.locked.positionDividendPools.map((tier) => tier.positionCode)).toEqual([
            'marketing_manager',
            'senior_manager',
            'director',
            'senior_director',
            'chief',
        ]);
        expect(Object.isFrozen(env.locked)).toBe(true);
        expect(Object.isFrozen(env.locked.startupAwardSplit)).toBe(true);
        expect(() => {
            env.locked.startupZoneUnitPriceFen = 1;
        }).toThrow(TypeError);
        expect(env.locked).not.toHaveProperty('marketingManagerMarketThresholdDefault');
    });
    it('requires every locked key in the example and in compose', () => {
        for (const key of locked_runtime_1.LOCKED_RUNTIME_ENV_KEYS) {
            expect(example[key]).toBeTruthy();
            expect(compose).toContain(key);
            const broken = { ...example };
            delete broken[key];
            expect(() => (0, app_env_1.parseAppEnv)(broken)).toThrow(key);
        }
    });
    it('rejects preview auth values other than true or false', () => {
        expect(() => (0, app_env_1.parseAppEnv)({ ...example, ALLOW_PREVIEW_AUTH: 'yes' })).toThrow(/ALLOW_PREVIEW_AUTH/);
        expect((0, app_env_1.parseAppEnv)({ ...example, ALLOW_PREVIEW_AUTH: 'true' }).allowPreviewAuth).toBe(true);
    });
    it('defaults the simulation switch to off and forbids it in production', () => {
        expect((0, app_env_1.parseAppEnv)(example).simulationEnabled).toBe(false);
        expect((0, app_env_1.parseAppEnv)({ ...example, SIMULATION_ENABLED: 'true', NODE_ENV: 'development' })
            .simulationEnabled).toBe(true);
        expect((0, app_env_1.parseAppEnv)({
            ...example,
            NODE_ENV: 'staging',
            SIMULATION_ENABLED: 'true',
            JWT_ADMIN_SECRET: longSecret,
            MINI_PROGRAM_TOKEN_SECRET: longSecret,
        }).simulationEnabled).toBe(true);
        expect(() => (0, app_env_1.parseAppEnv)({ ...example, SIMULATION_ENABLED: 'true', NODE_ENV: 'production' })).toThrow(/SIMULATION_ENABLED/);
    });
    it('reads the unpaid order timeout with a 15 minute default', () => {
        expect((0, app_env_1.parseAppEnv)(example).orderPaymentTimeoutMinutes).toBe(15);
        expect((0, app_env_1.parseAppEnv)({ ...example, ORDER_PAYMENT_TIMEOUT_MINUTES: '30' }).orderPaymentTimeoutMinutes).toBe(30);
        expect((0, app_env_1.parseAppEnv)({ ...example, ORDER_PAYMENT_TIMEOUT_MINUTES: '0' }).orderPaymentTimeoutMinutes).toBe(0);
        expect(() => (0, app_env_1.parseAppEnv)({ ...example, ORDER_PAYMENT_TIMEOUT_MINUTES: '15m' })).toThrow(/ORDER_PAYMENT_TIMEOUT_MINUTES/);
        expect(() => (0, app_env_1.parseAppEnv)({ ...example, ORDER_PAYMENT_TIMEOUT_MINUTES: '1441' })).toThrow(/ORDER_PAYMENT_TIMEOUT_MINUTES/);
    });
    it('parses the startup point layer gates with defaults and overrides', () => {
        const env = (0, app_env_1.parseAppEnv)(example);
        expect(env.locked.startupPointMidGate).toEqual({
            minSubOrders: 3,
            totalUnits: 3,
            minInvites: 3,
        });
        expect(env.locked.startupPointHighGate).toEqual({
            minSubOrders: 5,
            totalUnits: 5,
            minInvites: 3,
        });
        const overridden = (0, app_env_1.parseAppEnv)({
            ...example,
            STARTUP_POINT_MID_GATE: '2:2:2',
            STARTUP_POINT_HIGH_GATE: '6:4:2',
        });
        expect(overridden.locked.startupPointMidGate).toEqual({
            minSubOrders: 2,
            totalUnits: 2,
            minInvites: 2,
        });
        expect(overridden.locked.startupPointHighGate).toEqual({
            minSubOrders: 6,
            totalUnits: 4,
            minInvites: 2,
        });
        const blank = (0, app_env_1.parseAppEnv)({ ...example, STARTUP_POINT_MID_GATE: ' ' });
        expect(blank.locked.startupPointMidGate).toEqual({
            minSubOrders: 3,
            totalUnits: 3,
            minInvites: 3,
        });
        expect(() => (0, app_env_1.parseAppEnv)({ ...example, STARTUP_POINT_HIGH_GATE: '5:5' })).toThrow(/STARTUP_POINT_HIGH_GATE/);
        expect(() => (0, app_env_1.parseAppEnv)({ ...example, STARTUP_POINT_HIGH_GATE: '5:5:x' })).toThrow(/STARTUP_POINT_HIGH_GATE/);
    });
    it('rejects a wallet split that does not add up to 10000', () => {
        expect(() => (0, app_env_1.parseAppEnv)({ ...example, STARTUP_AWARD_WITHDRAWABLE_BPS: '2000' })).toThrow(/STARTUP_AWARD/);
    });
    it('rejects a filing check time that is not HH:mm', () => {
        expect(() => (0, app_env_1.parseAppEnv)({ ...example, FILING_DAILY_CHECK_TIME: '24:00' })).toThrow(/FILING_DAILY_CHECK_TIME/);
    });
    it('treats admin bootstrap and the wechat notify url as optional', () => {
        expect(() => (0, app_env_1.parseAppEnv)({ ...example, ADMIN_BOOTSTRAP_USERNAME: 'root', ADMIN_BOOTSTRAP_PASSWORD: '' })).toThrow(/同时/);
        expect(() => (0, app_env_1.parseAppEnv)({
            ...example,
            ADMIN_BOOTSTRAP_USERNAME: 'root',
            ADMIN_BOOTSTRAP_PASSWORD: 'short',
        })).toThrow(/8 到 128/);
        const bootstrapped = (0, app_env_1.parseAppEnv)({
            ...example,
            ADMIN_BOOTSTRAP_USERNAME: 'root',
            ADMIN_BOOTSTRAP_PASSWORD: 'bootstrap-pass',
            ADMIN_BOOTSTRAP_DISPLAY_NAME: '平台',
            WECHAT_PAY_NOTIFY_URL: 'http://127.0.0.1:3000/api/v1/payments/wechat/notify',
        });
        expect(bootstrapped.adminBootstrapUsername).toBe('root');
        expect(bootstrapped.adminBootstrapDisplayName).toBe('平台');
        expect(bootstrapped.wechatPayNotifyUrl).toBe('http://127.0.0.1:3000/api/v1/payments/wechat/notify');
        expect(() => (0, app_env_1.parseAppEnv)({ ...example, WECHAT_PAY_NOTIFY_URL: 'ftp://files.example.com/hook' })).toThrow(/WECHAT_PAY_NOTIFY_URL/);
    });
    it('lets the two cofounder rates override the shared fallback', () => {
        const overridden = (0, app_env_1.parseAppEnv)({
            ...example,
            COFOUNDER_STARTUP_DIVIDEND_RATIO_BPS: '250',
            COFOUNDER_MALL_DIVIDEND_RATIO_BPS: '150',
        });
        expect(overridden.locked.cofounderDividendRatioBps).toBe(200);
        expect(overridden.locked.cofounderStartupDividendRatioBps).toBe(250);
        expect(overridden.locked.cofounderMallDividendRatioBps).toBe(150);
        const blank = (0, app_env_1.parseAppEnv)({
            ...example,
            COFOUNDER_STARTUP_DIVIDEND_RATIO_BPS: ' ',
            COFOUNDER_MALL_DIVIDEND_RATIO_BPS: '',
        });
        expect(blank.locked.cofounderStartupDividendRatioBps).toBe(200);
        expect(blank.locked.cofounderMallDividendRatioBps).toBe(200);
    });
    it('keeps the two ops-team dividend rates independent of the old placeholder', () => {
        const overridden = (0, app_env_1.parseAppEnv)({
            ...example,
            OPS_TEAM_STARTUP_DIVIDEND_RATIO_BPS: '500',
            OPS_TEAM_MALL_DIVIDEND_RATIO_BPS: '700',
            OPS_TEAM_DIVIDEND_RATIO_BPS: '1000',
            OPERATIONS_TEAM_DIVIDEND_RATIO_BPS: '1000',
        });
        expect(overridden.locked.opsTeamStartupDividendRatioBps).toBe(500);
        expect(overridden.locked.opsTeamMallDividendRatioBps).toBe(700);
        expect(overridden.locked).not.toHaveProperty('operationsTeamDividendRatioBps');
        const staleOnly = { ...example };
        delete staleOnly.OPS_TEAM_STARTUP_DIVIDEND_RATIO_BPS;
        delete staleOnly.OPS_TEAM_MALL_DIVIDEND_RATIO_BPS;
        staleOnly.OPS_TEAM_DIVIDEND_RATIO_BPS = '1000';
        staleOnly.OPERATIONS_TEAM_DIVIDEND_RATIO_BPS = '1000';
        expect(() => (0, app_env_1.parseAppEnv)(staleOnly)).toThrow(/OPS_TEAM_STARTUP_DIVIDEND_RATIO_BPS/);
    });
    it('keeps the two studio subsidy rates independent', () => {
        const overridden = (0, app_env_1.parseAppEnv)({
            ...example,
            STUDIO_STARTUP_SUBSIDY_RATIO_BPS: '250',
            STUDIO_MALL_SUBSIDY_RATIO_BPS: '150',
        });
        expect(overridden.locked.studioStartupSubsidyRatioBps).toBe(250);
        expect(overridden.locked.studioMallSubsidyRatioBps).toBe(150);
        expect(overridden.locked).not.toHaveProperty('studioDividendRatioBps');
    });
    it('rejects duplicate position codes', () => {
        expect(() => (0, app_env_1.parseAppEnv)({
            ...example,
            POSITION_DIVIDEND_POOL_BPS: 'marketing_manager:800,marketing_manager:600',
        })).toThrow(/重复/);
    });
});
describe('sms provider config', () => {
    it('defaults to none and keeps all channel parameters optional', () => {
        const env = (0, app_env_1.parseAppEnv)(example);
        expect(env.smsProvider).toBe('none');
        expect(env.weiquSmsUserId).toBeNull();
        expect(env.weiquSmsSignName).toBeNull();
        expect(env.weiquSmsEndpoint).toBe('http://smsapi.weiqucloud.com/sms/httpSmsInterface2');
        expect(env.aliyunSmsAccessKeyId).toBeNull();
        expect(env.aliyunSmsSignName).toBeNull();
        expect(env.aliyunSmsRegionId).toBe('cn-hangzhou');
        expect(env.tencentSmsRegion).toBe('ap-guangzhou');
    });
    it('reads weiqu credentials', () => {
        const env = (0, app_env_1.parseAppEnv)({
            ...example,
            SMS_PROVIDER: 'weiqu',
            WEIQU_SMS_USER_ID: 'uid',
            WEIQU_SMS_ACCOUNT: 'acct',
            WEIQU_SMS_PASSWORD: 'pwd',
            WEIQU_SMS_SIGN_NAME: '长沙小蛙科技',
        });
        expect(env.smsProvider).toBe('weiqu');
        expect(env.weiquSmsUserId).toBe('uid');
        expect(env.weiquSmsAccount).toBe('acct');
        expect(env.weiquSmsPassword).toBe('pwd');
        expect(env.weiquSmsSignName).toBe('长沙小蛙科技');
    });
    it('reads aliyun credentials and rejects an unknown provider', () => {
        const env = (0, app_env_1.parseAppEnv)({
            ...example,
            SMS_PROVIDER: 'ALIYUN',
            ALIYUN_SMS_ACCESS_KEY_ID: 'ak',
            ALIYUN_SMS_TEMPLATE_CODE: 'SMS_1',
        });
        expect(env.smsProvider).toBe('aliyun');
        expect(env.aliyunSmsAccessKeyId).toBe('ak');
        expect(env.aliyunSmsTemplateCode).toBe('SMS_1');
        expect(() => (0, app_env_1.parseAppEnv)({ ...example, SMS_PROVIDER: 'unknown' })).toThrow(/SMS_PROVIDER/);
    });
});
describe('cors and secret hardening', () => {
    it('keeps CORS off when no origin is listed', () => {
        expect((0, app_env_1.parseAppEnv)({ ...example, CORS_ORIGINS: '' }).corsOrigins).toEqual([]);
    });
    it('accepts a comma separated origin list and strips trailing slashes', () => {
        const env = (0, app_env_1.parseAppEnv)({
            ...example,
            CORS_ORIGINS: 'http://localhost:5173/, https://admin.example.com',
        });
        expect(env.corsOrigins).toEqual(['http://localhost:5173', 'https://admin.example.com']);
    });
    it('rejects wildcard and path or protocol violations', () => {
        expect(() => (0, app_env_1.parseAppEnv)({ ...example, CORS_ORIGINS: '*' })).toThrow(/通配符/);
        expect(() => (0, app_env_1.parseAppEnv)({ ...example, CORS_ORIGINS: 'https://a.com/api' })).toThrow(/不能带路径/);
        expect(() => (0, app_env_1.parseAppEnv)({ ...example, CORS_ORIGINS: 'file:///tmp' })).toThrow(/协议/);
    });
    it('refuses placeholder secrets in production', () => {
        expect(() => (0, app_env_1.parseAppEnv)({
            ...example,
            NODE_ENV: 'production',
            JWT_ADMIN_SECRET: 'dev-admin-jwt-placeholder',
        })).toThrow(/示例值/);
        expect(() => (0, app_env_1.parseAppEnv)({
            ...example,
            NODE_ENV: 'production',
            MINI_PROGRAM_TOKEN_SECRET: 'dev-mini-program-placeholder',
        })).toThrow(/示例值/);
    });
    it('requires long secrets in production and development allows short ones', () => {
        expect(() => (0, app_env_1.parseAppEnv)({ ...example, NODE_ENV: 'production', JWT_ADMIN_SECRET: 'short-but-unique' })).toThrow(/长度至少 32/);
        expect(() => (0, app_env_1.parseAppEnv)({ ...example, NODE_ENV: 'staging', JWT_ADMIN_SECRET: 'short-but-unique' })).toThrow(/长度至少 32/);
        expect(() => (0, app_env_1.parseAppEnv)({
            ...example,
            NODE_ENV: 'staging',
            JWT_ADMIN_SECRET: 'dev-admin-jwt-placeholder',
        })).toThrow(/示例值/);
        expect(() => (0, app_env_1.parseAppEnv)({ ...example, NODE_ENV: 'development', JWT_ADMIN_SECRET: 'short-but-unique' })).not.toThrow();
    });
});
//# sourceMappingURL=parse-app-env.spec.js.map