"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const trees_service_1 = require("../src/modules/rewards/trees/trees.service");
const stage2_harness_1 = require("./support/stage2-harness");
describe('market seating', () => {
    function at(seconds) {
        return new Date(Date.UTC(2020, 0, 1, 0, 0, seconds));
    }
    async function seatUnder(stage, userId) {
        await stage.db.$transaction(async (tx) => {
            await stage.trees.seat(tx, userId, stage.clock.current);
        });
    }
    it('keeps the pre-seeded root seated and fills the inviter first level from the left', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const rootId = await (async () => {
            await stage.users.onModuleInit();
            const root = stage.db.user.rows.find((row) => row.inviteCode === '000000');
            if (!root) {
                throw new Error('missing root');
            }
            expect(root.member).toBe(true);
            expect(root.seated).toBe(true);
            expect((0, stage2_harness_1.marketNode)(stage.db, root.id)?.parentUserId).toBeNull();
            return root.id;
        })();
        const first = await (0, stage2_harness_1.loginBuyer)(stage, 'a', rootId);
        const second = await (0, stage2_harness_1.loginBuyer)(stage, 'b', rootId);
        const third = await (0, stage2_harness_1.loginBuyer)(stage, 'c', rootId);
        stage.clock.current = at(1);
        await seatUnder(stage, first);
        stage.clock.current = at(2);
        await seatUnder(stage, second);
        stage.clock.current = at(3);
        await seatUnder(stage, third);
        const children = stage.db.marketTreeNode.rows
            .filter((row) => row.parentUserId === rootId)
            .sort((left, right) => left.placedAt.getTime() - right.placedAt.getTime() ||
            (left.id < right.id ? -1 : 1));
        expect(children.map((row) => row.userId)).toEqual([first, second, third]);
        expect(children.every((row) => row.depth === 1)).toBe(true);
        expect((0, stage2_harness_1.marketNode)(stage.db, first)).not.toHaveProperty('position');
    });
    it('prefers the same-level group with the most empty seats and breaks ties to the left', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const rootId = await (async () => {
            await stage.users.onModuleInit();
            return stage.db.user.rows.find((row) => row.inviteCode === '000000').id;
        })();
        const left = 8101n;
        const middle = 8102n;
        const right = 8103n;
        (0, stage2_harness_1.graftMarket)(stage.db, left, rootId, at(1));
        (0, stage2_harness_1.graftMarket)(stage.db, middle, rootId, at(2));
        (0, stage2_harness_1.graftMarket)(stage.db, right, rootId, at(3));
        (0, stage2_harness_1.graftMarket)(stage.db, 8201n, left, at(11));
        (0, stage2_harness_1.graftMarket)(stage.db, 8202n, left, at(12));
        (0, stage2_harness_1.graftMarket)(stage.db, 8301n, right, at(13));
        const buyer = await (0, stage2_harness_1.loginBuyer)(stage, 'most-empty', rootId);
        stage.clock.current = at(20);
        await seatUnder(stage, buyer);
        expect((0, stage2_harness_1.marketNode)(stage.db, buyer)?.parentUserId).toBe(middle);
        const tied = await (0, stage2_harness_1.loginBuyer)(stage, 'tie-left', rootId);
        (0, stage2_harness_1.graftMarket)(stage.db, 8401n, middle, at(21));
        (0, stage2_harness_1.graftMarket)(stage.db, 8402n, middle, at(22));
        (0, stage2_harness_1.graftMarket)(stage.db, 8403n, right, at(23));
        stage.clock.current = at(30);
        await seatUnder(stage, tied);
        expect((0, stage2_harness_1.marketNode)(stage.db, tied)?.parentUserId).toBe(left);
        const leftChildren = stage.db.marketTreeNode.rows
            .filter((row) => row.parentUserId === left)
            .sort((a, b) => Number(a.placedAt.getTime()) - Number(b.placedAt.getTime()));
        expect(leftChildren.map((row) => row.userId)).toEqual([8201n, 8202n, tied]);
    });
    it('searches the next level after the current level is full and stays inside the inviter subtree', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        await stage.users.onModuleInit();
        const rootId = stage.db.user.rows.find((row) => row.inviteCode === '000000').id;
        const level1 = [8301n, 8302n, 8303n];
        level1.forEach((id, index) => (0, stage2_harness_1.graftMarket)(stage.db, id, rootId, at(index + 1)));
        const level2 = [];
        for (const parent of level1) {
            for (let slot = 0; slot < 3; slot += 1) {
                const id = 8400n + BigInt(level2.length + 1);
                (0, stage2_harness_1.graftMarket)(stage.db, id, parent, at(10 + level2.length));
                level2.push(id);
            }
        }
        const deep = await (0, stage2_harness_1.loginBuyer)(stage, 'deep', rootId);
        stage.clock.current = at(40);
        await seatUnder(stage, deep);
        expect((0, stage2_harness_1.marketNode)(stage.db, deep)?.parentUserId).toBe(level2[0]);
        expect((0, stage2_harness_1.marketNode)(stage.db, deep)?.depth).toBe(3);
        expect((0, stage2_harness_1.parentChain)(stage.db, deep)).toContain(rootId);
        const inviter = 8500n;
        (0, stage2_harness_1.graftMarket)(stage.db, inviter, rootId, at(50));
        const direct = await (0, stage2_harness_1.loginBuyer)(stage, 'under-inviter', inviter);
        stage.clock.current = at(51);
        await seatUnder(stage, direct);
        expect((0, stage2_harness_1.marketNode)(stage.db, direct)?.parentUserId).toBe(inviter);
        expect((0, stage2_harness_1.parentChain)(stage.db, direct)[0]).toBe(inviter);
        const fullInviter = 8700n;
        (0, stage2_harness_1.graftMarket)(stage.db, fullInviter, rootId, at(52));
        for (let slot = 0; slot < 3; slot += 1) {
            (0, stage2_harness_1.graftMarket)(stage.db, 8600n + BigInt(slot), fullInviter, at(60 + slot));
        }
        const nested = await (0, stage2_harness_1.loginBuyer)(stage, 'nested', fullInviter);
        stage.clock.current = at(70);
        await seatUnder(stage, nested);
        expect((0, stage2_harness_1.marketNode)(stage.db, nested)?.parentUserId).toBe(8600n);
        expect((0, stage2_harness_1.parentChain)(stage.db, nested)).toEqual([8600n, fullInviter, rootId]);
        expect((0, stage2_harness_1.marketNode)(stage.db, nested)?.parentUserId).not.toBe(rootId);
    });
    it('keeps the first seat when the same user pays the startup zone again', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        await stage.users.onModuleInit();
        const rootId = stage.db.user.rows.find((row) => row.inviteCode === '000000').id;
        const buyer = await (0, stage2_harness_1.loginBuyer)(stage, 'repeat', rootId);
        stage.clock.current = at(1);
        await seatUnder(stage, buyer);
        const first = (0, stage2_harness_1.marketNode)(stage.db, buyer);
        expect(first?.parentUserId).toBe(rootId);
        expect(first?.slot).toBe(1);
        const stamped = stage.db.user.rows.find((row) => row.id === buyer).updatedAt;
        (0, stage2_harness_1.graftMarket)(stage.db, 8801n, rootId, at(10));
        (0, stage2_harness_1.graftMarket)(stage.db, 8802n, rootId, at(11));
        stage.clock.current = at(20);
        await seatUnder(stage, buyer);
        const after = (0, stage2_harness_1.marketNode)(stage.db, buyer);
        expect(after?.id).toBe(first?.id);
        expect(after?.parentUserId).toBe(rootId);
        expect(after?.slot).toBe(1);
        expect(after?.depth).toBe(first?.depth);
        expect(stage.db.marketTreeNode.rows.filter((row) => row.userId === buyer)).toHaveLength(1);
        expect(stage.db.user.rows.find((row) => row.id === buyer).updatedAt).toEqual(stamped);
    });
});
describe('seat conflict routing', () => {
    it('reads the user unique index as already seated and the slot index as retry', () => {
        expect((0, trees_service_1.isUserSeatConflict)({ code: 'P2002', meta: { target: 'market_tree_user_id_uq' } })).toBe(true);
        expect((0, trees_service_1.isUserSeatConflict)({ code: 'P2002', meta: { target: ['user_id'] } })).toBe(true);
        expect((0, trees_service_1.isUserSeatConflict)({ code: 'P2002', meta: { target: 'market_tree_parent_slot_uq' } })).toBe(false);
        expect((0, trees_service_1.isUserSeatConflict)({ code: 'P2002', meta: { target: ['parent_user_id', 'slot'] } })).toBe(false);
        expect((0, trees_service_1.isUserSeatConflict)({ code: 'P2002', meta: {} })).toBe(false);
        expect((0, trees_service_1.isUserSeatConflict)(new Error('boom'))).toBe(false);
    });
});
//# sourceMappingURL=market-placement.spec.js.map