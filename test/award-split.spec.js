"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const award_split_1 = require("../src/modules/rewards/award-split");
const startup = { withdrawableBps: 8500, pointsBps: 500, consumptionBps: 1000 };
const mall = { withdrawableBps: 8500, pointsBps: 1000, consumptionBps: 500 };
describe('award integer split', () => {
    it('splits exact ratios and gives the remainder to the largest share', () => {
        expect((0, award_split_1.splitAwardFen)(10000n, startup)).toEqual({
            withdrawableFen: 8500n,
            pointsFen: 500n,
            consumptionFen: 1000n,
        });
        expect((0, award_split_1.splitAwardFen)(10000n, mall)).toEqual({
            withdrawableFen: 8500n,
            pointsFen: 1000n,
            consumptionFen: 500n,
        });
        expect((0, award_split_1.splitAwardFen)(1n, startup)).toEqual({
            withdrawableFen: 1n,
            pointsFen: 0n,
            consumptionFen: 0n,
        });
        const parts = (0, award_split_1.splitAwardFen)(5005n, startup);
        expect(parts.withdrawableFen + parts.pointsFen + parts.consumptionFen).toBe(5005n);
        expect(parts).toEqual({ withdrawableFen: 4255n, pointsFen: 250n, consumptionFen: 500n });
    });
    it('floors a ratio and returns zero for a non-positive base', () => {
        expect((0, award_split_1.applyBps)(100000n, 2000)).toBe(20000n);
        expect((0, award_split_1.applyBps)(101n, 3333)).toBe(33n);
        expect((0, award_split_1.applyBps)(0n, 500)).toBe(0n);
        expect((0, award_split_1.applyBps)(100n, 0)).toBe(0n);
    });
});
//# sourceMappingURL=award-split.spec.js.map