"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const trees_admin_service_1 = require("../src/modules/rewards/trees/trees-admin.service");
const stage2_harness_1 = require("./support/stage2-harness");
describe('market tree admin operations', () => {
    function at(seconds) {
        return new Date(Date.UTC(2020, 0, 1, 0, 0, seconds));
    }
    function dec2019(day) {
        return new Date(Date.UTC(2019, 11, day, 3, 0, 0));
    }
    function service(stage) {
        return new trees_admin_service_1.TreesAdminService(stage.db, stage.clock, stage.trees);
    }
    async function rootId(stage) {
        await stage.users.onModuleInit();
        const root = stage.db.user.rows.find((row) => row.inviteCode === '000000');
        if (!root) {
            throw new Error('missing root');
        }
        return root.id;
    }
    async function buildTwoMarkets(stage) {
        const root = await rootId(stage);
        const a = await (0, stage2_harness_1.loginBuyer)(stage, 'user-a', root);
        (0, stage2_harness_1.graftMarket)(stage.db, a, root, at(1));
        const b = await (0, stage2_harness_1.loginBuyer)(stage, 'user-b', root);
        (0, stage2_harness_1.graftMarket)(stage.db, b, root, at(2));
        return { root, a, b };
    }
    function openPeriod(stage) {
        stage.db.positionDividendPeriod.create({
            data: {
                performanceMonth: '2019-12',
                payoutDate: '2020-01-16',
                status: 'open',
                mallPvFen: null,
                autoPaidAt: null,
                createdAt: dec2019(1),
                updatedAt: dec2019(1),
            },
        });
    }
    it('moves a whole subtree and keeps paths, depths, counts and open slots consistent', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const admin = service(stage);
        const { root, a, b } = await buildTwoMarkets(stage);
        const x = await (0, stage2_harness_1.loginBuyer)(stage, 'user-x', root);
        (0, stage2_harness_1.graftMarket)(stage.db, x, a, at(3));
        const x1 = await (0, stage2_harness_1.loginBuyer)(stage, 'user-x1', x);
        (0, stage2_harness_1.graftMarket)(stage.db, x1, x, at(4));
        const preview = await admin.previewMove(x, b);
        expect(preview.ok).toBe(true);
        expect(preview.subtreeSize).toBe(2);
        expect(preview.blockers).toEqual([]);
        const result = await admin.move(1n, x, b, 'move');
        expect(result.movedCount).toBe(2);
        const nodeX = (0, stage2_harness_1.marketNode)(stage.db, x);
        expect(nodeX?.parentUserId).toBe(b);
        expect(nodeX?.slot).toBe(1);
        expect(nodeX?.depth).toBe(2);
        expect(nodeX?.path).toBe(`/${root.toString()}/${b.toString()}/${x.toString()}/`);
        const nodeX1 = (0, stage2_harness_1.marketNode)(stage.db, x1);
        expect(nodeX1?.depth).toBe(3);
        expect(nodeX1?.path).toBe(`/${root.toString()}/${b.toString()}/${x.toString()}/${x1.toString()}/`);
        const nodeA = (0, stage2_harness_1.marketNode)(stage.db, a);
        const nodeB = (0, stage2_harness_1.marketNode)(stage.db, b);
        expect(nodeA?.childCount).toBe(0);
        expect(nodeB?.childCount).toBe(1);
        const openRows = stage.db.marketTreeOpenSlot.rows;
        expect(openRows.filter((row) => row.parentUserId === a)).toHaveLength(3);
        expect(openRows.filter((row) => row.parentUserId === b)).toHaveLength(2);
        const xOpenRows = openRows.filter((row) => row.parentUserId === x);
        expect(xOpenRows).toHaveLength(2);
        expect(xOpenRows.every((row) => row.parentPath === nodeX?.path)).toBe(true);
        const x1OpenRows = openRows.filter((row) => row.parentUserId === x1);
        expect(x1OpenRows.every((row) => row.parentPath === nodeX1?.path)).toBe(true);
        const audit = stage.db.marketTreeOperation.rows[0];
        expect(audit.opType).toBe('move');
        expect(audit.subtreeSize).toBe(2);
        const snapshot = JSON.parse(String(audit.snapshot));
        expect(snapshot.members).toHaveLength(2);
        expect(snapshot.members[0].parentUserId).toBe(a.toString());
    });
    it('records remove as the audit op type', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const admin = service(stage);
        const { root, a, b } = await buildTwoMarkets(stage);
        void a;
        const x = await (0, stage2_harness_1.loginBuyer)(stage, 'user-x', root);
        (0, stage2_harness_1.graftMarket)(stage.db, x, a, at(3));
        await admin.move(1n, x, b, 'remove');
        expect(stage.db.marketTreeOperation.rows[0].opType).toBe('remove');
    });
    it('rejects when a subtree member was invited from outside the moved subtree', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const admin = service(stage);
        const { root, a, b } = await buildTwoMarkets(stage);
        void root;
        const x = await (0, stage2_harness_1.loginBuyer)(stage, 'user-x', root);
        (0, stage2_harness_1.graftMarket)(stage.db, x, a, at(3));
        const x1 = await (0, stage2_harness_1.loginBuyer)(stage, 'user-x1', a);
        (0, stage2_harness_1.graftMarket)(stage.db, x1, x, at(4));
        const preview = await admin.previewMove(x, b);
        expect(preview.ok).toBe(false);
        expect(preview.blockers[0]).toContain('邀请者在要移出的市场之外');
        await expect(admin.move(1n, x, b, 'move')).rejects.toThrow(common_1.BadRequestException);
        expect((0, stage2_harness_1.marketNode)(stage.db, x)?.parentUserId).toBe(a);
    });
    it('rejects when the source inviter is not on the target ancestor chain', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const admin = service(stage);
        const root = await rootId(stage);
        const c = await (0, stage2_harness_1.loginBuyer)(stage, 'user-c', root);
        (0, stage2_harness_1.graftMarket)(stage.db, c, root, at(1));
        const d = await (0, stage2_harness_1.loginBuyer)(stage, 'user-d', c);
        (0, stage2_harness_1.graftMarket)(stage.db, d, c, at(2));
        const b = await (0, stage2_harness_1.loginBuyer)(stage, 'user-b2', root);
        (0, stage2_harness_1.graftMarket)(stage.db, b, root, at(3));
        const s = await (0, stage2_harness_1.loginBuyer)(stage, 'user-s', c);
        (0, stage2_harness_1.graftMarket)(stage.db, s, d, at(4));
        const preview = await admin.previewMove(s, b);
        expect(preview.ok).toBe(false);
        expect(preview.blockers[0]).toContain('邀请者不在目标上级的祖先链上');
    });
    it('rejects moving a market into its own subtree', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const admin = service(stage);
        const { a } = await buildTwoMarkets(stage);
        const x = await (0, stage2_harness_1.loginBuyer)(stage, 'user-x', a);
        (0, stage2_harness_1.graftMarket)(stage.db, x, a, at(3));
        const preview = await admin.previewMove(a, x);
        expect(preview.ok).toBe(false);
        expect(preview.blockers[0]).toContain('不能移动');
        await expect(admin.move(1n, a, x, 'move')).rejects.toThrow(common_1.BadRequestException);
    });
    it('rejects a full target and requires removing one market first', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const admin = service(stage);
        const { root, a, b } = await buildTwoMarkets(stage);
        void root;
        for (const name of ['fill-1', 'fill-2', 'fill-3']) {
            const child = await (0, stage2_harness_1.loginBuyer)(stage, name, b);
            (0, stage2_harness_1.graftMarket)(stage.db, child, b, at(10));
        }
        const x = await (0, stage2_harness_1.loginBuyer)(stage, 'user-x', a);
        (0, stage2_harness_1.graftMarket)(stage.db, x, a, at(20));
        const preview = await admin.previewMove(x, b);
        expect(preview.ok).toBe(false);
        expect(preview.blockers[0]).toContain('已满 3 个下级');
        await expect(admin.move(1n, x, b, 'move')).rejects.toThrow(common_1.BadRequestException);
        expect((0, stage2_harness_1.marketNode)(stage.db, x)?.parentUserId).toBe(a);
    });
    it('blocks moves while an open dividend period has unsettled performance in the subtree', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const admin = service(stage);
        const { root, a, b } = await buildTwoMarkets(stage);
        void a;
        const x = await (0, stage2_harness_1.loginBuyer)(stage, 'user-x', root);
        (0, stage2_harness_1.graftMarket)(stage.db, x, b, at(3));
        openPeriod(stage);
        stage.clock.current = at(30);
        await admin.move(1n, x, b, 'move');
        expect((0, stage2_harness_1.marketNode)(stage.db, x)?.parentUserId).toBe(b);
        const stage2 = (0, stage2_harness_1.buildStage2)();
        const admin2 = service(stage2);
        const scene = await buildTwoMarkets(stage2);
        const y = await (0, stage2_harness_1.loginBuyer)(stage2, 'user-y', scene.root);
        (0, stage2_harness_1.graftMarket)(stage2.db, y, scene.a, at(3));
        openPeriod(stage2);
        stage2.db.order.create({
            data: {
                orderNo: 'O-GATE-1',
                userId: y,
                zone: 'startup',
                status: 'paid',
                payAmountFen: 200000,
                goodsTotalFen: 200000,
                pvFen: 0,
                paidAt: dec2019(15),
                createdAt: dec2019(15),
                updatedAt: dec2019(15),
            },
        });
        const preview = await admin2.previewMove(y, scene.b);
        expect(preview.gate.blocked).toBe(true);
        expect(preview.gate.performanceMonth).toBe('2019-12');
        await expect(admin2.move(1n, y, scene.b, 'move')).rejects.toThrow(common_1.ConflictException);
        expect((0, stage2_harness_1.marketNode)(stage2.db, y)?.parentUserId).toBe(scene.a);
        const stage3 = (0, stage2_harness_1.buildStage2)();
        const admin3 = service(stage3);
        const scene3 = await buildTwoMarkets(stage3);
        const z = await (0, stage2_harness_1.loginBuyer)(stage3, 'user-z', scene3.root);
        (0, stage2_harness_1.graftMarket)(stage3.db, z, scene3.a, at(3));
        openPeriod(stage3);
        stage3.db.userPosition.create({
            data: {
                userId: z,
                positionId: 1n,
                status: 'active',
                grantedAt: dec2019(10),
                revokedAt: null,
                createdAt: dec2019(10),
                updatedAt: dec2019(10),
            },
        });
        await expect(admin3.move(1n, z, scene3.b, 'move')).rejects.toThrow(common_1.ConflictException);
    });
    it('seats an unseated member under a chosen node inside the inviter subtree', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const admin = service(stage);
        const { a } = await buildTwoMarkets(stage);
        const y = await (0, stage2_harness_1.loginBuyer)(stage, 'user-y', a);
        const preview = await admin.previewSeat(y, a);
        expect(preview.ok).toBe(true);
        expect(preview.user?.seated).toBe(false);
        const result = await admin.seat(1n, y, a);
        expect(result.slot).toBe(1);
        const node = (0, stage2_harness_1.marketNode)(stage.db, y);
        expect(node?.parentUserId).toBe(a);
        expect(node?.depth).toBe(2);
        const userRow = stage.db.user.rows.find((row) => row.id === y);
        expect(userRow?.member).toBe(true);
        expect(userRow?.seated).toBe(true);
        expect(typeof userRow?.inviteCode).toBe('string');
        expect(stage.db.marketTreeOperation.rows[0]?.opType).toBe('seat');
    });
    it('rejects seating to a node outside the inviter subtree', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const admin = service(stage);
        const { a, b } = await buildTwoMarkets(stage);
        const y = await (0, stage2_harness_1.loginBuyer)(stage, 'user-y', a);
        const preview = await admin.previewSeat(y, b);
        expect(preview.ok).toBe(false);
        expect(preview.blockers[0]).toContain('邀请者的市场范围');
        await expect(admin.seat(1n, y, b)).rejects.toThrow(common_1.BadRequestException);
        expect((0, stage2_harness_1.marketNode)(stage.db, y)).toBeNull();
    });
    it('rejects seating to a full target', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const admin = service(stage);
        const { root, a, b } = await buildTwoMarkets(stage);
        void a;
        for (const name of ['fill-1', 'fill-2', 'fill-3']) {
            const child = await (0, stage2_harness_1.loginBuyer)(stage, name, root);
            (0, stage2_harness_1.graftMarket)(stage.db, child, b, at(10));
        }
        const y = await (0, stage2_harness_1.loginBuyer)(stage, 'user-y', root);
        const preview = await admin.previewSeat(y, b);
        expect(preview.ok).toBe(false);
        expect(preview.blockers[0]).toContain('已满 3 个下级');
    });
    it('looks up users by id and invite code', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const admin = service(stage);
        const { a, root } = await buildTwoMarkets(stage);
        const byId = await admin.lookup(a.toString());
        expect(byId?.seated).toBe(true);
        const byCode = await admin.lookup('000000');
        expect(byCode?.userId).toBe(root.toString());
    });
});
//# sourceMappingURL=market-tree-admin.spec.js.map