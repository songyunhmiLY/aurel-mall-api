"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const catalog_constants_1 = require("../src/modules/catalog/catalog.constants");
const stage4_harness_1 = require("./support/stage4-harness");
const stage2_harness_1 = require("./support/stage2-harness");
describe('user messages', () => {
    async function boot(stage) {
        await stage.users.onModuleInit();
        const root = stage.db.user.rows.find((row) => row.inviteCode === '000000');
        if (!root) {
            throw new Error('missing root');
        }
        return root.id;
    }
    async function loginBuyer(stage, subject, inviterUserId) {
        const userId = (0, stage2_harness_1.seedMiniUser)(stage, subject);
        const inviter = stage.db.user.rows.find((row) => row.id === inviterUserId);
        const code = inviter?.inviteCode;
        if (typeof code === 'string' && code.length > 0) {
            await stage.users.bindInviter(userId, code);
        }
        return userId;
    }
    async function addressOf(stage, userId) {
        const address = await stage.addresses.create(userId, {
            contactName: '张三',
            contactPhone: '13800138000',
            province: '浙江省',
            city: '杭州市',
            district: '西湖区',
            detail: '文三路 1 号',
            isDefault: true,
        });
        return address.id;
    }
    async function credit(stage, userId, walletType, amountFen) {
        await stage.wallet.credit({
            userId,
            walletType,
            amountFen: BigInt(amountFen),
            bizType: 'test_credit',
            bizId: `${walletType}-${userId.toString()}-${amountFen}-${stage.db.walletLedgerEntry.rows.length}`,
        });
    }
    it('records order messages and clears the red dot after the list is opened', async () => {
        const stage = (0, stage4_harness_1.buildStage4)();
        const rootId = await boot(stage);
        const buyer = await loginBuyer(stage, 'msg-buyer', rootId);
        const addressId = await addressOf(stage, buyer);
        const created = await stage.catalog.create({
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            name: '消息商品',
            freightFen: 0,
            stockQuantity: 5,
            status: 'on',
        });
        await credit(stage, buyer, 'points', 200_000);
        const order = await stage.orders.create(buyer, {
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            addressId,
            items: [{ productId: created.product.id, quantity: 2 }],
        });
        const paid = await stage.orders.pay(buyer, order.id);
        expect(paid.order.wechatFen).toBe(0);
        expect(paid.order.status).toBe('paid');
        const first = await stage.messages.listForUser(buyer, { page: 1, pageSize: 20 });
        expect(first.total).toBe(1);
        expect(first.items[0]?.title).toBe('支付成功');
        expect(first.items[0]?.category).toBe('order');
        expect(first.items[0]?.read).toBe(false);
        expect(first.items[0]?.linkPage).toContain('/pages/order/detail');
        expect(first.unreadCount).toBe(1);
        await stage.messages.markRead(buyer);
        const second = await stage.messages.listForUser(buyer, { page: 1, pageSize: 20 });
        expect(second.unreadCount).toBe(0);
        expect(second.items[0]?.read).toBe(true);
        stage.clock.current = new Date(stage.clock.current.getTime() + 60_000);
        await stage.orders.ship(order.id, { courierName: '顺丰', trackingNumber: 'SF123456' });
        const third = await stage.messages.listForUser(buyer, { page: 1, pageSize: 20 });
        expect(third.total).toBe(2);
        expect(third.items[0]?.title).toBe('订单已发货');
        expect(third.items[0]?.body).toContain('SF123456');
        expect(third.unreadCount).toBe(1);
        await expect(stage.messages.unreadCount(buyer)).resolves.toEqual({ unreadCount: 1 });
        const walletOnly = await stage.messages.listForUser(buyer, {
            category: 'wallet',
            page: 1,
            pageSize: 20,
        });
        expect(walletOnly.total).toBe(0);
        expect(walletOnly.items).toHaveLength(0);
    });
});
//# sourceMappingURL=messages.spec.js.map