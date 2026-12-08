"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.FakeSmsCodes = exports.FakeWechat = exports.MutableClock = exports.UNIT_PRICE_FEN = void 0;
exports.stage1Env = stage1Env;
exports.lockedConfig = lockedConfig;
exports.buildStage1 = buildStage1;
const common_1 = require("@nestjs/common");
const mini_program_token_service_1 = require("../../src/common/auth/mini-program-token.service");
const admin_users_service_1 = require("../../src/modules/admin/admin-users.service");
const catalog_service_1 = require("../../src/modules/catalog/catalog.service");
const settings_service_1 = require("../../src/modules/settings/settings.service");
const addresses_service_1 = require("../../src/modules/users/addresses.service");
const trees_service_1 = require("../../src/modules/rewards/trees/trees.service");
const kyc_service_1 = require("../../src/modules/users/kyc.service");
const users_service_1 = require("../../src/modules/users/users.service");
const stage1_db_1 = require("./stage1-db");
exports.UNIT_PRICE_FEN = 100_000;
class MutableClock {
    current = new Date('2026-11-13T00:00:00.000Z');
    realCurrent = new Date('2026-11-13T00:00:00.000Z');
    async now() {
        return this.current;
    }
    async realNow() {
        return this.realCurrent;
    }
    instant(unixMs) {
        return new Date(unixMs);
    }
}
exports.MutableClock = MutableClock;
class FakeWechat {
    logins = new Map();
    phones = new Map();
    calls = 0;
    async exchangeLoginCode(code) {
        this.calls += 1;
        const found = this.logins.get(code);
        if (!found) {
            throw new common_1.UnauthorizedException('微信登录失败');
        }
        return { ...found };
    }
    async exchangePhoneCode(code) {
        this.calls += 1;
        const phone = this.phones.get(code);
        if (!phone) {
            throw new common_1.BadRequestException('微信手机号获取失败');
        }
        return phone;
    }
}
exports.FakeWechat = FakeWechat;
class FakeSmsCodes {
    sent = [];
    consumed = [];
    failVerify = false;
    async sendCode(phone) {
        this.sent.push(phone);
        return { expiresInSeconds: 300 };
    }
    async verifyCode(_phone, code) {
        if (this.failVerify || code !== '123456') {
            throw new common_1.BadRequestException('验证码不正确');
        }
    }
    async consumeCode(phone) {
        this.consumed.push(phone);
    }
}
exports.FakeSmsCodes = FakeSmsCodes;
function stage1Env(overrides = {}) {
    const env = {
        nodeEnv: 'test',
        port: 3000,
        databaseUrl: 'mysql://u:p@127.0.0.1:3306/db',
        redisUrl: 'redis://127.0.0.1:6379',
        allowClockOverride: false,
        allowPreviewAuth: false,
        simulationEnabled: false,
        orderPaymentTimeoutMinutes: 15,
        adminJwtSecret: 'test-secret-admin',
        miniProgramTokenSecret: 'test-secret-mini',
        corsOrigins: [],
        adminBootstrapUsername: null,
        adminBootstrapPassword: null,
        adminBootstrapDisplayName: null,
        wechatPayNotifyUrl: null,
        wechatMiniAppId: 'wx-test-app',
        wechatMiniAppSecret: 'test-mini-secret',
        smsProvider: 'none',
        weiquSmsUserId: null,
        weiquSmsAccount: null,
        weiquSmsPassword: null,
        weiquSmsSignName: null,
        weiquSmsEndpoint: 'http://smsapi.weiqucloud.com/sms/httpSmsInterface2',
        aliyunSmsAccessKeyId: null,
        aliyunSmsAccessKeySecret: null,
        aliyunSmsSignName: null,
        aliyunSmsTemplateCode: null,
        aliyunSmsRegionId: 'cn-hangzhou',
        tencentSmsSecretId: null,
        tencentSmsSecretKey: null,
        tencentSmsAppId: null,
        tencentSmsSignName: null,
        tencentSmsTemplateId: null,
        tencentSmsRegion: 'ap-guangzhou',
        marketingManagerMarketThresholdDefault: '2000000',
        locked: lockedConfig(exports.UNIT_PRICE_FEN),
    };
    return Object.assign(env, overrides);
}
function lockedConfig(startupZoneUnitPriceFen) {
    return Object.freeze({
        startupZoneUnitPriceFen,
        filingWithdrawalRatioBps: 0,
        filingDailyCheckTime: '00:01',
        startupSalesRatioBps: 0,
        startupPointRatioBps: 0,
        startupPointMidGate: Object.freeze({ minSubOrders: 3, totalUnits: 3, minInvites: 3 }),
        startupPointHighGate: Object.freeze({ minSubOrders: 5, totalUnits: 5, minInvites: 3 }),
        startupAwardSplit: Object.freeze({
            withdrawableBps: 8500,
            pointsBps: 500,
            consumptionBps: 1000,
        }),
        mallSalesRatioBps: 0,
        mallPointRatioBps: 0,
        mallAwardSplit: Object.freeze({
            withdrawableBps: 8500,
            pointsBps: 1000,
            consumptionBps: 500,
        }),
        positionDividendPools: Object.freeze([
            Object.freeze({ positionCode: 'marketing_manager', poolBps: 800 }),
            Object.freeze({ positionCode: 'senior_manager', poolBps: 600 }),
            Object.freeze({ positionCode: 'director', poolBps: 500 }),
            Object.freeze({ positionCode: 'senior_director', poolBps: 400 }),
            Object.freeze({ positionCode: 'chief', poolBps: 300 }),
        ]),
        redPacketDailyAccrualBps: 0,
        redPacketRoundPayThresholdFen: 0,
        redPacketRoundClaimCapFen: 0,
        cofounderDividendRatioBps: 0,
        cofounderStartupDividendRatioBps: 0,
        cofounderMallDividendRatioBps: 0,
        studioStartupSubsidyRatioBps: 0,
        studioMallSubsidyRatioBps: 0,
        opsTeamStartupDividendRatioBps: 0,
        opsTeamMallDividendRatioBps: 0,
    });
}
function buildStage1(env = stage1Env(), smsCodes = new FakeSmsCodes()) {
    const db = new stage1_db_1.Stage1Db();
    const clock = new MutableClock();
    const tokens = new mini_program_token_service_1.MiniProgramTokenService(clock, env);
    const wechat = new FakeWechat();
    const prisma = db;
    const settings = new settings_service_1.SettingsService(prisma, clock, env);
    const users = new users_service_1.UsersService(prisma, clock, tokens, wechat, settings, smsCodes, env);
    const kyc = new kyc_service_1.KycService(prisma, clock);
    const addresses = new addresses_service_1.AddressesService(prisma, clock);
    const catalog = new catalog_service_1.CatalogService(prisma, clock, env.locked);
    const adminUsers = new admin_users_service_1.AdminUsersService(prisma, clock, kyc, new trees_service_1.TreesService());
    return { db, clock, env, tokens, wechat, smsCodes, users, kyc, addresses, catalog, adminUsers, settings };
}
//# sourceMappingURL=stage1-harness.js.map