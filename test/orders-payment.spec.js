"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const class_validator_1 = require("class-validator");
const node_crypto_1 = require("node:crypto");
const shanghai_calendar_1 = require("../src/common/clock/shanghai-calendar");
const catalog_constants_1 = require("../src/modules/catalog/catalog.constants");
const create_order_dto_1 = require("../src/modules/orders/dto/create-order.dto");
const stage2_harness_1 = require("./support/stage2-harness");
describe('orders and forced payment', () => {
    async function startupProduct(stage, name, stock, freightFen = 0) {
        const created = await stage.catalog.create({
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            name,
            freightFen,
            stockQuantity: stock,
            status: 'on',
        });
        return created.product;
    }
    async function startupOrder(stage, buyer, name) {
        const addressId = await (0, stage2_harness_1.addressOf)(stage, buyer);
        const product = await startupProduct(stage, name, 2);
        return stage.orders.create(buyer, {
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            addressId,
            items: [{ productId: product.id, quantity: 1 }],
        });
    }
    async function mallProduct(stage, name, priceFen, pvFen, stock, freightFen = 0) {
        const created = await stage.catalog.create({
            zone: catalog_constants_1.PRODUCT_ZONE_MALL,
            name,
            freightFen,
            priceFen,
            pvFen,
            stockQuantity: stock,
            status: 'on',
        });
        return created.product;
    }
    it('pays a startup order from points then withdrawable, leaves a sub-N remainder, and seats once', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const rootId = await (0, stage2_harness_1.boot)(stage);
        const buyer = await (0, stage2_harness_1.loginBuyer)(stage, 'startup-cover', rootId);
        expect(stage.db.user.rows.find((row) => row.id === buyer)).toMatchObject({
            member: false,
            seated: false,
        });
        const addressId = await (0, stage2_harness_1.addressOf)(stage, buyer);
        const first = await startupProduct(stage, '创业甲', 5, 0);
        const second = await startupProduct(stage, '创业乙', 5, 0);
        await (0, stage2_harness_1.credit)(stage, buyer, 'points', 3500);
        await (0, stage2_harness_1.credit)(stage, buyer, 'consumption', 99999);
        const created = await stage.orders.create(buyer, {
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            addressId,
            items: [
                { productId: first.id, quantity: 1 },
                { productId: second.id, quantity: 1 },
            ],
        });
        expect(created.goodsTotalFen).toBe(2000);
        expect(created.freightFen).toBe(0);
        expect(created.payAmountFen).toBe(2000);
        expect(created.pvFen).toBe(0);
        expect(created.shipping.detail).toBe('文三路 1 号');
        const paid = await stage.orders.pay(buyer, created.id);
        expect(paid.wechat).toBeNull();
        expect(paid.order.status).toBe('paid');
        expect(paid.order.pointsFen).toBe(2000);
        expect(paid.order.withdrawableFen).toBe(0);
        expect(paid.order.consumptionFen).toBe(0);
        expect(paid.order.wechatFen).toBe(0);
        expect(stage.db.payment.rows).toHaveLength(0);
        expect((await stage.wallet.getBalances(buyer)).points.balanceFen).toBe(1500n);
        expect((await stage.wallet.getBalances(buyer)).withdrawable.balanceFen).toBe(0n);
        expect((await stage.wallet.getBalances(buyer)).consumption.balanceFen).toBe(99999n);
        expect((0, stage2_harness_1.debits)(stage.db, buyer, 'points')).toHaveLength(1);
        expect((0, stage2_harness_1.debits)(stage.db, buyer, 'consumption')).toHaveLength(0);
        expect(stage.gateway.createJsapiTransaction).not.toHaveBeenCalled();
        const seat = (0, stage2_harness_1.marketNode)(stage.db, buyer);
        expect(seat?.parentUserId).toBe(rootId);
        expect((0, stage2_harness_1.parentChain)(stage.db, buyer)).toEqual([rootId]);
        expect(stage.db.user.rows.find((row) => row.id === buyer)).toMatchObject({
            member: true,
            seated: true,
        });
        expect(stage.hook.events).toHaveLength(1);
        expect(stage.hook.events[0]?.pvFen).toBe(0);
        const again = await stage.orders.create(buyer, {
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            addressId,
            items: [{ productId: first.id, quantity: 1 }],
        });
        await stage.orders.pay(buyer, again.id);
        expect(stage.db.marketTreeNode.rows.filter((row) => row.userId === buyer)).toHaveLength(1);
        expect((0, stage2_harness_1.marketNode)(stage.db, buyer)?.parentUserId).toBe(rootId);
        expect((0, stage2_harness_1.marketNode)(stage.db, buyer)?.id).toBe(seat?.id);
        await stage.adminUsers.disable(buyer);
        expect((0, stage2_harness_1.marketNode)(stage.db, buyer)?.id).toBe(seat?.id);
        expect(stage.db.user.rows.find((row) => row.id === buyer)?.member).toBe(true);
        expect(stage.db.user.rows.find((row) => row.id === buyer)?.seated).toBe(true);
    });
    it('does not debit or seat when startup WeChat fails, is cancelled, or times out', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const rootId = await (0, stage2_harness_1.boot)(stage);
        const buyer = await (0, stage2_harness_1.loginBuyer)(stage, 'startup-wechat', rootId);
        const addressId = await (0, stage2_harness_1.addressOf)(stage, buyer);
        const product = await startupProduct(stage, '创业装', 4);
        await (0, stage2_harness_1.credit)(stage, buyer, 'points', 500);
        await (0, stage2_harness_1.credit)(stage, buyer, 'withdrawable', 1000);
        const failed = await stage.orders.create(buyer, {
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            addressId,
            items: [{ productId: product.id, quantity: 3 }],
        });
        const started = await stage.orders.pay(buyer, failed.id);
        expect(started.order.pointsFen).toBe(0);
        expect(started.order.withdrawableFen).toBe(1000);
        expect(started.order.wechatFen).toBe(2000);
        expect(started.wechat?.mode).toBe('sandbox');
        expect(started.wechat?.amountFen).toBe(2000);
        expect((await stage.wallet.getBalances(buyer)).points.balanceFen).toBe(500n);
        expect((await stage.wallet.getBalances(buyer)).withdrawable.frozenFen).toBe(1000n);
        expect((0, stage2_harness_1.debits)(stage.db, buyer, 'withdrawable')).toHaveLength(0);
        await stage.wechatPay.simulateFailure(started.wechat.payNo);
        expect((await stage.orders.getForUser(buyer, failed.id)).status).toBe('pending_payment');
        expect((await stage.wallet.getBalances(buyer)).withdrawable).toMatchObject({
            balanceFen: 1000n,
            frozenFen: 0n,
        });
        expect((0, stage2_harness_1.marketNode)(stage.db, buyer)).toBeNull();
        expect(stage.hook.events).toHaveLength(0);
        const restarted = await stage.orders.pay(buyer, failed.id);
        await stage.orders.cancel(buyer, failed.id);
        expect((await stage.orders.getForUser(buyer, failed.id)).status).toBe('closed');
        expect((await stage.wallet.getBalances(buyer)).withdrawable.frozenFen).toBe(0n);
        expect((0, stage2_harness_1.debits)(stage.db, buyer, 'withdrawable')).toHaveLength(0);
        await stage.wechatPay.simulateSuccess(restarted.wechat.payNo);
        expect(stage.db.settlementCompensation.rows).toHaveLength(1);
        expect(stage.db.settlementCompensation.rows[0]).toMatchObject({
            orderId: failed.id,
            status: 'auto_retry',
            failReason: 'order_cancelled',
        });
        expect((0, stage2_harness_1.marketNode)(stage.db, buyer)).toBeNull();
        expect(stage.hook.events).toHaveLength(0);
        const timed = await stage.orders.create(buyer, {
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            addressId,
            items: [{ productId: product.id, quantity: 2 }],
        });
        await stage.orders.pay(buyer, timed.id);
        await stage.orders.timeout(buyer, timed.id);
        expect((await stage.orders.getForUser(buyer, timed.id)).status).toBe('closed');
        expect((await stage.wallet.getBalances(buyer)).withdrawable.balanceFen).toBe(1000n);
        expect((0, stage2_harness_1.marketNode)(stage.db, buyer)).toBeNull();
        expect(stage.db.user.rows.find((row) => row.id === buyer)?.member).toBe(false);
    });
    it('completes a startup WeChat payment once, then ships it', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const rootId = await (0, stage2_harness_1.boot)(stage);
        const buyer = await (0, stage2_harness_1.loginBuyer)(stage, 'startup-success', rootId);
        const addressId = await (0, stage2_harness_1.addressOf)(stage, buyer);
        const product = await startupProduct(stage, '创业装', 2, 250);
        await (0, stage2_harness_1.credit)(stage, buyer, 'points', 1500);
        const created = await stage.orders.create(buyer, {
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            addressId,
            items: [{ productId: product.id, quantity: 1 }],
        });
        expect(created.payAmountFen).toBe(1250);
        const started = await stage.orders.pay(buyer, created.id);
        expect(started.order.pointsFen).toBe(1000);
        expect(started.order.wechatFen).toBe(250);
        const payNo = started.wechat?.payNo;
        if (!payNo) {
            throw new Error('missing pay no');
        }
        await stage.wechatPay.simulateSuccess(payNo);
        await stage.wechatPay.simulateSuccess(payNo);
        const paid = await stage.orders.getForUser(buyer, created.id);
        expect(paid.status).toBe('paid');
        expect((await stage.wallet.getBalances(buyer)).points.balanceFen).toBe(500n);
        expect((0, stage2_harness_1.debits)(stage.db, buyer, 'points')).toHaveLength(1);
        expect(stage.db.marketTreeNode.rows.filter((row) => row.userId === buyer)).toHaveLength(1);
        expect(stage.hook.events).toHaveLength(1);
        const orderInflows = stage.db.cashLedgerEntry.rows.filter((row) => row.bizType === 'order_wechat');
        expect(orderInflows).toHaveLength(1);
        expect(orderInflows[0]).toMatchObject({
            direction: 'inflow',
            amountFen: 250n,
            bizId: created.id.toString(),
        });
        expect(stage.db.user.rows.find((row) => row.id === buyer)).toMatchObject({
            member: true,
            seated: true,
        });
        await expect(stage.orders.ship(created.id, { courierName: ' ', trackingNumber: 'SF1' })).rejects.toThrow('快递公司不正确');
        const shipped = await stage.orders.ship(created.id, {
            courierName: '顺丰',
            trackingNumber: 'SF100',
        });
        expect(shipped.status).toBe('shipped');
        expect(shipped.courierName).toBe('顺丰');
        expect(shipped.trackingNumber).toBe('SF100');
        await expect(stage.orders.ship(created.id, { courierName: '圆通', trackingNumber: 'YT1' })).rejects.toThrow('订单已发货');
        const listed = await stage.orders.listAdmin({
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            status: 'shipped',
            userId: buyer,
            page: 1,
            pageSize: 20,
        });
        expect(listed.total).toBe(1);
        expect(listed.items[0]?.id).toBe(created.id);
        const day = (0, shanghai_calendar_1.startOfShanghaiDay)(stage.clock.current);
        const today = await stage.orders.listAdmin({
            placedFrom: day,
            placedUntil: (0, shanghai_calendar_1.startOfNextShanghaiDay)(day),
            page: 1,
            pageSize: 20,
        });
        expect(today.total).toBe(1);
        const tomorrow = await stage.orders.listAdmin({
            placedFrom: (0, shanghai_calendar_1.startOfNextShanghaiDay)(day),
            placedUntil: (0, shanghai_calendar_1.addShanghaiDays)((0, shanghai_calendar_1.startOfNextShanghaiDay)(day), 1),
            page: 1,
            pageSize: 20,
        });
        expect(tomorrow.total).toBe(0);
    });
    it('rolls back a startup seat when the paid hook fails, and rejects an uninvited buyer', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const rootId = await (0, stage2_harness_1.boot)(stage);
        const buyer = await (0, stage2_harness_1.loginBuyer)(stage, 'hook', rootId);
        const addressId = await (0, stage2_harness_1.addressOf)(stage, buyer);
        const product = await startupProduct(stage, '创业装', 3);
        await (0, stage2_harness_1.credit)(stage, buyer, 'points', 5000);
        const created = await stage.orders.create(buyer, {
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            addressId,
            items: [{ productId: product.id, quantity: 1 }],
        });
        stage.hook.fail = true;
        await expect(stage.orders.pay(buyer, created.id)).rejects.toThrow('结算钩子失败');
        expect((await stage.orders.getForUser(buyer, created.id)).status).toBe('pending_payment');
        expect((await stage.wallet.getBalances(buyer)).points.balanceFen).toBe(5000n);
        expect((0, stage2_harness_1.marketNode)(stage.db, buyer)).toBeNull();
        expect(stage.db.user.rows.find((row) => row.id === buyer)).toMatchObject({
            member: false,
            seated: false,
        });
        const stranger = await (0, stage2_harness_1.loginBuyer)(stage, 'stranger', null);
        const strangerAddress = await (0, stage2_harness_1.addressOf)(stage, stranger);
        await expect(stage.orders.create(stranger, {
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            addressId: strangerAddress,
            items: [{ productId: product.id, quantity: 1 }],
        })).rejects.toThrow('缺少邀请关系');
        expect(stage.db.inviteTreeNode.rows.some((row) => row.userId === stranger)).toBe(false);
        expect((0, stage2_harness_1.marketNode)(stage.db, stranger)?.parentUserId).not.toBe(rootId);
    });
    it('rejects a mall order from a non-member and lets a member pay with consumption before withdrawable', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const rootId = await (0, stage2_harness_1.boot)(stage);
        const buyer = await (0, stage2_harness_1.loginBuyer)(stage, 'mall-buyer', rootId);
        const addressId = await (0, stage2_harness_1.addressOf)(stage, buyer);
        const gift = await mallProduct(stage, '礼盒', 80, 100, 6, 10);
        const cup = await mallProduct(stage, '杯子', 40, 50, 6, 0);
        await (0, stage2_harness_1.credit)(stage, buyer, 'points', 1000);
        await (0, stage2_harness_1.credit)(stage, buyer, 'consumption', 1000);
        await expect(stage.orders.create(buyer, {
            zone: catalog_constants_1.PRODUCT_ZONE_MALL,
            addressId,
            items: [{ productId: gift.id, quantity: 1 }],
        })).rejects.toBeInstanceOf(common_1.ForbiddenException);
        await expect(stage.orders.create(buyer, {
            zone: catalog_constants_1.PRODUCT_ZONE_MALL,
            addressId,
            items: [{ productId: gift.id, quantity: 1 }],
        })).rejects.toThrow('该产品只有会员才能下单');
        expect(stage.db.order.rows).toHaveLength(0);
        const startup = await startupProduct(stage, '创业装', 2);
        const entry = await stage.orders.create(buyer, {
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            addressId,
            items: [{ productId: startup.id, quantity: 1 }],
        });
        await stage.orders.pay(buyer, entry.id);
        expect(stage.db.user.rows.find((row) => row.id === buyer)?.member).toBe(true);
        await (0, stage2_harness_1.credit)(stage, buyer, 'points', 99999);
        const mall = await stage.orders.create(buyer, {
            zone: catalog_constants_1.PRODUCT_ZONE_MALL,
            addressId,
            items: [
                { productId: gift.id, quantity: 2 },
                { productId: cup.id, quantity: 3 },
            ],
        });
        expect(mall.goodsTotalFen).toBe(280);
        expect(mall.freightFen).toBe(20);
        expect(mall.payAmountFen).toBe(300);
        expect(mall.pvFen).toBe(350);
        const paid = await stage.orders.pay(buyer, mall.id);
        expect(paid.wechat).toBeNull();
        expect(paid.order.consumptionFen).toBe(300);
        expect(paid.order.pointsFen).toBe(0);
        expect(paid.order.withdrawableFen).toBe(0);
        expect((await stage.wallet.getBalances(buyer)).consumption.balanceFen).toBe(700n);
        expect((await stage.wallet.getBalances(buyer)).points.balanceFen).toBe(99999n);
        expect((0, stage2_harness_1.debits)(stage.db, buyer, 'points').map((row) => row.bizId)).not.toContain(mall.id.toString());
        expect(stage.hook.events.at(-1)?.pvFen).toBe(350);
        expect(stage.db.marketTreeNode.rows.filter((row) => row.userId === buyer)).toHaveLength(1);
        const shipped = await stage.orders.ship(mall.id, {
            courierName: '中通',
            trackingNumber: 'ZT100',
        });
        expect(shipped.status).toBe('shipped');
        expect(shipped.zone).toBe(catalog_constants_1.PRODUCT_ZONE_MALL);
        expect(shipped.trackingNumber).toBe('ZT100');
    });
    it('lets a non-member buy mall products once the open switch is on and still awards the inviter', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const rootId = await (0, stage2_harness_1.boot)(stage);
        const buyer = await (0, stage2_harness_1.loginBuyer)(stage, 'open-mall-buyer', rootId);
        const addressId = await (0, stage2_harness_1.addressOf)(stage, buyer);
        const gift = await mallProduct(stage, '开放礼盒', 100, 120, 5, 20);
        await (0, stage2_harness_1.credit)(stage, buyer, 'withdrawable', 500);
        await expect(stage.orders.create(buyer, {
            zone: catalog_constants_1.PRODUCT_ZONE_MALL,
            addressId,
            items: [{ productId: gift.id, quantity: 1 }],
        })).rejects.toThrow('该产品只有会员才能下单');
        await stage.settings.setMallOpenToNonMembers(true, null);
        expect((await stage.settings.getMallOpenToNonMembers()).enabled).toBe(true);
        const order = await stage.orders.create(buyer, {
            zone: catalog_constants_1.PRODUCT_ZONE_MALL,
            addressId,
            items: [{ productId: gift.id, quantity: 1 }],
        });
        expect(order.payAmountFen).toBe(120);
        const paid = await stage.orders.pay(buyer, order.id);
        expect(paid.wechat).toBeNull();
        expect(paid.order.withdrawableFen).toBe(120);
        expect(stage.db.user.rows.find((row) => row.id === buyer)).toMatchObject({
            member: false,
            seated: false,
        });
        expect((0, stage2_harness_1.marketNode)(stage.db, buyer)).toBeNull();
    });
    it('holds mall balances until WeChat succeeds and restores them on failure', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const rootId = await (0, stage2_harness_1.boot)(stage);
        const buyer = await (0, stage2_harness_1.loginBuyer)(stage, 'mall-split', rootId);
        const addressId = await (0, stage2_harness_1.addressOf)(stage, buyer);
        const startup = await startupProduct(stage, '创业装', 1);
        await (0, stage2_harness_1.credit)(stage, buyer, 'points', 1000);
        await (0, stage2_harness_1.credit)(stage, buyer, 'consumption', 30);
        await (0, stage2_harness_1.credit)(stage, buyer, 'withdrawable', 80);
        const entry = await stage.orders.create(buyer, {
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            addressId,
            items: [{ productId: startup.id, quantity: 1 }],
        });
        await stage.orders.pay(buyer, entry.id);
        const goods = await mallProduct(stage, '会员商品', 100, 20, 2);
        await (0, stage2_harness_1.credit)(stage, buyer, 'points', 5000);
        const covered = await stage.orders.create(buyer, {
            zone: catalog_constants_1.PRODUCT_ZONE_MALL,
            addressId,
            items: [{ productId: goods.id, quantity: 1 }],
        });
        const coveredPay = await stage.orders.pay(buyer, covered.id);
        expect(coveredPay.wechat).toBeNull();
        expect(coveredPay.order.consumptionFen).toBe(30);
        expect(coveredPay.order.withdrawableFen).toBe(70);
        expect((await stage.wallet.getBalances(buyer)).consumption.balanceFen).toBe(0n);
        expect((await stage.wallet.getBalances(buyer)).withdrawable.balanceFen).toBe(10n);
        expect((await stage.wallet.getBalances(buyer)).points.balanceFen).toBe(5000n);
        await (0, stage2_harness_1.credit)(stage, buyer, 'consumption', 10);
        await (0, stage2_harness_1.credit)(stage, buyer, 'withdrawable', 10);
        const partial = await stage.orders.create(buyer, {
            zone: catalog_constants_1.PRODUCT_ZONE_MALL,
            addressId,
            items: [{ productId: goods.id, quantity: 1 }],
        });
        const started = await stage.orders.pay(buyer, partial.id);
        expect(started.order.consumptionFen).toBe(10);
        expect(started.order.withdrawableFen).toBe(20);
        expect(started.order.wechatFen).toBe(70);
        expect(started.wechat?.amountFen).toBe(70);
        expect((await stage.wallet.getBalances(buyer)).consumption.frozenFen).toBe(10n);
        const payNo = started.wechat?.payNo;
        if (!payNo) {
            throw new Error('missing pay no');
        }
        await stage.wechatPay.simulateFailure(payNo);
        expect((await stage.wallet.getBalances(buyer)).consumption).toMatchObject({
            balanceFen: 10n,
            frozenFen: 0n,
        });
        expect((await stage.wallet.getBalances(buyer)).withdrawable.balanceFen).toBe(20n);
        expect((await stage.orders.getForUser(buyer, partial.id)).status).toBe('pending_payment');
        const retry = await stage.orders.pay(buyer, partial.id);
        expect(retry.order.consumptionFen).toBe(10);
        expect(retry.order.withdrawableFen).toBe(20);
        expect(retry.order.wechatFen).toBe(70);
        await stage.wechatPay.simulateSuccess(retry.wechat.payNo);
        expect((await stage.orders.getForUser(buyer, partial.id)).status).toBe('paid');
        expect((await stage.orders.getForUser(buyer, partial.id)).pvFen).toBe(20);
        expect((await stage.wallet.getBalances(buyer)).consumption.balanceFen).toBe(0n);
        expect((await stage.wallet.getBalances(buyer)).withdrawable.balanceFen).toBe(0n);
    });
    it('never looks at stock when ordering or paying', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const rootId = await (0, stage2_harness_1.boot)(stage);
        const buyer = await (0, stage2_harness_1.loginBuyer)(stage, 'no-stock', rootId);
        const addressId = await (0, stage2_harness_1.addressOf)(stage, buyer);
        const product = await startupProduct(stage, '创业装', 1);
        const created = await stage.orders.create(buyer, {
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            addressId,
            items: [{ productId: product.id, quantity: 2 }],
        });
        expect(stage.db.order.rows).toHaveLength(1);
        await stage.catalog.setStock(product.id, 0);
        await (0, stage2_harness_1.credit)(stage, buyer, 'points', 5000);
        const started = await stage.orders.pay(buyer, created.id);
        expect(started.wechat).toBeNull();
        expect((await stage.orders.getForUser(buyer, created.id)).status).toBe('paid');
        expect((0, stage2_harness_1.marketNode)(stage.db, buyer)).not.toBeNull();
        expect(stage.db.skuStock.rows.find((row) => row.skuId === product.skuId)?.quantity).toBe(0);
    });
    it('rejects a missing address and an address that belongs to someone else', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const rootId = await (0, stage2_harness_1.boot)(stage);
        const buyer = await (0, stage2_harness_1.loginBuyer)(stage, 'addr-buyer', rootId);
        const other = await (0, stage2_harness_1.loginBuyer)(stage, 'addr-other', rootId);
        const foreignAddressId = await (0, stage2_harness_1.addressOf)(stage, other);
        const product = await startupProduct(stage, '创业装', 2);
        const missing = plainToDto({
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            items: [{ productId: product.id.toString(), quantity: 1 }],
        });
        const errors = await (0, class_validator_1.validate)(missing);
        expect(errors.map((error) => error.property)).toContain('addressId');
        const pipe = new common_1.ValidationPipe({
            whitelist: true,
            forbidNonWhitelisted: true,
            transform: true,
        });
        await expect(pipe.transform({ zone: catalog_constants_1.PRODUCT_ZONE_STARTUP, items: [{ productId: '1', quantity: 1 }] }, { type: 'body', metatype: create_order_dto_1.CreateOrderDto })).rejects.toBeInstanceOf(common_1.BadRequestException);
        try {
            await pipe.transform({ zone: catalog_constants_1.PRODUCT_ZONE_STARTUP, items: [{ productId: '1', quantity: 1 }] }, { type: 'body', metatype: create_order_dto_1.CreateOrderDto });
        }
        catch (error) {
            expect(error).toBeInstanceOf(common_1.BadRequestException);
            expect(JSON.stringify(error.getResponse())).toContain('地址不正确');
        }
        await expect(stage.orders.create(buyer, {
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            addressId: foreignAddressId,
            items: [{ productId: product.id, quantity: 1 }],
        })).rejects.toThrow('地址不存在');
        expect(stage.db.order.rows.filter((row) => row.userId === buyer)).toHaveLength(0);
    });
    it('fills omitted appId and openid from the wechat_mini identity', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const rootId = await (0, stage2_harness_1.boot)(stage);
        const buyer = await (0, stage2_harness_1.loginBuyer)(stage, 'live-fill', rootId);
        enableLivePrepay(stage);
        const created = await startupOrder(stage, buyer, '补齐');
        const started = await stage.orders.pay(buyer, created.id);
        expect(started.order.status).toBe('pending_payment');
        expect(started.wechat).toMatchObject({
            mode: 'live',
            appId: 'wx-test-app',
            status: 'pending',
        });
        expect(started.wechat?.paySign).toEqual(expect.any(String));
        expect(stage.gateway.createJsapiTransaction).toHaveBeenCalledWith(expect.objectContaining({
            appId: 'wx-test-app',
            openid: 'openid-live-fill',
            amountFen: 1000,
        }));
        const onlyAppId = await startupOrder(stage, buyer, '只带 appId');
        await stage.orders.pay(buyer, onlyAppId.id, { appId: 'wx-test-app' });
        const onlyOpenid = await startupOrder(stage, buyer, '只带 openid');
        await stage.orders.pay(buyer, onlyOpenid.id, { openid: 'openid-live-fill' });
        const blank = await startupOrder(stage, buyer, '空白');
        await stage.orders.pay(buyer, blank.id, { appId: '   ', openid: ' \t ' });
        expect(stage.gateway.createJsapiTransaction).toHaveBeenCalledTimes(4);
        expect(stage.gateway.createJsapiTransaction).toHaveBeenLastCalledWith(expect.objectContaining({ appId: 'wx-test-app', openid: 'openid-live-fill' }));
    });
    it('accepts appId and openid that match the session identity', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const rootId = await (0, stage2_harness_1.boot)(stage);
        const buyer = await (0, stage2_harness_1.loginBuyer)(stage, 'live-match', rootId);
        enableLivePrepay(stage);
        const created = await startupOrder(stage, buyer, '一致');
        const started = await stage.orders.pay(buyer, created.id, {
            appId: 'wx-test-app',
            openid: 'openid-live-match',
        });
        expect(started.wechat?.mode).toBe('live');
        expect(started.wechat?.appId).toBe('wx-test-app');
        expect(stage.gateway.createJsapiTransaction).toHaveBeenCalledWith(expect.objectContaining({ appId: 'wx-test-app', openid: 'openid-live-match' }));
        const again = await stage.orders.pay(buyer, created.id, {
            appId: '  wx-test-app  ',
            openid: ' openid-live-match ',
        });
        expect(again.wechat?.payNo).toBe(started.wechat?.payNo);
        expect(stage.gateway.createJsapiTransaction).toHaveBeenCalledTimes(1);
    });
    it('rejects appId or openid that does not match the session identity', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const rootId = await (0, stage2_harness_1.boot)(stage);
        const buyer = await (0, stage2_harness_1.loginBuyer)(stage, 'live-mismatch', rootId);
        enableLivePrepay(stage);
        const wrongApp = await startupOrder(stage, buyer, '错 appId');
        await expectPayRejected(stage.orders.pay(buyer, wrongApp.id, {
            appId: 'wx-other',
            openid: 'openid-live-mismatch',
        }), 'appId 或 openid 与当前微信身份不一致');
        const wrongOpenid = await startupOrder(stage, buyer, '错 openid');
        await expectPayRejected(stage.orders.pay(buyer, wrongOpenid.id, {
            appId: 'wx-test-app',
            openid: 'openid-someone-else',
        }), 'appId 或 openid 与当前微信身份不一致');
        const onlyWrongOpenid = await startupOrder(stage, buyer, '只错 openid');
        await expectPayRejected(stage.orders.pay(buyer, onlyWrongOpenid.id, { openid: 'openid-someone-else' }), 'appId 或 openid 与当前微信身份不一致');
        expect(stage.gateway.createJsapiTransaction).not.toHaveBeenCalled();
        expect((await stage.orders.getForUser(buyer, wrongApp.id)).status).toBe('pending_payment');
    });
    it('rejects live prepay when the user has no wechat_mini identity', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const rootId = await (0, stage2_harness_1.boot)(stage);
        stage.env.allowPreviewAuth = true;
        const session = await stage.users.loginPreview('preview-payer');
        const buyer = session.user.id;
        await stage.users.bindInviter(buyer, inviteCodeOf(stage, rootId));
        enableLivePrepay(stage);
        const created = await startupOrder(stage, buyer, '预览正式');
        await expectPayRejected(stage.orders.pay(buyer, created.id), '当前账号没有微信小程序身份，无法微信支付下单');
        await expectPayRejected(stage.orders.pay(buyer, created.id, {
            appId: 'wx-test-app',
            openid: 'openid-preview-payer',
        }), '当前账号没有微信小程序身份，无法微信支付下单');
        expect(stage.gateway.createJsapiTransaction).not.toHaveBeenCalled();
        expect(stage.db.userIdentity.rows.some((row) => row.provider === 'wechat_mini')).toBe(false);
    });
    it('completes sandbox prepay without appId or openid when merchant materials are absent', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const rootId = await (0, stage2_harness_1.boot)(stage);
        stage.env.allowPreviewAuth = true;
        const session = await stage.users.loginPreview('preview-sandbox');
        const buyer = session.user.id;
        await stage.users.bindInviter(buyer, inviteCodeOf(stage, rootId));
        const created = await startupOrder(stage, buyer, '沙箱');
        const started = await stage.orders.pay(buyer, created.id);
        expect(started.wechat?.mode).toBe('sandbox');
        expect(started.wechat?.appId).toBeNull();
        expect(started.wechat?.paySign).toBeNull();
        expect(stage.gateway.createJsapiTransaction).not.toHaveBeenCalled();
    });
    it('covers an order from wallet balances without appId or openid when WeChat is configured', async () => {
        const stage = (0, stage2_harness_1.buildStage2)();
        const rootId = await (0, stage2_harness_1.boot)(stage);
        const buyer = await (0, stage2_harness_1.loginBuyer)(stage, 'cover-live', rootId);
        enableLivePrepay(stage);
        await (0, stage2_harness_1.credit)(stage, buyer, 'points', 1000);
        const created = await startupOrder(stage, buyer, '账户付清');
        const paid = await stage.orders.pay(buyer, created.id);
        expect(paid.wechat).toBeNull();
        expect(paid.order.status).toBe('paid');
        expect(paid.order.wechatFen).toBe(0);
        expect(stage.gateway.createJsapiTransaction).not.toHaveBeenCalled();
        expect(stage.db.payment.rows).toHaveLength(0);
    });
});
function plainToDto(value) {
    return Object.assign(new create_order_dto_1.CreateOrderDto(), value);
}
function enableLivePrepay(stage) {
    const { privateKey } = (0, node_crypto_1.generateKeyPairSync)('rsa', { modulusLength: 2048 });
    const credentials = {
        merchantId: '1900000109',
        apiV3Key: '0123456789abcdef0123456789abcdef',
        certificatePem: 'test-certificate',
        privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
        serialNumber: 'ABC',
    };
    stage.paySettings.credentials = credentials;
    stage.env.wechatPayNotifyUrl = 'https://mall.example.com/api/v1/payments/wechat/notify';
    stage.gateway.createJsapiTransaction.mockResolvedValue({ prepayId: 'prepay-live' });
}
function inviteCodeOf(stage, userId) {
    const code = stage.db.user.rows.find((row) => row.id === userId)?.inviteCode;
    if (typeof code !== 'string' || code.length === 0) {
        throw new Error('missing invite code');
    }
    return code;
}
async function expectPayRejected(promise, message) {
    try {
        await promise;
    }
    catch (error) {
        expect(error).toBeInstanceOf(common_1.BadRequestException);
        expect(error).toMatchObject({ message });
        return;
    }
    throw new Error(`expected 400: ${message}`);
}
//# sourceMappingURL=orders-payment.spec.js.map