"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const catalog_constants_1 = require("../src/modules/catalog/catalog.constants");
const messages_service_1 = require("../src/modules/messages/messages.service");
const order_timeout_service_1 = require("../src/modules/orders/order-timeout.service");
const stage2_harness_1 = require("./support/stage2-harness");
function timeoutsOf(stage) {
    return new order_timeout_service_1.OrderTimeoutService(stage.db, stage.clock, stage.wallet, stage.env, new messages_service_1.MessagesService(stage.db, stage.clock));
}
function advance(stage, minutes) {
    stage.clock.current = new Date(stage.clock.current.getTime() + minutes * 60_000);
}
function orderRow(stage, orderId) {
    const row = stage.db.order.rows.find((item) => item.id === orderId);
    if (!row) {
        throw new Error('missing order');
    }
    return row;
}
function heldOf(stage, orderId) {
    return stage.db.walletHold.rows.filter((row) => row.orderId === orderId && row.status === 'held');
}
function frozenConsumption(stage, userId) {
    const account = stage.db.walletAccount.rows.find((row) => row.userId === userId && row.walletType === 'consumption');
    return account ? Number(account.frozenFen) : 0;
}
function paymentOf(stage, orderId) {
    return stage.db.payment.rows.filter((row) => row.orderId === orderId).at(-1);
}
describe('order timeout close', () => {
    async function pendingOrder(stage, name) {
        const rootId = await (0, stage2_harness_1.boot)(stage);
        const buyer = await (0, stage2_harness_1.loginBuyer)(stage, name, rootId);
        const buyerRow = stage.db.user.rows.find((row) => row.id === buyer);
        if (!buyerRow) {
            throw new Error('missing buyer');
        }
        buyerRow.member = true;
        await (0, stage2_harness_1.credit)(stage, buyer, 'consumption', 300);
        const addressId = await (0, stage2_harness_1.addressOf)(stage, buyer);
        const created = await stage.catalog.create({
            zone: catalog_constants_1.PRODUCT_ZONE_MALL,
            name: `${name}-商品`,
            freightFen: 0,
            priceFen: 1000,
            pvFen: 1000,
            stockQuantity: 10,
            status: 'on',
        });
        const order = await stage.orders.create(buyer, {
            zone: catalog_constants_1.PRODUCT_ZONE_MALL,
            addressId,
            items: [{ productId: created.product.id, quantity: 1 }],
        });
        const started = await stage.orders.pay(buyer, order.id);
        expect(started.wechat?.payNo).toBeTruthy();
        return { buyer, orderId: order.id };
    }
    it('closes an unpaid order after the window, releasing holds and failing the payment', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const { buyer, orderId } = await pendingOrder(stage, 'timeout-close');
        const timeouts = timeoutsOf(stage);
        expect(heldOf(stage, orderId).length).toBeGreaterThan(0);
        expect(frozenConsumption(stage, buyer)).toBeGreaterThan(0);
        advance(stage, 10);
        expect(await timeouts.closeExpired()).toBe(0);
        expect(orderRow(stage, orderId).status).toBe('pending_payment');
        advance(stage, 6);
        expect(await timeouts.closeExpired()).toBe(1);
        expect(orderRow(stage, orderId).status).toBe('closed');
        expect(orderRow(stage, orderId).closedAt).toBeTruthy();
        expect(heldOf(stage, orderId)).toHaveLength(0);
        expect(frozenConsumption(stage, buyer)).toBe(0);
        expect(paymentOf(stage, orderId)).toMatchObject({ status: 'failed', activeSlot: null });
        advance(stage, 60);
        expect(await timeouts.closeExpired()).toBe(0);
    });
    it('never closes an order that has a compensation record', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const { buyer, orderId } = await pendingOrder(stage, 'timeout-compensation');
        stage.db.walletAccount.update({
            where: { userId: buyer, walletType: 'consumption' },
            data: { balanceFen: 0n },
        });
        const payment = paymentOf(stage, orderId);
        await stage.wechatPay.simulateSuccess(String(payment.payNo));
        expect(orderRow(stage, orderId).status).toBe('pending_payment');
        expect(stage.db.settlementCompensation.rows).toHaveLength(1);
        expect(heldOf(stage, orderId).length).toBeGreaterThan(0);
        advance(stage, 120);
        expect(await timeoutsOf(stage).closeExpired()).toBe(0);
        expect(orderRow(stage, orderId).status).toBe('pending_payment');
        expect(heldOf(stage, orderId).length).toBeGreaterThan(0);
    });
    it('leaves paid orders alone and does nothing when the window is disabled', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const { orderId } = await pendingOrder(stage, 'timeout-paid');
        const payment = paymentOf(stage, orderId);
        await stage.wechatPay.simulateSuccess(String(payment.payNo));
        expect(orderRow(stage, orderId).status).toBe('paid');
        advance(stage, 120);
        expect(await timeoutsOf(stage).closeExpired()).toBe(0);
        expect(orderRow(stage, orderId).status).toBe('paid');
        stage.env.orderPaymentTimeoutMinutes = 0;
        expect(await timeoutsOf(stage).closeExpired()).toBe(0);
    });
});
//# sourceMappingURL=order-timeout.spec.js.map