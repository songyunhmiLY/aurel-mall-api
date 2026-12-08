"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.IntegrationClock = void 0;
exports.integrationLocked = integrationLocked;
exports.buildIntHarness = buildIntHarness;
exports.resetDatabase = resetDatabase;
exports.bootInt = bootInt;
exports.credit = credit;
exports.loginBuyer = loginBuyer;
exports.addressOf = addressOf;
exports.startupProduct = startupProduct;
exports.mallProduct = mallProduct;
exports.balancesOf = balancesOf;
const shanghai_calendar_1 = require("../../../src/common/clock/shanghai-calendar");
const prisma_service_1 = require("../../../src/common/prisma/prisma.service");
const mini_program_token_service_1 = require("../../../src/common/auth/mini-program-token.service");
const admin_users_service_1 = require("../../../src/modules/admin/admin-users.service");
const catalog_service_1 = require("../../../src/modules/catalog/catalog.service");
const catalog_constants_1 = require("../../../src/modules/catalog/catalog.constants");
const order_payment_settler_1 = require("../../../src/modules/orders/order-payment.settler");
const messages_service_1 = require("../../../src/modules/messages/messages.service");
const orders_service_1 = require("../../../src/modules/orders/orders.service");
const payment_settlement_hook_1 = require("../../../src/modules/orders/payment-settlement.hook");
const settlement_compensation_service_1 = require("../../../src/modules/orders/settlement-compensation.service");
const wechat_pay_service_1 = require("../../../src/modules/payments/wechat-pay.service");
const refunds_service_1 = require("../../../src/modules/orders/refunds.service");
const cofounder_dividend_service_1 = require("../../../src/modules/cofounder/cofounder-dividend.service");
const cofounder_pool_service_1 = require("../../../src/modules/cofounder/cofounder-pool.service");
const cofounder_settings_service_1 = require("../../../src/modules/cofounder/cofounder-settings.service");
const settings_service_1 = require("../../../src/modules/settings/settings.service");
const ops_team_dividend_service_1 = require("../../../src/modules/ops-team/ops-team-dividend.service");
const ops_team_enrollment_service_1 = require("../../../src/modules/ops-team/ops-team-enrollment.service");
const studio_subsidy_service_1 = require("../../../src/modules/studio/studio-subsidy.service");
const award_credit_service_1 = require("../../../src/modules/rewards/award-credit.service");
const award_service_1 = require("../../../src/modules/rewards/award.service");
const filing_service_1 = require("../../../src/modules/rewards/filing/filing.service");
const payment_settlement_service_1 = require("../../../src/modules/rewards/payment-settlement.service");
const trees_service_1 = require("../../../src/modules/rewards/trees/trees.service");
const kyc_service_1 = require("../../../src/modules/users/kyc.service");
const addresses_service_1 = require("../../../src/modules/users/addresses.service");
const users_service_1 = require("../../../src/modules/users/users.service");
const identity_constants_1 = require("../../../src/modules/users/identity.constants");
const cash_ledger_service_1 = require("../../../src/modules/wallet/cash-ledger.service");
const bank_account_service_1 = require("../../../src/modules/wallet/bank-account.service");
const wallet_service_1 = require("../../../src/modules/wallet/wallet.service");
const withdrawal_service_1 = require("../../../src/modules/wallet/withdrawal.service");
const stage1_harness_1 = require("../../support/stage1-harness");
class IntegrationClock {
    current = new Date('2026-11-14T04:00:00.000Z');
    async now() {
        return this.current;
    }
    instant(unixMs) {
        return new Date(unixMs);
    }
    async startOfDay(instant) {
        return (0, shanghai_calendar_1.startOfShanghaiDay)(instant ?? this.current);
    }
    async startOfMonth(instant) {
        return (0, shanghai_calendar_1.startOfShanghaiMonth)(instant ?? this.current);
    }
    async bizDate(instant) {
        return (0, shanghai_calendar_1.shanghaiBizDate)(instant ?? this.current);
    }
    async resolve() {
        return { now: this.current, realNow: this.current, source: 'real' };
    }
    async describe() {
        return {
            now: this.current.toISOString(),
            realNow: this.current.toISOString(),
            source: 'real',
            timezone: shanghai_calendar_1.BUSINESS_TIMEZONE,
            startOfDay: (0, shanghai_calendar_1.startOfShanghaiDay)(this.current).toISOString(),
            startOfMonth: (0, shanghai_calendar_1.startOfShanghaiMonth)(this.current).toISOString(),
            bizDate: (0, shanghai_calendar_1.shanghaiBizDate)(this.current),
        };
    }
}
exports.IntegrationClock = IntegrationClock;
function integrationLocked() {
    return Object.freeze({
        ...(0, stage1_harness_1.lockedConfig)(1000),
        filingWithdrawalRatioBps: 2000,
        startupSalesRatioBps: 500,
        startupPointRatioBps: 200,
        mallSalesRatioBps: 500,
        mallPointRatioBps: 200,
    });
}
function buildIntHarness(databaseUrl) {
    const locked = integrationLocked();
    const env = (0, stage1_harness_1.stage1Env)({ databaseUrl, locked, allowPreviewAuth: true });
    const prisma = new prisma_service_1.PrismaService(env);
    const clock = new IntegrationClock();
    const tokens = new mini_program_token_service_1.MiniProgramTokenService(clock, env);
    const wechat = new stage1_harness_1.FakeWechat();
    const users = new users_service_1.UsersService(prisma, clock, tokens, wechat, new settings_service_1.SettingsService(prisma, clock, env), new stage1_harness_1.FakeSmsCodes(), env);
    const kyc = new kyc_service_1.KycService(prisma, clock);
    const addresses = new addresses_service_1.AddressesService(prisma, clock);
    const banks = new bank_account_service_1.BankAccountService(prisma, clock);
    const catalog = new catalog_service_1.CatalogService(prisma, clock, env.locked);
    const adminUsers = new admin_users_service_1.AdminUsersService(prisma, clock, kyc, new trees_service_1.TreesService());
    const wallet = new wallet_service_1.WalletService(prisma, clock);
    const trees = new trees_service_1.TreesService();
    const credits = new award_credit_service_1.AwardCreditService(wallet);
    const messages = new messages_service_1.MessagesService(prisma, clock);
    const filing = new filing_service_1.FilingService(prisma, clock, env.locked, credits, messages);
    const awards = new award_service_1.AwardService(env.locked, credits);
    const cofounderPool = new cofounder_pool_service_1.CofounderPoolService(prisma);
    const cofounderSettings = new cofounder_settings_service_1.CofounderSettingsService(prisma, clock);
    const cofounderDividend = new cofounder_dividend_service_1.CofounderDividendService(prisma, clock, env.locked, credits, cofounderPool, cofounderSettings);
    const studioSubsidy = new studio_subsidy_service_1.StudioSubsidyService(env.locked, credits);
    const opsTeamEnrollment = new ops_team_enrollment_service_1.OpsTeamEnrollmentService(prisma, clock);
    const opsTeamDividend = new ops_team_dividend_service_1.OpsTeamDividendService(env.locked, credits, opsTeamEnrollment);
    const paid = new payment_settlement_service_1.PaymentSettlementService(filing, awards, cofounderDividend, studioSubsidy, opsTeamDividend, messages);
    const hook = new payment_settlement_hook_1.PaymentSettlementHook(paid);
    const cash = new cash_ledger_service_1.CashLedgerService();
    const settlement = new order_payment_settler_1.OrderPaymentSettler(wallet, trees, hook, cash, env.locked);
    const paySettings = {
        credentials: null,
        async readCredentials() {
            return this.credentials;
        },
        async isConfigured() {
            return this.credentials !== null;
        },
    };
    const gateway = {
        createJsapiTransaction: jest.fn(),
        verifyAndDecrypt: jest.fn(),
        createDomesticRefund: jest.fn(),
    };
    const wechatPay = new wechat_pay_service_1.WechatPayService(prisma, clock, paySettings, gateway, env, settlement, undefined, cash);
    const settings = new settings_service_1.SettingsService(prisma, clock, env);
    const orders = new orders_service_1.OrdersService(prisma, clock, wallet, trees, settings, settlement, wechatPay, { uploadShippingInfo: async () => undefined }, env.locked, env, messages);
    const compensations = new settlement_compensation_service_1.SettlementCompensationService(prisma, clock, wallet, settlement, cash, paySettings, gateway);
    const withdrawals = new withdrawal_service_1.WithdrawalService(prisma, clock, wallet, kyc, cash, messages);
    const refunds = new refunds_service_1.RefundsService(prisma, clock, wallet, cash, paySettings, gateway);
    return {
        env,
        locked,
        prisma,
        clock,
        wechat,
        users,
        kyc,
        addresses,
        banks,
        catalog,
        adminUsers,
        wallet,
        trees,
        credits,
        filing,
        awards,
        paid,
        hook,
        cash,
        settlement,
        wechatPay,
        orders,
        compensations,
        withdrawals,
        refunds,
        gateway,
        paySettings,
    };
}
async function resetDatabase(prisma) {
    const tables = (await prisma.$queryRawUnsafe("SELECT TABLE_NAME AS TABLE_NAME FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE' AND TABLE_NAME NOT LIKE '\\_prisma\\_%'"));
    await prisma.$executeRawUnsafe('SET FOREIGN_KEY_CHECKS=0');
    for (const row of tables) {
        await prisma.$executeRawUnsafe(`TRUNCATE TABLE \`${row.TABLE_NAME}\``);
    }
    await prisma.$executeRawUnsafe('SET FOREIGN_KEY_CHECKS=1');
}
async function bootInt(stage) {
    await stage.prisma.$connect();
    await stage.users.onModuleInit();
    const root = await stage.prisma.user.findUnique({ where: { inviteCode: identity_constants_1.ROOT_INVITE_CODE } });
    if (!root) {
        throw new Error('官方根账户初始化失败');
    }
    return root.id;
}
let creditSeq = 0;
async function credit(stage, userId, walletType, amountFen) {
    creditSeq += 1;
    await stage.wallet.credit({
        userId,
        walletType,
        amountFen: BigInt(amountFen),
        bizType: 'test_credit',
        bizId: `it-${walletType}-${userId.toString()}-${creditSeq}`,
    });
}
async function loginBuyer(stage, subject, inviterUserId) {
    stage.wechat.logins.set(subject, { openid: `openid-${subject}`, unionid: null });
    stage.wechat.phones.set(`phone-${subject}`, `138${String(intPhoneSeq++).padStart(8, '0')}`);
    const login = await stage.users.loginOrRegisterWithPhone(subject, `phone-${subject}`);
    if (login.status !== 'need_register') {
        throw new Error('expected need_register for a new openid');
    }
    const inviter = await stage.prisma.user.findUnique({ where: { id: inviterUserId } });
    if (!inviter?.inviteCode) {
        throw new Error('邀请人缺少邀请码');
    }
    const session = await stage.users.registerWithTicket(login.registerTicket, inviter.inviteCode);
    return session.user.id;
}
let intPhoneSeq = 0;
async function addressOf(stage, userId) {
    const address = await stage.addresses.create(userId, {
        contactName: '张三',
        contactPhone: '13800138000',
        province: '浙江省',
        city: '杭州市',
        district: '西湖区',
        detail: '文三路 1 号',
        isDefault: true,
    });
    return address.id;
}
async function startupProduct(stage, name, stock) {
    const created = await stage.catalog.create({
        zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
        name,
        freightFen: 0,
        stockQuantity: stock,
        status: 'on',
    });
    return { productId: created.product.id, skuId: created.product.skuId };
}
async function mallProduct(stage, name, priceFen, pvFen, stock) {
    const created = await stage.catalog.create({
        zone: catalog_constants_1.PRODUCT_ZONE_MALL,
        name,
        freightFen: 0,
        priceFen,
        pvFen,
        stockQuantity: stock,
        status: 'on',
    });
    return { productId: created.product.id, skuId: created.product.skuId };
}
async function balancesOf(stage, userId) {
    const result = await stage.wallet.getBalances(userId);
    return result;
}
//# sourceMappingURL=int-harness.js.map