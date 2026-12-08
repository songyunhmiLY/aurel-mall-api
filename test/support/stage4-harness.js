"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.stage4Locked = stage4Locked;
exports.buildStage4 = buildStage4;
const due_job_runner_1 = require("../../src/jobs/due-job.runner");
const messages_service_1 = require("../../src/modules/messages/messages.service");
const order_timeout_service_1 = require("../../src/modules/orders/order-timeout.service");
const cofounder_admin_service_1 = require("../../src/modules/cofounder/cofounder-admin.service");
const cofounder_dividend_service_1 = require("../../src/modules/cofounder/cofounder-dividend.service");
const cofounder_enrollment_service_1 = require("../../src/modules/cofounder/cofounder-enrollment.service");
const cofounder_pay_service_1 = require("../../src/modules/cofounder/cofounder-pay.service");
const cofounder_pool_service_1 = require("../../src/modules/cofounder/cofounder-pool.service");
const cofounder_review_service_1 = require("../../src/modules/cofounder/cofounder-review.service");
const cofounder_settings_service_1 = require("../../src/modules/cofounder/cofounder-settings.service");
const ops_team_dividend_service_1 = require("../../src/modules/ops-team/ops-team-dividend.service");
const ops_team_enrollment_service_1 = require("../../src/modules/ops-team/ops-team-enrollment.service");
const studio_enrollment_service_1 = require("../../src/modules/studio/studio-enrollment.service");
const studio_settings_service_1 = require("../../src/modules/studio/studio-settings.service");
const studio_subsidy_service_1 = require("../../src/modules/studio/studio-subsidy.service");
const order_payment_settler_1 = require("../../src/modules/orders/order-payment.settler");
const orders_service_1 = require("../../src/modules/orders/orders.service");
const payment_settlement_hook_1 = require("../../src/modules/orders/payment-settlement.hook");
const settlement_compensation_service_1 = require("../../src/modules/orders/settlement-compensation.service");
const wechat_pay_service_1 = require("../../src/modules/payments/wechat-pay.service");
const award_admin_service_1 = require("../../src/modules/rewards/admin/award-admin.service");
const network_admin_service_1 = require("../../src/modules/rewards/admin/network-admin.service");
const award_credit_service_1 = require("../../src/modules/rewards/award-credit.service");
const award_service_1 = require("../../src/modules/rewards/award.service");
const filing_query_service_1 = require("../../src/modules/rewards/filing/filing-query.service");
const filing_service_1 = require("../../src/modules/rewards/filing/filing.service");
const market_performance_service_1 = require("../../src/modules/rewards/market-performance.service");
const payment_settlement_service_1 = require("../../src/modules/rewards/payment-settlement.service");
const positions_service_1 = require("../../src/modules/rewards/positions/positions.service");
const red_packet_admin_service_1 = require("../../src/modules/rewards/red-packet/red-packet-admin.service");
const red_packet_service_1 = require("../../src/modules/rewards/red-packet/red-packet.service");
const team_service_1 = require("../../src/modules/rewards/team/team.service");
const trees_service_1 = require("../../src/modules/rewards/trees/trees.service");
const settings_service_1 = require("../../src/modules/settings/settings.service");
const cash_ledger_service_1 = require("../../src/modules/wallet/cash-ledger.service");
const display_name_service_1 = require("../../src/modules/wallet/display-name.service");
const wallet_admin_service_1 = require("../../src/modules/wallet/wallet-admin.service");
const wallet_service_1 = require("../../src/modules/wallet/wallet.service");
const stage1_harness_1 = require("./stage1-harness");
function stage4Locked(unitPriceFen = 100_000) {
    return Object.freeze({
        ...(0, stage1_harness_1.lockedConfig)(unitPriceFen),
        filingWithdrawalRatioBps: 2000,
        filingDailyCheckTime: '00:01',
        startupSalesRatioBps: 500,
        startupPointRatioBps: 200,
        mallSalesRatioBps: 500,
        mallPointRatioBps: 200,
    });
}
function buildStage4(locked = stage4Locked(), threshold = '2000000') {
    const env = (0, stage1_harness_1.stage1Env)({
        locked,
        marketingManagerMarketThresholdDefault: threshold,
    });
    const stage1 = (0, stage1_harness_1.buildStage1)(env);
    const prisma = stage1.db;
    const clock = stage1.clock;
    const wallet = new wallet_service_1.WalletService(prisma, clock);
    const trees = new trees_service_1.TreesService();
    const credits = new award_credit_service_1.AwardCreditService(wallet);
    const messages = new messages_service_1.MessagesService(prisma, clock);
    const filing = new filing_service_1.FilingService(prisma, clock, locked, credits, messages);
    const awards = new award_service_1.AwardService(locked, credits);
    const cofounderPool = new cofounder_pool_service_1.CofounderPoolService(prisma);
    const cofounderSettings = new cofounder_settings_service_1.CofounderSettingsService(prisma, clock);
    const cofounderDividend = new cofounder_dividend_service_1.CofounderDividendService(prisma, clock, locked, credits, cofounderPool, cofounderSettings);
    const studioSubsidy = new studio_subsidy_service_1.StudioSubsidyService(locked, credits);
    const opsTeamEnrollment = new ops_team_enrollment_service_1.OpsTeamEnrollmentService(prisma, clock);
    const opsTeamDividend = new ops_team_dividend_service_1.OpsTeamDividendService(locked, credits, opsTeamEnrollment);
    const paid = new payment_settlement_service_1.PaymentSettlementService(filing, awards, cofounderDividend, studioSubsidy, opsTeamDividend, messages);
    const hook = new payment_settlement_hook_1.PaymentSettlementHook(paid);
    const cash = new cash_ledger_service_1.CashLedgerService();
    const settlement = new order_payment_settler_1.OrderPaymentSettler(wallet, trees, hook, cash, locked);
    const paySettings = {
        credentials: null,
        async readCredentials() {
            return this.credentials;
        },
        async isConfigured() {
            return this.credentials !== null;
        },
    };
    const gateway = { createJsapiTransaction: jest.fn(), verifyAndDecrypt: jest.fn() };
    const settings = new settings_service_1.SettingsService(prisma, clock, env);
    const wechatPay = new wechat_pay_service_1.WechatPayService(prisma, clock, paySettings, gateway, env, settlement, undefined, cash);
    const orders = new orders_service_1.OrdersService(prisma, clock, wallet, trees, settings, settlement, wechatPay, { uploadShippingInfo: async () => undefined }, locked, env, messages);
    const cofounderEnrollment = new cofounder_enrollment_service_1.CofounderEnrollmentService(prisma, clock, cofounderPool, cofounderSettings, cash);
    wechatPay.bindActivationSettler(cofounderEnrollment);
    const cofounderPay = new cofounder_pay_service_1.CofounderPayService(prisma, clock, cofounderPool, cofounderEnrollment, wechatPay);
    const cofounderReview = new cofounder_review_service_1.CofounderReviewService(prisma);
    const cofounderAdmin = new cofounder_admin_service_1.CofounderAdminService(prisma, clock, cofounderSettings, cofounderPool, cofounderDividend, cofounderEnrollment, cofounderReview, locked);
    const studioSettings = new studio_settings_service_1.StudioSettingsService(prisma, clock);
    const studioEnrollment = new studio_enrollment_service_1.StudioEnrollmentService(prisma, clock);
    const displayNames = new display_name_service_1.DisplayNameService(prisma, clock, wallet);
    const performance = new market_performance_service_1.MarketPerformanceService(prisma);
    const positions = new positions_service_1.PositionsService(prisma, clock, locked, settings, performance, credits);
    const team = new team_service_1.TeamService(prisma, clock, performance);
    const redPackets = new red_packet_service_1.RedPacketService(prisma, clock, locked, credits);
    const welfareAdmin = new red_packet_admin_service_1.RedPacketAdminService(prisma, clock, redPackets);
    const compensations = new settlement_compensation_service_1.SettlementCompensationService(prisma, clock, wallet, settlement, cash, paySettings, gateway);
    const orderTimeouts = new order_timeout_service_1.OrderTimeoutService(prisma, clock, wallet, env, messages);
    const pointsReminder = {
        runDue: async () => ({ bizDate: '', eligible: 0, sent: false, reason: 'disabled' }),
        configuredTime: async () => '09:00',
    };
    const jobs = new due_job_runner_1.DueJobRunner(filing, positions, redPackets, cofounderDividend, compensations, orderTimeouts, pointsReminder);
    const network = new network_admin_service_1.NetworkAdminService(prisma, performance);
    const filingQuery = new filing_query_service_1.FilingQueryService(prisma);
    const awardAdmin = new award_admin_service_1.AwardAdminService(prisma);
    const walletAdmin = new wallet_admin_service_1.WalletAdminService(prisma, wallet, cash, clock);
    return {
        ...stage1,
        env,
        locked,
        wallet,
        trees,
        orders,
        filing,
        awards,
        paid,
        settings,
        positions,
        team,
        redPackets,
        welfareAdmin,
        jobs,
        network,
        filingQuery,
        awardAdmin,
        walletAdmin,
        compensations,
        orderTimeouts,
        messages,
        performance,
        wechatPay,
        paySettings,
        gateway,
        cofounderPool,
        cofounderSettings,
        cofounderDividend,
        cofounderEnrollment,
        cofounderPay,
        cofounderReview,
        cofounderAdmin,
        studioSubsidy,
        studioSettings,
        studioEnrollment,
        opsTeamEnrollment,
        opsTeamDividend,
        displayNames,
        cash,
    };
}
//# sourceMappingURL=stage4-harness.js.map