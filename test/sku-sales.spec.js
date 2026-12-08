"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const catalog_constants_1 = require("../src/modules/catalog/catalog.constants");
const finance_service_1 = require("../src/modules/finance/finance.service");
const stage2_harness_1 = require("./support/stage2-harness");
function financeClock(stage) {
    const base = stage.clock;
    return {
        now: () => base.now(),
        instant: (ms) => base.instant(ms),
        startOfDay: (day) => Promise.resolve(new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), -8))),
        startOfMonth: (day) => Promise.resolve(new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), 1, -8))),
    };
}
describe('product cost and sku sales summary', () => {
    async function startupProduct(stage, name, stock, costFen) {
        const created = await stage.catalog.create({
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            name,
            freightFen: 0,
            costFen,
            stockQuantity: stock,
            status: 'on',
        });
        return created.product;
    }
    it('snapshots unit cost on order items and aggregates sku sales by status', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const rootId = await (0, stage2_harness_1.boot)(stage);
        const buyer = await (0, stage2_harness_1.loginBuyer)(stage, 'cost-buyer', rootId);
        const addressId = await (0, stage2_harness_1.addressOf)(stage, buyer);
        const withCost = await startupProduct(stage, '有成本', 5, 400);
        const noCost = await startupProduct(stage, '无成本', 5);
        expect(withCost.costFen).toBe(400);
        expect(noCost.costFen).toBeNull();
        const first = await stage.orders.create(buyer, {
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            addressId,
            items: [{ productId: withCost.id, quantity: 2 }],
        });
        const firstPay = await stage.orders.pay(buyer, first.id);
        await stage.wechatPay.simulateSuccess(firstPay.wechat.payNo);
        const second = await stage.orders.create(buyer, {
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            addressId,
            items: [{ productId: noCost.id, quantity: 1 }],
        });
        const secondPay = await stage.orders.pay(buyer, second.id);
        await stage.wechatPay.simulateSuccess(secondPay.wechat.payNo);
        await stage.orders.ship(second.id, {
            courierName: '顺丰',
            trackingNumber: 'SF0000000001',
        });
        const orderItemRows = stage.db.orderItem.rows.filter((row) => row.skuId === withCost.skuId);
        expect(orderItemRows).toHaveLength(1);
        expect(orderItemRows[0]).toMatchObject({ unitCostFen: 400, quantity: 2 });
        const finance = new finance_service_1.FinanceService(stage.db, financeClock(stage));
        const summary = await finance.skuSales({
            from: '2026-11-01',
            to: '2026-12-01',
            page: 1,
            pageSize: 20,
            zone: 'startup',
        });
        expect(summary.rows).toHaveLength(2);
        const withCostRow = summary.rows.find((row) => row.skuId === withCost.skuId.toString());
        expect(withCostRow).toMatchObject({
            quantity: 2,
            salesAmountFen: '2000',
            pendingQuantity: 2,
            pendingAmountFen: '2000',
            shippedQuantity: 0,
            shippedAmountFen: '0',
            costAmountFen: '800',
            profitFen: '1200',
        });
        const noCostRow = summary.rows.find((row) => row.skuId === noCost.skuId.toString());
        expect(noCostRow).toMatchObject({
            quantity: 1,
            salesAmountFen: '1000',
            shippedQuantity: 1,
            shippedAmountFen: '1000',
            pendingQuantity: 0,
            costAmountFen: '0',
            profitFen: '1000',
        });
        expect(stage.db.skuStock.rows.find((row) => row.skuId === withCost.skuId)?.quantity).toBe(5);
    });
    it('keeps cost optional and defaults profit to full sales when cost is unset', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const rootId = await (0, stage2_harness_1.boot)(stage);
        const buyer = await (0, stage2_harness_1.loginBuyer)(stage, 'cost-optional', rootId);
        const addressId = await (0, stage2_harness_1.addressOf)(stage, buyer);
        const product = await startupProduct(stage, '补录成本', 5, null);
        const created = await stage.orders.create(buyer, {
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            addressId,
            items: [{ productId: product.id, quantity: 1 }],
        });
        const createdPay = await stage.orders.pay(buyer, created.id);
        await stage.wechatPay.simulateSuccess(createdPay.wechat.payNo);
        await stage.catalog.update(product.id, { costFen: 300 });
        expect((await stage.catalog.getAdmin(product.id)).costFen).toBe(300);
        const finance = new finance_service_1.FinanceService(stage.db, financeClock(stage));
        const summary = await finance.skuSales({
            from: '2026-11-01',
            to: '2026-12-01',
            page: 1,
            pageSize: 20,
        });
        const row = summary.rows.find((item) => item.skuId === product.skuId.toString());
        expect(row).toMatchObject({
            quantity: 1,
            salesAmountFen: '1000',
            costAmountFen: '0',
            profitFen: '1000',
        });
    });
});
//# sourceMappingURL=sku-sales.spec.js.map