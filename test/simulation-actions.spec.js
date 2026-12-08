"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const password_hasher_1 = require("../src/common/auth/password-hasher");
const simulation_service_1 = require("../src/modules/simulation/simulation.service");
const cofounder_constants_1 = require("../src/modules/cofounder/cofounder.constants");
const stage4_harness_1 = require("./support/stage4-harness");
class MemoryStore {
    events = [];
    async append(event) {
        this.events.push(event);
    }
    async list() {
        return [...this.events];
    }
    async clear() {
        this.events = [];
    }
}
function withOverride(clock) {
    let override = null;
    const read = async () => ({
        allowed: true,
        source: override ? 'override' : 'real',
        now: clock.current.toISOString(),
        override: override ? override.toISOString() : null,
    });
    const target = clock;
    target.readOverride = read;
    target.setOverride = async (iso) => {
        override = new Date(iso);
        clock.current = new Date(iso);
        return read();
    };
    target.clearOverride = async () => {
        override = null;
    };
    target.resolve = async () => ({
        now: clock.current,
        realNow: clock.current,
        source: override ? 'override' : 'real',
    });
    return clock;
}
function buildSimulation(enabled, overrides = {}, locked = (0, stage4_harness_1.stage4Locked)()) {
    const stage = (0, stage4_harness_1.buildStage4)(locked);
    const clock = withOverride(stage.clock);
    const runnerCalls = [];
    const runner = {
        async runDue() {
            runnerCalls.push((await clock.now()).toISOString());
        },
    };
    const env = {
        ...stage.env,
        ...overrides,
        locked: overrides.locked ?? locked,
        simulationEnabled: enabled,
        allowClockOverride: true,
    };
    const service = new simulation_service_1.SimulationService(clock, runner, stage.db, stage.users, stage.orders, stage.wechatPay, {}, stage.cofounderSettings, {}, {}, {}, stage.redPackets, { configuredTime: async () => '09:00' }, new MemoryStore(), env);
    return { stage, clock, runnerCalls, service };
}
function buildSimulationWithJobs(locked = (0, stage4_harness_1.stage4Locked)()) {
    const stage = (0, stage4_harness_1.buildStage4)(locked);
    const clock = withOverride(stage.clock);
    const env = {
        ...stage.env,
        locked,
        simulationEnabled: true,
        allowClockOverride: true,
    };
    const service = new simulation_service_1.SimulationService(clock, stage.jobs, stage.db, stage.users, stage.orders, stage.wechatPay, {}, stage.cofounderSettings, {}, {}, {}, stage.redPackets, { configuredTime: async () => '09:00' }, new MemoryStore(), env);
    return { stage, service };
}
describe('simulation actions', () => {
    it('refuses the new actions when SIMULATION_ENABLED is off', async () => {
        const { service } = buildSimulation(false);
        await expect(service.overview()).rejects.toBeInstanceOf(common_1.ForbiddenException);
        await expect(service.registerBatch({ count: 1 })).rejects.toBeInstanceOf(common_1.ForbiddenException);
        await expect(service.purchaseBatch({ count: 1 })).rejects.toBeInstanceOf(common_1.ForbiddenException);
        await expect(service.advance({ to: '2026-01-02T00:00:00.000Z' })).rejects.toBeInstanceOf(common_1.ForbiddenException);
        await expect(service.redPacketSignup({})).rejects.toBeInstanceOf(common_1.ForbiddenException);
        await expect(service.resetData()).rejects.toBeInstanceOf(common_1.ForbiddenException);
    });
    it('clears the simulated clock when the timeline is reset', async () => {
        const { stage, service } = buildSimulation(true);
        await stage.users.onModuleInit();
        await service.setClock('2026-01-10T00:00:00.000Z');
        const result = await service.reset();
        expect(result.status.clock.source).toBe('real');
        expect(result.status.clock.override).toBeNull();
        const status = await service.status();
        expect(status.clock.override).toBeNull();
    });
    it('registers a batch under the root inviter with rule-based nicknames and payment passwords', async () => {
        const { stage, service } = buildSimulation(true);
        await stage.users.onModuleInit();
        const rootId = stage.db.user.rows.find((row) => row.inviteCode === '000000').id;
        const before = stage.db.user.rows.length;
        const created = await service.registerBatch({ count: 3 });
        expect(created.inviterId).toBe(rootId.toString());
        expect(created.inviterPath).toBe('R');
        expect(created.created.map((item) => item.nickname)).toEqual([
            'L1·a·邀R',
            'L1·b·邀R',
            'L1·c·邀R',
        ]);
        expect(stage.db.user.rows).toHaveLength(before + 3);
        const invites = stage.db.inviteTreeNode.rows.filter((row) => row.parentUserId === rootId);
        expect(invites).toHaveLength(3);
        const simulationIdentities = stage.db.userIdentity.rows.filter((row) => row.provider === 'simulation');
        expect(simulationIdentities).toHaveLength(3);
        const paymentRows = stage.db.userPaymentPassword.rows;
        expect(paymentRows).toHaveLength(3);
        const hashed = paymentRows[0].passwordHash;
        expect(await (0, password_hasher_1.verifyPassword)(hashed, '123456')).toBe(true);
    });
    it('names batch registrations after the inviter tree path', async () => {
        const { stage, service } = buildSimulation(true);
        await stage.users.onModuleInit();
        const product = await stage.catalog.create({
            zone: 'startup',
            name: '创业礼包',
            freightFen: 0,
            stockQuantity: 999,
            status: 'on',
        });
        const first = await service.registerBatch({ count: 1 });
        await service.purchaseBatch({
            userIds: [first.created[0].id],
            productId: product.product.id.toString(),
        });
        const inviterId = BigInt(first.created[0].id);
        await stage.db.user.update({
            where: { id: inviterId },
            data: { nickname: 'L2·BA·父B·邀R' },
        });
        const created = await service.registerBatch({ count: 2, inviterUserId: inviterId.toString() });
        expect(created.inviterPath).toBe('BA');
        expect(created.created.map((item) => item.nickname)).toEqual(['L3·BAa·邀BA', 'L3·BAb·邀BA']);
        expect(stage.db.inviteTreeNode.rows.filter((row) => row.parentUserId === inviterId)).toHaveLength(2);
    });
    it('buys for selected users: real orders, seats, and filing', async () => {
        const { stage, service } = buildSimulation(true);
        await stage.users.onModuleInit();
        const product = await stage.catalog.create({
            zone: 'startup',
            name: '创业礼包',
            freightFen: 0,
            stockQuantity: 100,
            status: 'on',
        });
        const created = await service.registerBatch({ count: 2 });
        const userIds = created.created.map((item) => item.id);
        const result = await service.purchaseBatch({
            userIds,
            productId: product.product.id.toString(),
            quantityMin: 2,
            quantityMax: 2,
        });
        expect(result.results).toHaveLength(2);
        const unit = stage.locked.startupZoneUnitPriceFen;
        for (const item of result.results) {
            expect(item.ok).toBe(true);
            expect(item.quantity).toBe(2);
            expect(item.status).toBe('paid');
            expect(item.payAmountFen).toBe(unit * 2);
            expect(item.filed).toBe(true);
        }
        expect(stage.db.order.rows).toHaveLength(2);
        const payments = stage.db.payment.rows.filter((row) => row.status === 'success');
        expect(payments).toHaveLength(2);
        expect(stage.db.marketTreeNode.rows).toHaveLength(3);
        const members = stage.db.user.rows.filter((row) => row.member === true);
        expect(members).toHaveLength(3);
        expect(stage.db.startupSubOrder.rows).toHaveLength(4);
        expect(stage.db.filing.rows).toHaveLength(2);
        expect(stage.db.userAddress.rows).toHaveLength(2);
    });
    it('buys mall products for selected members without seating or filing', async () => {
        const { stage, service } = buildSimulation(true);
        await stage.users.onModuleInit();
        const startup = await stage.catalog.create({
            zone: 'startup',
            name: '创业礼包',
            freightFen: 0,
            stockQuantity: 999,
            status: 'on',
        });
        const category = await stage.catalog.createCategory({ name: '日用品' });
        const mall = await stage.catalog.create({
            zone: 'mall',
            name: '商城好物',
            freightFen: 0,
            stockQuantity: 999,
            status: 'on',
            priceFen: 5000,
            pvFen: 5000,
            categoryId: category.id,
        });
        const created = await service.registerBatch({ count: 2 });
        const userIds = created.created.map((item) => item.id);
        await service.purchaseBatch({ userIds, productId: startup.product.id.toString() });
        const filingsBefore = stage.db.filing.rows.length;
        const treeBefore = stage.db.marketTreeNode.rows.length;
        const result = await service.purchaseBatch({
            zone: 'mall',
            userIds,
            productId: mall.product.id.toString(),
            quantityMin: 1,
            quantityMax: 1,
        });
        expect(result.zone).toBe('mall');
        expect(result.results).toHaveLength(2);
        for (const item of result.results) {
            expect(item.ok).toBe(true);
            expect(item.status).toBe('paid');
            expect(item.payAmountFen).toBe(5000);
            expect(item.filed).toBe(false);
        }
        expect(stage.db.filing.rows).toHaveLength(filingsBefore);
        expect(stage.db.marketTreeNode.rows).toHaveLength(treeBefore);
        expect(stage.db.order.rows.filter((row) => row.zone === 'mall')).toHaveLength(2);
        expect(stage.db.startupSubOrder.rows).toHaveLength(2);
    });
    it('rejects mall orders for non-members and wrong-zone products', async () => {
        const { stage, service } = buildSimulation(true);
        await stage.users.onModuleInit();
        const startup = await stage.catalog.create({
            zone: 'startup',
            name: '创业礼包',
            freightFen: 0,
            stockQuantity: 999,
            status: 'on',
        });
        const category = await stage.catalog.createCategory({ name: '日用品' });
        const mall = await stage.catalog.create({
            zone: 'mall',
            name: '商城好物',
            freightFen: 0,
            stockQuantity: 999,
            status: 'on',
            priceFen: 5000,
            pvFen: 5000,
            categoryId: category.id,
        });
        const created = await service.registerBatch({ count: 1 });
        const plainUserId = created.created[0].id;
        const blocked = await service.purchaseBatch({
            zone: 'mall',
            userIds: [plainUserId],
            productId: mall.product.id.toString(),
        });
        expect(blocked.results[0].ok).toBe(false);
        expect(blocked.results[0].error).toContain('只有会员');
        await expect(service.purchaseBatch({
            zone: 'mall',
            userIds: [plainUserId],
            productId: startup.product.id.toString(),
        })).rejects.toThrow('会员商城商品不存在或未上架');
    });
    it('signs members up for the red packet with the simulated clock time', async () => {
        const locked = {
            ...(0, stage4_harness_1.stage4Locked)(),
            redPacketRoundPayThresholdFen: 100_000,
            redPacketRoundClaimCapFen: 5_000,
        };
        const { stage, service, clock } = buildSimulation(true, {}, locked);
        await stage.users.onModuleInit();
        const product = await stage.catalog.create({
            zone: 'startup',
            name: '创业礼包',
            freightFen: 0,
            stockQuantity: 999,
            status: 'on',
        });
        await service.setClock('2026-01-02T05:00:00.000Z');
        const registered = await service.registerBatch({ count: 2 });
        const buyerId = registered.created[0].id;
        const plainUserId = registered.created[1].id;
        await service.purchaseBatch({
            zone: 'startup',
            userIds: [buyerId],
            productId: product.product.id.toString(),
        });
        const all = await service.redPacketSignup({});
        expect(all.total).toBe(2);
        expect(all.signed).toBe(1);
        expect(all.skipped).toBe(1);
        const rootResult = all.results[0];
        expect(rootResult.outcome).toBe('skipped');
        expect(rootResult.error).toContain('不具备报名资格');
        const buyerResult = all.results[1];
        expect(buyerResult.userId).toBe(buyerId);
        expect(buyerResult.outcome).toBe('signed');
        const rows = stage.db.redPacketSignup.rows;
        expect(rows).toHaveLength(1);
        expect(rows[0].userId).toBe(BigInt(buyerId));
        expect(rows[0].bizDate).toBe('2026-01-02');
        expect(rows[0].signedAt.toISOString()).toBe('2026-01-02T05:00:00.000Z');
        const again = await service.redPacketSignup({ userIds: [buyerId, plainUserId] });
        expect(again.signed).toBe(0);
        expect(again.alreadySigned).toBe(1);
        expect(again.skipped).toBe(1);
        expect(again.results[1].outcome).toBe('skipped');
        expect(clock.current.toISOString()).toBe('2026-01-02T05:00:00.000Z');
    });
    it('settles the simulated day with the pool typed on the advance form', async () => {
        const locked = {
            ...(0, stage4_harness_1.stage4Locked)(),
            redPacketDailyAccrualBps: 300,
            redPacketRoundPayThresholdFen: 100_000,
            redPacketRoundClaimCapFen: 5_000,
        };
        const { stage, service } = buildSimulationWithJobs(locked);
        await stage.users.onModuleInit();
        const product = await stage.catalog.create({
            zone: 'startup',
            name: '创业礼包',
            freightFen: 0,
            stockQuantity: 999,
            status: 'on',
        });
        await service.setClock('2026-01-02T05:00:00.000Z');
        const registered = await service.registerBatch({ count: 2 });
        const buyerId = registered.created[0].id;
        await service.purchaseBatch({
            zone: 'startup',
            userIds: [buyerId],
            productId: product.product.id.toString(),
        });
        const signup = await service.redPacketSignup({ userIds: [buyerId] });
        expect(signup.signed).toBe(1);
        const context = await service.redPacketPoolContext();
        expect(context.bizDate).toBe('2026-01-02');
        expect(context.settleAt).toBe('2026-01-02T16:01:00.000Z');
        expect(context.settled).toBe(false);
        expect(context.adminAmountFen).toBeNull();
        expect(context.signupCount).toBe(1);
        expect(context.accrualBps).toBe(300);
        expect(BigInt(context.salesFen)).toBeGreaterThan(0n);
        expect(BigInt(context.defaultPoolFen)).toBeGreaterThan(0n);
        const advanced = await service.advance({
            to: '2026-01-03T05:00:00.000Z',
            redPacketPoolFen: '12345',
        });
        expect(advanced.redPacketPool).toEqual({
            bizDate: '2026-01-02',
            amountFen: '12345',
            applied: true,
        });
        const accrual = stage.db.redPacketDailyAccrual.rows.find((row) => row.bizDate === '2026-01-02');
        expect(accrual.accrualFen).toBe(12345n);
        expect(accrual.shareFen).toBe(12345n);
        expect(accrual.distributedFen).toBe(12345n);
        const payout = stage.db.redPacketPayout.rows.find((row) => row.bizDate === '2026-01-02');
        expect(payout.amountFen).toBe(12345n);
    });
    it('falls back to the admin date pool when the simulation field is empty', async () => {
        const locked = {
            ...(0, stage4_harness_1.stage4Locked)(),
            redPacketRoundPayThresholdFen: 100_000,
            redPacketRoundClaimCapFen: 5_000,
        };
        const { stage, service } = buildSimulationWithJobs(locked);
        await stage.users.onModuleInit();
        const product = await stage.catalog.create({
            zone: 'startup',
            name: '创业礼包',
            freightFen: 0,
            stockQuantity: 999,
            status: 'on',
        });
        await service.setClock('2026-01-02T05:00:00.000Z');
        const registered = await service.registerBatch({ count: 2 });
        const buyerId = registered.created[0].id;
        await service.purchaseBatch({
            zone: 'startup',
            userIds: [buyerId],
            productId: product.product.id.toString(),
        });
        await service.redPacketSignup({ userIds: [buyerId] });
        await stage.welfareAdmin.setPoolOverride({ bizDate: '2026-01-02', amountFen: '7777' }, 1n);
        const context = await service.redPacketPoolContext();
        expect(context.adminAmountFen).toBe('7777');
        const advanced = await service.advance({ to: '2026-01-03T05:00:00.000Z' });
        expect(advanced.redPacketPool).toBeNull();
        const payout = stage.db.redPacketPayout.rows.find((row) => row.bizDate === '2026-01-02');
        expect(payout.amountFen).toBe(7777n);
    });
    it('reports the typed pool as unused when the advance stops before the settle time', async () => {
        const locked = {
            ...(0, stage4_harness_1.stage4Locked)(),
            redPacketRoundPayThresholdFen: 100_000,
            redPacketRoundClaimCapFen: 5_000,
        };
        const { stage, service } = buildSimulationWithJobs(locked);
        await stage.users.onModuleInit();
        await service.setClock('2026-01-02T05:00:00.000Z');
        const advanced = await service.advance({
            to: '2026-01-02T06:00:00.000Z',
            redPacketPoolFen: '12345',
        });
        expect(advanced.redPacketPool).toEqual({
            bizDate: '2026-01-02',
            amountFen: '12345',
            applied: false,
        });
        expect(stage.db.redPacketDailyAccrual.rows.find((row) => row.bizDate === '2026-01-02')).toBe(undefined);
    });
    it('builds both trees with identities, wallets, filings and unfiled orders', async () => {
        const { stage, service } = buildSimulation(true);
        await stage.users.onModuleInit();
        const product = await stage.catalog.create({
            zone: 'startup',
            name: '创业礼包',
            freightFen: 0,
            stockQuantity: 100,
            status: 'on',
        });
        const created = await service.registerBatch({ count: 2 });
        const buyerId = created.created[0].id;
        const plainUserId = created.created[1].id;
        const bought = await service.purchaseBatch({
            userIds: [buyerId],
            productId: product.product.id.toString(),
            quantityMin: 2,
            quantityMax: 2,
        });
        expect(bought.results[0].ok).toBe(true);
        const rootId = stage.db.user.rows.find((row) => row.inviteCode === '000000').id.toString();
        const tree = await service.usersTree();
        expect(tree.invite).toEqual(expect.arrayContaining([
            { userId: rootId, parentId: null },
            { userId: buyerId, parentId: rootId },
            { userId: plainUserId, parentId: rootId },
        ]));
        expect(tree.market.map((edge) => edge.userId).sort()).toEqual([rootId, buyerId].sort());
        const buyer = tree.users.find((item) => item.userId === buyerId);
        const plain = tree.users.find((item) => item.userId === plainUserId);
        expect(buyer.identities).toEqual(['member']);
        expect(plain.identities).toEqual(['normal']);
        expect(buyer.wallets).toEqual({ withdrawable: 0, points: 0, consumption: 0 });
        expect(tree.filings[buyerId]).toHaveLength(1);
        expect(tree.filings[buyerId][0].sequence).toBe(1);
        expect(tree.unfiled[buyerId]).toHaveLength(1);
        expect(tree.unfiled[buyerId][0].units).toBe(1);
        expect(tree.unfiled[buyerId][0].amountFen).toBe(stage.locked.startupZoneUnitPriceFen);
        expect(tree.unfiled[plainUserId]).toBeUndefined();
    });
    it('returns a user ledger merged across wallets, newest first, capped by limit', async () => {
        const { stage, service } = buildSimulation(true);
        await stage.users.onModuleInit();
        const rootId = stage.db.user.rows.find((row) => row.inviteCode === '000000').id;
        let account = stage.db.walletAccount.rows.find((row) => row.userId === rootId && row.walletType === 'points');
        if (!account) {
            account = await stage.db.walletAccount.create({
                data: {
                    userId: rootId,
                    walletType: 'points',
                    balanceFen: 0n,
                    frozenFen: 0n,
                    updatedAt: new Date('2026-01-05T00:00:00.000Z'),
                },
            });
        }
        const base = Date.parse('2026-01-05T00:00:00.000Z');
        for (const [index, amount] of [100, 250, 400].entries()) {
            const at = new Date(base + index * 60_000);
            await stage.db.walletLedgerEntry.create({
                data: {
                    accountId: account.id,
                    userId: rootId,
                    walletType: index === 1 ? 'withdrawable' : 'points',
                    direction: 'credit',
                    amountFen: BigInt(amount),
                    balanceAfterFen: BigInt(amount),
                    bizType: 'order_payment',
                    bizId: `biz-${index}`,
                    sourceCode: null,
                    occurredAt: at,
                    createdAt: at,
                },
            });
        }
        const result = await service.userLedger({ userId: rootId, limit: 2 });
        expect(result.entries).toHaveLength(2);
        expect(result.entries.map((entry) => entry.bizId)).toEqual(['biz-2', 'biz-1']);
        expect(result.entries[0].amountFen).toBe(400);
        expect(result.entries[1].walletType).toBe('withdrawable');
    });
    it('advances day by day at configured clock times, ending at the target', async () => {
        const { stage, service, runnerCalls } = buildSimulation(true);
        await stage.users.onModuleInit();
        await service.setClock('2026-01-02T05:00:00.000Z');
        const advanced = await service.advance({ to: '2026-01-04T05:00:00.000Z' });
        expect(advanced.steps).toBe(7);
        expect(runnerCalls).toHaveLength(advanced.steps);
        const sorted = [...runnerCalls].sort();
        expect(runnerCalls).toEqual(sorted);
        expect(runnerCalls[0]).toBe('2026-01-02T15:59:00.000Z');
        expect(runnerCalls[1]).toBe('2026-01-02T16:01:00.000Z');
        expect(runnerCalls).toContain('2026-01-03T01:00:00.000Z');
        expect(runnerCalls[runnerCalls.length - 1]).toBe('2026-01-04T05:00:00.000Z');
        const status = await service.status();
        expect(status.clock.override).toBe('2026-01-04T05:00:00.000Z');
    });
    it('runs daily jobs at the configured clock time, not hardcoded slots', async () => {
        const { stage, service, runnerCalls } = buildSimulation(true, {
            locked: { ...(0, stage4_harness_1.stage4Locked)(), filingDailyCheckTime: '02:30' },
        });
        await stage.users.onModuleInit();
        await service.setClock('2026-01-02T05:00:00.000Z');
        await service.advance({ to: '2026-01-03T05:00:00.000Z' });
        expect(runnerCalls).toEqual([
            '2026-01-02T15:59:00.000Z',
            '2026-01-02T18:30:00.000Z',
            '2026-01-03T01:00:00.000Z',
            '2026-01-03T05:00:00.000Z',
        ]);
    });
    it('adds the cofounder payout clock as a daily slot', async () => {
        const { stage, service, runnerCalls } = buildSimulation(true);
        await stage.users.onModuleInit();
        await stage.db.adminSetting.create({
            data: {
                settingKey: cofounder_constants_1.COFOUNDER_SETTINGS_KEY,
                settingValue: JSON.stringify({
                    seatCap: 100,
                    userButtonOpen: false,
                    activationAmountFen: '0',
                    payoutMode: 'periodic',
                    schedule: {
                        cycle: 'daily',
                        time: '10:00',
                        weekday: 1,
                        monthDay: 1,
                        intervalDays: 1,
                        anchorDate: '2026-01-01',
                    },
                    poolThresholdFen: '0',
                    perPersonThresholdFen: '0',
                }),
                updatedAt: new Date(),
                updatedByAdminId: 1n,
            },
        });
        await service.setClock('2026-01-02T05:00:00.000Z');
        await service.advance({ to: '2026-01-03T05:00:00.000Z' });
        expect(runnerCalls).toEqual([
            '2026-01-02T15:59:00.000Z',
            '2026-01-02T16:01:00.000Z',
            '2026-01-03T01:00:00.000Z',
            '2026-01-03T02:00:00.000Z',
            '2026-01-03T05:00:00.000Z',
        ]);
    });
    it('rejects backward time and requires a clock start', async () => {
        const { stage, service } = buildSimulation(true);
        await stage.users.onModuleInit();
        await expect(service.advance({ to: '2026-02-01T00:00:00.000Z' })).rejects.toThrow('请先设置仿真时钟起点');
        await service.setClock('2026-01-10T00:00:00.000Z');
        await expect(service.advance({ to: '2026-01-09T00:00:00.000Z' })).rejects.toThrow('目标时刻必须晚于当前仿真时刻');
        await expect(service.advance({ to: '2027-01-10T00:00:00.000Z' })).rejects.toThrow('单次最多推进');
    });
});
//# sourceMappingURL=simulation-actions.spec.js.map