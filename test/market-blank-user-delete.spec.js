"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const stage2_harness_1 = require("./support/stage2-harness");
describe('admin blank user deletion', () => {
    function at(seconds) {
        return new Date(Date.UTC(2020, 0, 1, 0, 0, seconds));
    }
    async function rootId(stage) {
        await stage.users.onModuleInit();
        const root = stage.db.user.rows.find((row) => row.inviteCode === '000000');
        if (!root) {
            throw new Error('missing root');
        }
        return root.id;
    }
    function inviteOf(db, userId) {
        return db.inviteTreeNode.rows.find((row) => row.userId === userId);
    }
    it('marks only blank users in list and detail views', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const root = await rootId(stage);
        const inviter = await (0, stage2_harness_1.loginBuyer)(stage, 'user-a', root);
        const view = await stage.adminUsers.createBlank(1n, { inviterId: inviter.toString() });
        const list = await stage.adminUsers.list({ page: 1, pageSize: 50 });
        expect(list.items.find((item) => item.id.toString() === view.userId)?.blankUser).toBe(true);
        expect(list.items.find((item) => item.id === inviter)?.blankUser).toBe(false);
        expect((await stage.adminUsers.get(inviter)).blankUser).toBe(false);
    });
    it('deletes an unseated blank user together with credential and invite relation', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const root = await rootId(stage);
        const inviter = await (0, stage2_harness_1.loginBuyer)(stage, 'user-a', root);
        const view = await stage.adminUsers.createBlank(1n, { inviterId: inviter.toString() });
        const userId = BigInt(view.userId);
        const result = await stage.adminUsers.deleteBlank(9n, userId);
        expect(result).toEqual({ deleted: true });
        expect(stage.db.user.rows.find((row) => row.id === userId)).toBeUndefined();
        expect(stage.db.userPasswordCredential.rows.find((row) => row.userId === userId)).toBeUndefined();
        expect(inviteOf(stage.db, userId)).toBeUndefined();
        expect((0, stage2_harness_1.marketNode)(stage.db, userId)).toBeNull();
        const audit = stage.db.marketTreeOperation.rows.at(-1);
        expect(audit.opType).toBe('delete-blank-user');
        expect(audit.sourceUserId).toBe(userId);
        const snapshot = JSON.parse(String(audit.snapshot));
        expect(snapshot.account).toBe(view.account);
        expect(snapshot.hadSeat).toBe(false);
    });
    it('deletes a seated childless blank user and frees the slot', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const root = await rootId(stage);
        const a = await (0, stage2_harness_1.loginBuyer)(stage, 'user-a', root);
        (0, stage2_harness_1.graftMarket)(stage.db, a, root, at(1));
        const b = await (0, stage2_harness_1.loginBuyer)(stage, 'user-b', a);
        (0, stage2_harness_1.graftMarket)(stage.db, b, a, at(2));
        const view = await stage.adminUsers.createBlank(1n, {
            inviterId: b.toString(),
            seatTargetUserId: b.toString(),
        });
        const userId = BigInt(view.userId);
        expect((0, stage2_harness_1.marketNode)(stage.db, userId)).not.toBeNull();
        expect(stage.db.marketTreeOpenSlot.rows.filter((row) => row.parentUserId === b)).toHaveLength(2);
        await stage.adminUsers.deleteBlank(9n, userId);
        expect((0, stage2_harness_1.marketNode)(stage.db, userId)).toBeNull();
        expect(inviteOf(stage.db, userId)).toBeUndefined();
        const parent = (0, stage2_harness_1.marketNode)(stage.db, b);
        expect(Number(parent.childCount)).toBe(0);
        const openSlots = stage.db.marketTreeOpenSlot.rows.filter((row) => row.parentUserId === b);
        expect(openSlots).toHaveLength(3);
        expect(openSlots.every((row) => Number(row.openCount) === 3)).toBe(true);
        const audit = stage.db.marketTreeOperation.rows.at(-1);
        expect(audit.opType).toBe('delete-blank-user');
        const snapshot = JSON.parse(String(audit.snapshot));
        expect(snapshot.hadSeat).toBe(true);
        expect(snapshot.seatParentUserId).toBe(b.toString());
    });
    it('rejects a blank user seated in the first two market levels', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const root = await rootId(stage);
        const a = await (0, stage2_harness_1.loginBuyer)(stage, 'user-a', root);
        (0, stage2_harness_1.graftMarket)(stage.db, a, root, at(1));
        const view = await stage.adminUsers.createBlank(1n, {
            inviterId: a.toString(),
            seatTargetUserId: a.toString(),
        });
        await expect(stage.adminUsers.deleteBlank(9n, BigInt(view.userId))).rejects.toThrow(/市场树前两层的用户受保护/);
        expect((0, stage2_harness_1.marketNode)(stage.db, BigInt(view.userId))).not.toBeNull();
    });
    it('rejects a blank user with invited children', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const root = await rootId(stage);
        const inviter = await (0, stage2_harness_1.loginBuyer)(stage, 'user-a', root);
        const first = await stage.adminUsers.createBlank(1n, { inviterId: inviter.toString() });
        await stage.adminUsers.createBlank(1n, { inviterId: first.userId });
        const before = stage.db.user.rows.length;
        await expect(stage.adminUsers.deleteBlank(9n, BigInt(first.userId))).rejects.toThrow(/存在邀请的下级会员/);
        expect(stage.db.user.rows.length).toBe(before);
        expect(stage.db.userPasswordCredential.rows.find((row) => String(row.userId) === first.userId)).toBeDefined();
    });
    it('rejects a blank user with an order record', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const root = await rootId(stage);
        const inviter = await (0, stage2_harness_1.loginBuyer)(stage, 'user-a', root);
        const view = await stage.adminUsers.createBlank(1n, { inviterId: inviter.toString() });
        stage.db.order.create({
            data: { userId: BigInt(view.userId), orderNo: 'T-DELETE-1', status: 'paid', zone: 'startup' },
        });
        await expect(stage.adminUsers.deleteBlank(9n, BigInt(view.userId))).rejects.toThrow(/存在订单记录/);
        expect(stage.db.user.rows.find((row) => String(row.id) === view.userId)).toBeDefined();
    });
    it('rejects a seated blank user whose market node has children', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const root = await rootId(stage);
        const a = await (0, stage2_harness_1.loginBuyer)(stage, 'user-a', root);
        (0, stage2_harness_1.graftMarket)(stage.db, a, root, at(1));
        const b = await (0, stage2_harness_1.loginBuyer)(stage, 'user-b', a);
        (0, stage2_harness_1.graftMarket)(stage.db, b, a, at(2));
        const first = await stage.adminUsers.createBlank(1n, {
            inviterId: b.toString(),
            seatTargetUserId: b.toString(),
        });
        const marketChild = await stage.adminUsers.createBlank(1n, { inviterId: b.toString() });
        await stage.db.$transaction((tx) => stage.trees.seatAt(tx, BigInt(marketChild.userId), BigInt(first.userId), at(2)));
        await expect(stage.adminUsers.deleteBlank(9n, BigInt(first.userId))).rejects.toThrow(/市场树中存在下级会员/);
        expect((0, stage2_harness_1.marketNode)(stage.db, BigInt(first.userId))).not.toBeNull();
    });
    it('rejects a blank user with a non-zero wallet balance', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const root = await rootId(stage);
        const inviter = await (0, stage2_harness_1.loginBuyer)(stage, 'user-a', root);
        const view = await stage.adminUsers.createBlank(1n, { inviterId: inviter.toString() });
        stage.db.walletAccount.create({
            data: { userId: BigInt(view.userId), walletType: 'withdrawable', balanceFen: 500n },
        });
        await expect(stage.adminUsers.deleteBlank(9n, BigInt(view.userId))).rejects.toThrow(/钱包余额不为零/);
    });
    it('rejects a blank user with reward ledger entries', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const root = await rootId(stage);
        const inviter = await (0, stage2_harness_1.loginBuyer)(stage, 'user-a', root);
        const view = await stage.adminUsers.createBlank(1n, { inviterId: inviter.toString() });
        stage.db.rewardLedgerEntry.create({
            data: {
                userId: BigInt(view.userId),
                rewardType: 'invite',
                bizType: 'order',
                bizId: '1',
                amountFen: 100n,
            },
        });
        await expect(stage.adminUsers.deleteBlank(9n, BigInt(view.userId))).rejects.toThrow(/存在奖励台账记录/);
    });
    it('rejects users that were not created as blank users', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const root = await rootId(stage);
        const buyer = await (0, stage2_harness_1.loginBuyer)(stage, 'user-a', root);
        await expect(stage.adminUsers.deleteBlank(9n, buyer)).rejects.toThrow(/只能删除后台创建的空白用户/);
        expect(stage.db.user.rows.find((row) => row.id === buyer)).toBeDefined();
    });
});
//# sourceMappingURL=market-blank-user-delete.spec.js.map