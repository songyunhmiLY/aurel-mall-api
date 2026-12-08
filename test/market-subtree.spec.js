"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const network_admin_service_1 = require("../src/modules/rewards/admin/network-admin.service");
const market_performance_service_1 = require("../src/modules/rewards/market-performance.service");
const stage2_harness_1 = require("./support/stage2-harness");
describe('network admin market subtree', () => {
    function at(seconds) {
        return new Date(Date.UTC(2020, 0, 1, 0, 0, seconds));
    }
    function service(stage) {
        return new network_admin_service_1.NetworkAdminService(stage.db, new market_performance_service_1.MarketPerformanceService(stage.db));
    }
    async function rootId(stage) {
        await stage.users.onModuleInit();
        const root = stage.db.user.rows.find((row) => row.inviteCode === '000000');
        if (!root)
            throw new Error('missing root');
        return root.id;
    }
    it('returns the subtree rooted at the queried user with relative depths', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const root = await rootId(stage);
        const a = await (0, stage2_harness_1.loginBuyer)(stage, 'user-a', root);
        (0, stage2_harness_1.graftMarket)(stage.db, a, root, at(1));
        const b = await (0, stage2_harness_1.loginBuyer)(stage, 'user-b', root);
        (0, stage2_harness_1.graftMarket)(stage.db, b, root, at(2));
        const x = await (0, stage2_harness_1.loginBuyer)(stage, 'user-x', a);
        (0, stage2_harness_1.graftMarket)(stage.db, x, a, at(3));
        const result = await service(stage).marketSubtree(a, 5);
        expect(result.seated).toBe(true);
        expect(result.items.map((item) => [item.userId.toString(), item.depth])).toEqual([
            [a.toString(), 0],
            [x.toString(), 1],
        ]);
        expect(result.items[1].parentUserId).toBe(a);
        expect(result.items[1].slot).toBe(1);
        expect(result.items[1].childCount).toBe(0);
    });
    it('honors the depth limit', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const root = await rootId(stage);
        const a = await (0, stage2_harness_1.loginBuyer)(stage, 'user-a', root);
        (0, stage2_harness_1.graftMarket)(stage.db, a, root, at(1));
        const x = await (0, stage2_harness_1.loginBuyer)(stage, 'user-x', a);
        (0, stage2_harness_1.graftMarket)(stage.db, x, a, at(2));
        const y = await (0, stage2_harness_1.loginBuyer)(stage, 'user-y', x);
        (0, stage2_harness_1.graftMarket)(stage.db, y, x, at(3));
        const result = await service(stage).marketSubtree(a, 1);
        expect(result.items.map((item) => item.userId.toString())).toEqual([
            a.toString(),
            x.toString(),
        ]);
    });
    it('rejects invalid depth and unseated users', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const root = await rootId(stage);
        const a = await (0, stage2_harness_1.loginBuyer)(stage, 'user-a', root);
        await expect(service(stage).marketSubtree(a, 0)).rejects.toThrow(common_1.BadRequestException);
        await expect(service(stage).marketSubtree(a, 21)).rejects.toThrow(common_1.BadRequestException);
        const stranger = await (0, stage2_harness_1.loginBuyer)(stage, 'user-stranger', root);
        const result = await service(stage).marketSubtree(stranger, 5);
        expect(result.seated).toBe(false);
        expect(result.items).toEqual([]);
    });
});
//# sourceMappingURL=market-subtree.spec.js.map