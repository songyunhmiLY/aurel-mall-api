"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.RecordingHook = void 0;
exports.buildStage2 = buildStage2;
exports.boot = boot;
exports.credit = credit;
exports.attachInvite = attachInvite;
exports.graftMarket = graftMarket;
exports.marketNode = marketNode;
exports.parentChain = parentChain;
exports.addressOf = addressOf;
exports.seedMiniUser = seedMiniUser;
exports.loginBuyer = loginBuyer;
exports.stockOf = stockOf;
exports.debits = debits;
const common_1 = require("@nestjs/common");
const order_payment_settler_1 = require("../../src/modules/orders/order-payment.settler");
const order_paid_hook_1 = require("../../src/modules/orders/order-paid.hook");
const messages_service_1 = require("../../src/modules/messages/messages.service");
const orders_service_1 = require("../../src/modules/orders/orders.service");
const settlement_compensation_service_1 = require("../../src/modules/orders/settlement-compensation.service");
const settings_service_1 = require("../../src/modules/settings/settings.service");
const wechat_pay_service_1 = require("../../src/modules/payments/wechat-pay.service");
const trees_service_1 = require("../../src/modules/rewards/trees/trees.service");
const cash_ledger_service_1 = require("../../src/modules/wallet/cash-ledger.service");
const wallet_service_1 = require("../../src/modules/wallet/wallet.service");
const stage1_harness_1 = require("./stage1-harness");
class RecordingHook extends order_paid_hook_1.PendingSettlementHook {
    events = [];
    fail = false;
    async afterOrderPaid(event) {
        if (this.fail) {
            throw new common_1.ConflictException('结算钩子失败');
        }
        this.events.push(event);
    }
}
exports.RecordingHook = RecordingHook;
function buildStage2(unitPriceFen = 1000) {
    const env = (0, stage1_harness_1.stage1Env)({ locked: (0, stage1_harness_1.lockedConfig)(unitPriceFen) });
    const stage1 = (0, stage1_harness_1.buildStage1)(env);
    const prisma = stage1.db;
    const clock = stage1.clock;
    const wallet = new wallet_service_1.WalletService(prisma, clock);
    const trees = new trees_service_1.TreesService();
    const hook = new RecordingHook();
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
    const messages = new messages_service_1.MessagesService(prisma, clock);
    const settings = new settings_service_1.SettingsService(prisma, clock, env);
    const orders = new orders_service_1.OrdersService(prisma, clock, wallet, trees, settings, settlement, wechatPay, { uploadShippingInfo: async () => undefined }, env.locked, env, messages);
    const compensations = new settlement_compensation_service_1.SettlementCompensationService(prisma, clock, wallet, settlement, cash, paySettings, gateway);
    return {
        ...stage1,
        env,
        wallet,
        trees,
        hook,
        settlement,
        wechatPay,
        orders,
        compensations,
        gateway,
        paySettings,
        settings,
    };
}
async function boot(stage) {
    await stage.users.onModuleInit();
    const root = stage.db.user.rows.find((row) => row.inviteCode === '000000');
    if (!root) {
        throw new Error('missing root');
    }
    return root.id;
}
async function credit(stage, userId, walletType, amountFen) {
    await stage.wallet.credit({
        userId,
        walletType,
        amountFen: BigInt(amountFen),
        bizType: 'test_credit',
        bizId: `${walletType}-${userId.toString()}-${amountFen}-${stage.db.walletLedgerEntry.rows.length}`,
    });
}
function attachInvite(db, userId, parentUserId, now) {
    const parent = db.inviteTreeNode.rows.find((row) => row.userId === parentUserId);
    const parentPath = parent ? String(parent.path) : `/${parentUserId.toString()}/`;
    const depth = parent ? Number(parent.depth) + 1 : 1;
    db.inviteTreeNode.create({
        data: {
            userId,
            parentUserId,
            depth,
            path: `${parentPath}${userId.toString()}/`,
            joinedAt: now,
        },
    });
}
function graftMarket(db, userId, parentUserId, placedAt) {
    const parent = db.marketTreeNode.rows.find((row) => row.userId === parentUserId);
    if (!parent) {
        throw new Error('missing market parent');
    }
    const siblings = db.marketTreeNode.rows.filter((row) => row.parentUserId === parentUserId);
    const used = new Set(siblings.map((row) => Number(row.slot)));
    let slot = 1;
    while (used.has(slot)) {
        slot += 1;
    }
    const path = `${String(parent.path)}${userId.toString()}/`;
    db.marketTreeNode.create({
        data: {
            userId,
            parentUserId,
            slot,
            childCount: 0,
            depth: Number(parent.depth) + 1,
            path,
            placedAt,
        },
    });
    db.marketTreeOpenSlot.deleteMany({ where: { parentUserId } });
    db.marketTreeNode.update({
        where: { userId: parentUserId },
        data: { childCount: Number(parent.childCount ?? 0) + 1 },
    });
    const free = [1, 2, 3].filter((candidate) => !used.has(candidate) && candidate !== slot);
    if (free.length > 0) {
        db.marketTreeOpenSlot.createMany({
            data: free.map((candidate) => ({
                parentUserId,
                slot: candidate,
                parentDepth: Number(parent.depth),
                parentPath: String(parent.path),
                openCount: free.length,
            })),
        });
    }
    db.marketTreeOpenSlot.createMany({
        data: [1, 2, 3].map((candidate) => ({
            parentUserId: userId,
            slot: candidate,
            parentDepth: Number(parent.depth) + 1,
            parentPath: path,
            openCount: 3,
        })),
    });
}
function marketNode(db, userId) {
    return db.marketTreeNode.rows.find((row) => row.userId === userId) ?? null;
}
function parentChain(db, userId) {
    const chain = [];
    let current = userId;
    const seen = new Set();
    while (!seen.has(current.toString())) {
        seen.add(current.toString());
        const node = marketNode(db, current);
        if (!node || node.parentUserId === null || node.parentUserId === undefined) {
            break;
        }
        const parentUserId = node.parentUserId;
        chain.push(parentUserId);
        current = parentUserId;
    }
    return chain;
}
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
function seedMiniUser(stage, subject) {
    const now = stage.clock.current;
    const created = stage.db.user.create({
        data: {
            status: 'active',
            nickname: subject,
            avatarUrl: null,
            phone: null,
            inviteCode: null,
            member: false,
            seated: false,
            createdAt: now,
            updatedAt: now,
        },
    });
    stage.db.userIdentity.create({
        data: {
            userId: created.id,
            provider: 'wechat_mini',
            identifier: `openid-${subject}`,
            unionId: null,
            createdAt: now,
        },
    });
    stage.wechat.logins.set(subject, { openid: `openid-${subject}`, unionid: null });
    return created.id;
}
async function loginBuyer(stage, subject, inviterUserId) {
    const userId = seedMiniUser(stage, subject);
    if (inviterUserId !== null) {
        const inviter = stage.db.user.rows.find((row) => row.id === inviterUserId);
        const code = inviter?.inviteCode;
        if (typeof code === 'string' && code.length > 0) {
            await stage.users.bindInviter(userId, code);
        }
        else {
            attachInvite(stage.db, userId, inviterUserId, stage.clock.current);
        }
    }
    return userId;
}
function stockOf(db, skuId) {
    const row = db.skuStock.rows.find((item) => item.skuId === skuId);
    return Number(row?.quantity ?? -1);
}
function debits(db, userId, walletType) {
    return db.walletLedgerEntry.rows.filter((row) => row.userId === userId && row.walletType === walletType && row.direction === 'debit');
}
//# sourceMappingURL=stage2-harness.js.map