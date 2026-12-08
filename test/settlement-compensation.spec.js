"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const catalog_constants_1 = require("../src/modules/catalog/catalog.constants");
const stage2_harness_1 = require("./support/stage2-harness");
describe('settlement compensation', () => {
    async function startupProduct(stage, name, stock) {
        const created = await stage.catalog.create({
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            name,
            freightFen: 0,
            stockQuantity: stock,
            status: 'on',
        });
        return created.product;
    }
    function compRows(stage) {
        return stage.db.settlementCompensation.rows;
    }
    function orderRow(stage, orderId) {
        const row = stage.db.order.rows.find((item) => item.id === orderId);
        if (!row) {
            throw new Error('missing order');
        }
        return row;
    }
    function cashRows(stage) {
        return stage.db.cashLedgerEntry.rows;
    }
    it('registers a compensation when settlement fails, then finishes after the balance is restored', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const rootId = await (0, stage2_harness_1.boot)(stage);
        const buyer = await (0, stage2_harness_1.loginBuyer)(stage, 'comp-shortfall', rootId);
        const addressId = await (0, stage2_harness_1.addressOf)(stage, buyer);
        const product = await startupProduct(stage, '创业补偿甲', 4);
        await (0, stage2_harness_1.credit)(stage, buyer, 'points', 1000);
        const created = await stage.orders.create(buyer, {
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            addressId,
            items: [{ productId: product.id, quantity: 2 }],
        });
        const started = await stage.orders.pay(buyer, created.id);
        expect(started.wechat?.payNo).toBeTruthy();
        expect(started.order.pointsFen).toBe(1000);
        expect(started.order.wechatFen).toBe(1000);
        stage.db.walletAccount.update({
            where: { userId: buyer, walletType: 'points' },
            data: { balanceFen: 0n },
        });
        const paid = await stage.wechatPay.simulateSuccess(started.wechat.payNo);
        expect(paid.status).toBe('success');
        expect(orderRow(stage, created.id).status).toBe('pending_payment');
        const rows = compRows(stage);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
            orderId: created.id,
            payNo: started.wechat.payNo,
            amountFen: 1000,
            status: 'auto_retry',
            failReason: 'wallet_shortfall',
        });
        const flagged = await stage.orders.getForUser(buyer, created.id);
        expect(flagged.settlementPending).toBe(true);
        expect(flagged.compensationId).toBe(rows[0].id.toString());
        expect(rows[0].lastError).toBe('钱包份额不足');
        expect(cashRows(stage).filter((row) => row.bizType === 'order_wechat' && row.direction === 'inflow')).toHaveLength(1);
        await expect(stage.orders.pay(buyer, created.id)).rejects.toBeInstanceOf(common_1.ConflictException);
        await stage.wechatPay.simulateSuccess(started.wechat.payNo);
        expect(compRows(stage)).toHaveLength(1);
        expect(cashRows(stage).filter((row) => row.bizType === 'order_wechat')).toHaveLength(1);
        const flipped = await stage.compensations.retryOne(rows[0].id);
        expect(flipped.status).toBe('awaiting_operation');
        stage.db.walletAccount.update({
            where: { userId: buyer, walletType: 'points' },
            data: { balanceFen: 1000n },
        });
        const view = await stage.compensations.retryOne(rows[0].id);
        expect(view.status).toBe('completed');
        expect(orderRow(stage, created.id).status).toBe('paid');
        const restored = await stage.orders.getForUser(buyer, created.id);
        expect(restored.settlementPending).toBe(false);
        expect(restored.compensationId).toBeNull();
        expect((0, stage2_harness_1.marketNode)(stage.db, buyer)?.parentUserId).toBe(rootId);
        expect(cashRows(stage).filter((row) => row.bizType === 'order_wechat' && row.direction === 'inflow')).toHaveLength(1);
        expect(stage.hook.events).toHaveLength(1);
    });
    it('revives a closed order that WeChat already charged, via the scheduled retry', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const rootId = await (0, stage2_harness_1.boot)(stage);
        const buyer = await (0, stage2_harness_1.loginBuyer)(stage, 'comp-cancelled', rootId);
        const addressId = await (0, stage2_harness_1.addressOf)(stage, buyer);
        const product = await startupProduct(stage, '创业补偿乙', 4);
        const created = await stage.orders.create(buyer, {
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            addressId,
            items: [{ productId: product.id, quantity: 1 }],
        });
        const started = await stage.orders.pay(buyer, created.id);
        stage.db.order.update({
            where: { id: created.id },
            data: { status: 'closed', closedAt: stage.clock.current },
        });
        await stage.wechatPay.simulateSuccess(started.wechat.payNo);
        expect(compRows(stage)).toHaveLength(1);
        expect(compRows(stage)[0]).toMatchObject({
            status: 'auto_retry',
            failReason: 'order_cancelled',
        });
        expect(orderRow(stage, created.id).status).toBe('closed');
        const attempted = await stage.compensations.runDue();
        expect(attempted).toBe(1);
        expect(orderRow(stage, created.id).status).toBe('paid');
        expect(compRows(stage)[0].status).toBe('completed');
        expect(stage.db.payment.rows.find((row) => row.payNo === started.wechat.payNo)?.status).toBe('success');
    });
    it('moves to awaiting_operation on wallet shortfall and completes via forced settlement', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const rootId = await (0, stage2_harness_1.boot)(stage);
        const buyer = await (0, stage2_harness_1.loginBuyer)(stage, 'comp-shortfall', rootId);
        const addressId = await (0, stage2_harness_1.addressOf)(stage, buyer);
        const product = await startupProduct(stage, '创业补偿丙', 4);
        await (0, stage2_harness_1.credit)(stage, buyer, 'points', 1000);
        const created = await stage.orders.create(buyer, {
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            addressId,
            items: [{ productId: product.id, quantity: 2 }],
        });
        const started = await stage.orders.pay(buyer, created.id);
        expect(started.order.pointsFen).toBe(1000);
        expect(started.order.wechatFen).toBe(1000);
        stage.db.order.update({
            where: { id: created.id },
            data: { status: 'closed', closedAt: stage.clock.current },
        });
        await stage.wechatPay.simulateSuccess(started.wechat.payNo);
        expect(compRows(stage)).toHaveLength(1);
        await stage.db.$transaction(async (tx) => {
            await stage.wallet.releaseHolds(tx, created.id, stage.clock.current);
        });
        stage.db.walletAccount.update({
            where: { userId: buyer, walletType: 'points' },
            data: { balanceFen: 0n, frozenFen: 0n },
        });
        const short = await stage.compensations.retryOne(compRows(stage)[0].id);
        expect(short.status).toBe('awaiting_operation');
        expect(short.failReason).toBe('wallet_shortfall');
        expect(orderRow(stage, created.id).status).toBe('closed');
        const done = await stage.compensations.forceComplete(compRows(stage)[0].id, 1n);
        expect(done.view.status).toBe('completed');
        expect(done.note).toContain('积分');
        expect(orderRow(stage, created.id).status).toBe('paid');
        const balances = await stage.wallet.getBalances(buyer);
        expect(balances.points.balanceFen).toBe(0n);
        const subsidy = stage.db.walletLedgerEntry.rows.filter((row) => row.userId === buyer && row.bizType === 'compensation_subsidy');
        expect(subsidy).toHaveLength(0);
        expect(compRows(stage)[0].operatorAdminId).toBe(1n);
    });
    it('refunds the wechat portion and releases holds when the admin chooses refund', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const rootId = await (0, stage2_harness_1.boot)(stage);
        const buyer = await (0, stage2_harness_1.loginBuyer)(stage, 'comp-refund', rootId);
        const addressId = await (0, stage2_harness_1.addressOf)(stage, buyer);
        const product = await startupProduct(stage, '创业补偿丁', 4);
        await (0, stage2_harness_1.credit)(stage, buyer, 'withdrawable', 1000);
        const created = await stage.orders.create(buyer, {
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            addressId,
            items: [{ productId: product.id, quantity: 2 }],
        });
        const started = await stage.orders.pay(buyer, created.id);
        expect(started.order.withdrawableFen).toBe(1000);
        stage.db.order.update({
            where: { id: created.id },
            data: { status: 'closed', closedAt: stage.clock.current },
        });
        await stage.wechatPay.simulateSuccess(started.wechat.payNo);
        const view = await stage.compensations.refund(compRows(stage)[0].id, 9n);
        expect(view.status).toBe('refunded');
        expect(compRows(stage)[0]).toMatchObject({ status: 'refunded', operatorAdminId: 9n });
        expect((await stage.wallet.getBalances(buyer)).withdrawable.balanceFen).toBe(1000n);
        expect(cashRows(stage).filter((row) => row.bizType === 'wechat_refund' && row.direction === 'outflow')).toHaveLength(1);
        expect(orderRow(stage, created.id).status).toBe('closed');
    });
    it('force-completes a mall order, deducting the shortfall to empty', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const rootId = await (0, stage2_harness_1.boot)(stage);
        const buyer = await (0, stage2_harness_1.loginBuyer)(stage, 'force-mall', rootId);
        const addressId = await (0, stage2_harness_1.addressOf)(stage, buyer);
        const entry = await stage.orders.create(buyer, {
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            addressId,
            items: [{ productId: (await startupProduct(stage, '创业装F', 1)).id, quantity: 1 }],
        });
        const entryPay = await stage.orders.pay(buyer, entry.id);
        if (entryPay.wechat) {
            await stage.wechatPay.simulateSuccess(entryPay.wechat.payNo);
        }
        expect((0, stage2_harness_1.marketNode)(stage.db, buyer)).not.toBeNull();
        const mall = await stage.catalog.create({
            zone: catalog_constants_1.PRODUCT_ZONE_MALL,
            name: '会员商品F',
            freightFen: 0,
            priceFen: 10000,
            pvFen: 20,
            stockQuantity: 2,
            status: 'on',
        });
        await (0, stage2_harness_1.credit)(stage, buyer, 'consumption', 6000);
        const created = await stage.orders.create(buyer, {
            zone: catalog_constants_1.PRODUCT_ZONE_MALL,
            addressId,
            items: [{ productId: mall.product.id, quantity: 1 }],
        });
        const started = await stage.orders.pay(buyer, created.id);
        expect(started.order.consumptionFen).toBe(6000);
        expect(started.order.wechatFen).toBe(4000);
        stage.db.walletAccount.update({
            where: { userId: buyer, walletType: 'consumption' },
            data: { balanceFen: 2000n },
        });
        const paid = await stage.wechatPay.simulateSuccess(started.wechat.payNo);
        expect(paid.status).toBe('success');
        expect(orderRow(stage, created.id).status).toBe('pending_payment');
        expect((await stage.orders.getForUser(buyer, created.id)).settlementPending).toBe(true);
        const result = await stage.compensations.forceComplete(created.id, 7n);
        expect(result.view.status).toBe('completed');
        expect(result.note).toContain('消费金缺口 ¥40.00');
        expect(orderRow(stage, created.id).status).toBe('paid');
        expect(orderRow(stage, created.id).remark).toContain('消费金缺口 ¥40.00');
        const balances = await stage.wallet.getBalances(buyer);
        expect(balances.consumption.balanceFen).toBe(0n);
        expect(balances.consumption.frozenFen).toBe(0n);
        const restored = await stage.orders.getForUser(buyer, created.id);
        expect(restored.settlementPending).toBe(false);
        expect(restored.compensationId).toBeNull();
        expect(restored.remark).toContain('消费金缺口');
    });
    it('force-completes a startup order and seats the buyer', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const rootId = await (0, stage2_harness_1.boot)(stage);
        const buyer = await (0, stage2_harness_1.loginBuyer)(stage, 'force-seat', rootId);
        const addressId = await (0, stage2_harness_1.addressOf)(stage, buyer);
        await (0, stage2_harness_1.credit)(stage, buyer, 'points', 1000);
        const created = await stage.orders.create(buyer, {
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            addressId,
            items: [{ productId: (await startupProduct(stage, '创业装G', 1)).id, quantity: 2 }],
        });
        const started = await stage.orders.pay(buyer, created.id);
        expect(started.order.pointsFen).toBe(1000);
        stage.db.walletAccount.update({
            where: { userId: buyer, walletType: 'points' },
            data: { balanceFen: 0n },
        });
        await stage.wechatPay.simulateSuccess(started.wechat.payNo);
        expect(orderRow(stage, created.id).status).toBe('pending_payment');
        expect((0, stage2_harness_1.marketNode)(stage.db, buyer)).toBeNull();
        const result = await stage.compensations.forceComplete(created.id, 7n);
        expect(result.view.status).toBe('completed');
        expect(result.note).toContain('入座完成');
        expect(orderRow(stage, created.id).status).toBe('paid');
        expect((0, stage2_harness_1.marketNode)(stage.db, buyer)?.parentUserId).toBe(rootId);
    });
    it('force-completes a startup order without touching the sub-unit remainder', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const rootId = await (0, stage2_harness_1.boot)(stage);
        const buyer = await (0, stage2_harness_1.loginBuyer)(stage, 'force-align', rootId);
        const addressId = await (0, stage2_harness_1.addressOf)(stage, buyer);
        await (0, stage2_harness_1.credit)(stage, buyer, 'points', 1000);
        const created = await stage.orders.create(buyer, {
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            addressId,
            items: [{ productId: (await startupProduct(stage, '创业装H', 1)).id, quantity: 2 }],
        });
        const started = await stage.orders.pay(buyer, created.id);
        expect(started.order.pointsFen).toBe(1000);
        stage.db.walletAccount.update({
            where: { userId: buyer, walletType: 'points' },
            data: { balanceFen: 500n },
        });
        await stage.wechatPay.simulateSuccess(started.wechat.payNo);
        expect(orderRow(stage, created.id).status).toBe('pending_payment');
        const result = await stage.compensations.forceComplete(created.id, 7n);
        expect(result.view.status).toBe('completed');
        expect(result.note).toContain('积分缺口 ¥10.00');
        expect(result.note).toContain('零头留在账户');
        expect(orderRow(stage, created.id).status).toBe('paid');
        const balances = await stage.wallet.getBalances(buyer);
        expect(balances.points.balanceFen).toBe(500n);
        expect(balances.points.frozenFen).toBe(0n);
    });
    it('force-completes a startup order up to the unit-aligned limit', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const rootId = await (0, stage2_harness_1.boot)(stage);
        const buyer = await (0, stage2_harness_1.loginBuyer)(stage, 'force-align-part', rootId);
        const addressId = await (0, stage2_harness_1.addressOf)(stage, buyer);
        await (0, stage2_harness_1.credit)(stage, buyer, 'points', 2000);
        const created = await stage.orders.create(buyer, {
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            addressId,
            items: [{ productId: (await startupProduct(stage, '创业装I', 1)).id, quantity: 3 }],
        });
        const started = await stage.orders.pay(buyer, created.id);
        expect(started.order.pointsFen).toBe(2000);
        stage.db.walletAccount.update({
            where: { userId: buyer, walletType: 'points' },
            data: { balanceFen: 1500n },
        });
        await stage.wechatPay.simulateSuccess(started.wechat.payNo);
        expect(orderRow(stage, created.id).status).toBe('pending_payment');
        const result = await stage.compensations.forceComplete(created.id, 7n);
        expect(result.view.status).toBe('completed');
        expect(result.note).toContain('积分缺口 ¥10.00');
        expect(orderRow(stage, created.id).status).toBe('paid');
        const balances = await stage.wallet.getBalances(buyer);
        expect(balances.points.balanceFen).toBe(500n);
    });
});
//# sourceMappingURL=settlement-compensation.spec.js.map