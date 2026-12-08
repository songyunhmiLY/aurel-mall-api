"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const catalog_constants_1 = require("../src/modules/catalog/catalog.constants");
const identity_constants_1 = require("../src/modules/users/identity.constants");
const stage1_harness_1 = require("./support/stage1-harness");
const stage2_harness_1 = require("./support/stage2-harness");
describe('catalog visibility, startup price, and admin users', () => {
    it('lists both zones in one mall for every signed-in user', async () => {
        const { catalog } = (0, stage1_harness_1.buildStage1)();
        const mall = await catalog.create({
            zone: catalog_constants_1.PRODUCT_ZONE_MALL,
            name: '会员礼盒',
            freightFen: 800,
            priceFen: 2_000,
            pvFen: 1_000,
            stockQuantity: 4,
            status: 'on',
            body: '礼盒说明',
            coverUrl: 'https://cdn.example.com/cover.png',
            imageUrls: ['https://cdn.example.com/extra.png'],
        });
        expect(mall.warnings).toEqual([]);
        expect(mall.product.pvFen).toBe(1_000);
        const visible = await catalog.listPublic({
            zone: catalog_constants_1.PRODUCT_ZONE_MALL,
            page: 1,
            pageSize: 20,
        });
        expect(visible.items).toHaveLength(1);
        expect(visible.items[0]).toMatchObject({
            id: mall.product.id,
            zone: catalog_constants_1.PRODUCT_ZONE_MALL,
            priceFen: 2_000,
            pvFen: 1_000,
            freightFen: 800,
            stockQuantity: 4,
            coverUrl: 'https://cdn.example.com/cover.png',
            imageUrls: ['https://cdn.example.com/extra.png'],
        });
        const detail = await catalog.getPublic(mall.product.id);
        expect(detail.pvFen).toBe(1_000);
        const startup = await catalog.create({
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            name: '创业装',
            freightFen: 0,
            stockQuantity: 2,
            status: 'on',
        });
        const startupList = await catalog.listPublic({
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            page: 1,
            pageSize: 20,
        });
        expect(startupList.items.map((item) => item.id)).toEqual([startup.product.id]);
        expect(startupList.items[0]).toMatchObject({ zone: catalog_constants_1.PRODUCT_ZONE_STARTUP, priceFen: stage1_harness_1.UNIT_PRICE_FEN });
        expect(startupList.items[0]).not.toHaveProperty('pvFen');
        const mixed = await catalog.listPublic({ page: 1, pageSize: 20 });
        expect(mixed.items.map((item) => item.id)).toEqual([startup.product.id, mall.product.id]);
        const mixedAll = await catalog.listPublic({ zone: 'all', page: 1, pageSize: 20 });
        expect(mixedAll.items.map((item) => item.id)).toEqual(mixed.items.map((item) => item.id));
        expect(mixed.total).toBe(2);
    });
    it('sanitizes rich text body on create and update', async () => {
        const { catalog } = (0, stage1_harness_1.buildStage1)();
        const created = await catalog.create({
            zone: catalog_constants_1.PRODUCT_ZONE_MALL,
            name: '富文本商品',
            freightFen: 0,
            priceFen: 100,
            pvFen: 100,
            stockQuantity: 1,
            body: '<p onclick="evil()">详情<script>alert(1)</script></p>' +
                '<img src="https://cdn.example.com/p.png" onerror="evil()"><a href="javascript:evil()">链接</a>',
        });
        expect(created.product.body).not.toContain('script');
        expect(created.product.body).not.toContain('onclick');
        expect(created.product.body).not.toContain('onerror');
        expect(created.product.body).not.toContain('javascript:');
        expect(created.product.body).toContain('https://cdn.example.com/p.png');
        expect(created.product.body).toContain('详情');
        const updated = await catalog.update(created.product.id, {
            body: '<p><strong>更新后的</strong>详情</p><img src="https://cdn.example.com/q.png">',
        });
        expect(updated.product.body).toBe('<p><strong>更新后的</strong>详情</p><img src="https://cdn.example.com/q.png" />');
        const plain = await catalog.update(created.product.id, { body: '纯文本详情' });
        expect(plain.product.body).toBe('纯文本详情');
        const cleared = await catalog.update(created.product.id, { body: '' });
        expect(cleared.product.body).toBeNull();
    });
    it('forces startup price to N and warns when mall PV exceeds price', async () => {
        const { catalog } = (0, stage1_harness_1.buildStage1)();
        const forced = await catalog.create({
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            name: '创业装',
            freightFen: 0,
            priceFen: 1,
            stockQuantity: 1,
        });
        expect(forced.product.priceFen).toBe(stage1_harness_1.UNIT_PRICE_FEN);
        expect(forced.product.pvFen).toBeNull();
        expect(forced.warnings).toEqual([(0, catalog_constants_1.warningStartupPriceForced)(stage1_harness_1.UNIT_PRICE_FEN)]);
        const exact = await catalog.create({
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            name: '创业装二',
            freightFen: 0,
            priceFen: stage1_harness_1.UNIT_PRICE_FEN,
            stockQuantity: 1,
        });
        expect(exact.warnings).toEqual([]);
        expect(exact.product.priceFen).toBe(stage1_harness_1.UNIT_PRICE_FEN);
        await expect(catalog.create({
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            name: '不能有 PV',
            freightFen: 0,
            pvFen: 100,
            stockQuantity: 1,
        })).rejects.toThrow('创业专区商品不使用 PV');
        const warned = await catalog.create({
            zone: catalog_constants_1.PRODUCT_ZONE_MALL,
            name: '高 PV',
            freightFen: 0,
            priceFen: 500,
            pvFen: 800,
            stockQuantity: 3,
            status: 'on',
        });
        expect(warned.warnings).toEqual([catalog_constants_1.WARNING_PV_ABOVE_PRICE]);
        expect(warned.product.priceFen).toBe(500);
        expect(warned.product.pvFen).toBe(800);
        const stored = await catalog.getAdmin(warned.product.id);
        expect(stored.priceFen).toBe(500);
        expect(stored.pvFen).toBe(800);
    });
    it('shows a product to users only while it is on the shelf', async () => {
        const { catalog } = (0, stage1_harness_1.buildStage1)();
        const created = await catalog.create({
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            name: '待上架',
            freightFen: 100,
            stockQuantity: 6,
        });
        expect(created.product.status).toBe('draft');
        const hidden = await catalog.listPublic({
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            page: 1,
            pageSize: 20,
        });
        expect(hidden.items).toEqual([]);
        expect(await catalog.listAdmin({ page: 1, pageSize: 20 })).toMatchObject({
            total: 1,
            items: [expect.objectContaining({ status: 'draft' })],
        });
        await catalog.setShelf(created.product.id, 'on');
        const shown = await catalog.listPublic({
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            page: 1,
            pageSize: 20,
        });
        expect(shown.items).toHaveLength(1);
        const stocked = await catalog.setStock(created.product.id, 9);
        expect(stocked.stockQuantity).toBe(9);
        const off = await catalog.setShelf(created.product.id, 'off');
        expect(off.stockQuantity).toBe(9);
        expect(off.status).toBe('off');
        const after = await catalog.listPublic({
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            page: 1,
            pageSize: 20,
        });
        expect(after.items).toEqual([]);
        await expect(catalog.getPublic(created.product.id)).rejects.toBeInstanceOf(common_1.NotFoundException);
    });
    it('sorts the mixed mall by the admin order and only feeds home-marked products', async () => {
        const { catalog } = (0, stage1_harness_1.buildStage1)();
        const first = await catalog.create({
            zone: catalog_constants_1.PRODUCT_ZONE_MALL,
            name: '商城一',
            freightFen: 0,
            priceFen: 1_000,
            pvFen: 500,
            stockQuantity: 1,
            status: 'on',
        });
        const second = await catalog.create({
            zone: catalog_constants_1.PRODUCT_ZONE_STARTUP,
            name: '创业装',
            freightFen: 0,
            stockQuantity: 1,
            status: 'on',
        });
        const third = await catalog.create({
            zone: catalog_constants_1.PRODUCT_ZONE_MALL,
            name: '商城二',
            freightFen: 0,
            priceFen: 2_000,
            pvFen: 900,
            stockQuantity: 1,
            status: 'on',
        });
        expect(first.product.sortOrder).toBe(0);
        expect(first.product.homeVisible).toBe(false);
        const initial = await catalog.listPublic({ page: 1, pageSize: 20 });
        expect(initial.items.map((item) => item.id)).toEqual([
            third.product.id,
            second.product.id,
            first.product.id,
        ]);
        await catalog.setSort(first.product.id, -20);
        await catalog.setSort(second.product.id, -10);
        const sorted = await catalog.listPublic({ page: 1, pageSize: 20 });
        expect(sorted.items.map((item) => item.id)).toEqual([
            first.product.id,
            second.product.id,
            third.product.id,
        ]);
        expect(sorted.items[0]?.sortOrder).toBe(-20);
        await expect(catalog.setSort(first.product.id, 1_000_001)).rejects.toThrow('排序不正确');
        await catalog.setHomeVisible(second.product.id, true);
        await catalog.setHomeVisible(first.product.id, true);
        const home = await catalog.listPublic({ home: true, page: 1, pageSize: 20 });
        expect(home.items.map((item) => item.id)).toEqual([first.product.id, second.product.id]);
        expect(home.total).toBe(2);
        await catalog.setShelf(second.product.id, 'off');
        const afterOff = await catalog.listPublic({ home: true, page: 1, pageSize: 20 });
        expect(afterOff.items.map((item) => item.id)).toEqual([first.product.id]);
        const updated = await catalog.update(third.product.id, {
            sortOrder: -30,
            homeVisible: true,
        });
        expect(updated.product.sortOrder).toBe(-30);
        expect(updated.product.homeVisible).toBe(true);
        const homeAgain = await catalog.listPublic({ home: true, page: 1, pageSize: 20 });
        expect(homeAgain.items.map((item) => item.id)).toEqual([
            third.product.id,
            first.product.id,
        ]);
    });
    it('searches users and disable does not remove the root market seat', async () => {
        const { db, users, wechat, adminUsers, clock } = (0, stage1_harness_1.buildStage1)();
        await users.onModuleInit();
        wechat.phones.set('phone-a', '13800138000');
        const buyerId = (0, stage2_harness_1.seedMiniUser)({ db, clock, wechat }, 'code-a');
        await users.bindWechatPhone(buyerId, 'phone-a');
        const rootId = rootUserId(db);
        const byName = await adminUsers.list({ nickname: '根', page: 1, pageSize: 20 });
        expect(byName.items.map((item) => item.id)).toEqual([rootId]);
        expect(byName.items[0]?.member).toBe(true);
        expect(byName.items[0]?.inviteCode).toBe(identity_constants_1.ROOT_INVITE_CODE);
        const byPhone = await adminUsers.list({ phone: '13800138000', page: 1, pageSize: 20 });
        expect(byPhone.items.map((item) => item.id)).toEqual([buyerId]);
        const byId = await adminUsers.list({ id: buyerId, page: 1, pageSize: 20 });
        expect(byId.total).toBe(1);
        const disabled = await adminUsers.disable(rootId);
        expect(disabled.status).toBe('disabled');
        expect(disabled.member).toBe(true);
        expect(db.marketTreeNode.rows).toHaveLength(1);
        expect(db.inviteTreeNode.rows).toHaveLength(1);
        expect(db.user.rows.find((row) => row.id === rootId)?.inviteCode).toBe(identity_constants_1.ROOT_INVITE_CODE);
        const enabled = await adminUsers.enable(rootId);
        expect(enabled.status).toBe('active');
        expect(enabled.member).toBe(true);
        expect(db.marketTreeNode.rows).toHaveLength(1);
    });
});
function rootUserId(db) {
    const root = db.user.rows.find((row) => row.inviteCode === identity_constants_1.ROOT_INVITE_CODE);
    if (!root) {
        throw new Error('missing root');
    }
    return root.id;
}
//# sourceMappingURL=catalog-admin.spec.js.map