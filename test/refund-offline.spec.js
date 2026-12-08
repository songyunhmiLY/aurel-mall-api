"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const admin_refunds_controller_1 = require("../src/modules/orders/admin-refunds.controller");
const admin_settlement_compensations_controller_1 = require("../src/modules/orders/admin-settlement-compensations.controller");
const refunds_controller_1 = require("../src/modules/orders/refunds.controller");
describe('退款能力下线', () => {
    function expectGone(call) {
        expect(call).toThrow(common_1.GoneException);
        try {
            call();
        }
        catch (error) {
            expect(error.getStatus()).toBe(410);
        }
    }
    it('小程序端三个退款接口一律 410', () => {
        const controller = new refunds_controller_1.RefundsController();
        expectGone(() => controller.apply());
        expectGone(() => controller.list());
        expectGone(() => controller.detail());
    });
    it('管理端审核动作 410，但列表仍可读历史', async () => {
        const page = { items: [], total: 0, page: 1, pageSize: 20 };
        const refunds = { listAdmin: async () => page };
        const controller = new admin_refunds_controller_1.AdminRefundsController(refunds);
        expectGone(() => controller.approve());
        expectGone(() => controller.reject());
        await expect(controller.list()).resolves.toEqual(page);
    });
    it('补偿转退款 410，继续结算不受影响', () => {
        const compensations = {};
        const controller = new admin_settlement_compensations_controller_1.AdminSettlementCompensationsController(compensations);
        expectGone(() => controller.refund());
    });
});
//# sourceMappingURL=refund-offline.spec.js.map