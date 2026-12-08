"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const stage4_harness_1 = require("./support/stage4-harness");
async function boot(stage) {
    await stage.users.onModuleInit();
    const root = stage.db.user.rows.find((row) => row.inviteCode === '000000');
    if (!root) {
        throw new Error('missing root');
    }
    const adminRow = stage.db.adminUser.create({
        data: {
            username: 'root',
            displayName: '运营',
            passwordHash: 'x',
            status: 'active',
            createdAt: new Date(),
            updatedAt: new Date(),
        },
    });
    return {
        userId: root.id,
        operator: { id: adminRow.id, username: 'root', displayName: '运营' },
    };
}
describe('admin wallet adjustments', () => {
    it('credits points with linked offline cash inflow and writes both ledger rows', async () => {
        const stage = (0, stage4_harness_1.buildStage4)();
        const { userId, operator } = await boot(stage);
        const view = await stage.walletAdmin.adjust(operator, userId, {
            walletType: 'points',
            direction: 'credit',
            amountFen: '500',
            remark: '收到用户线下现金转账，补录积分',
            cashDirection: 'inflow',
            cashAmountFen: '500',
        });
        expect(view.amountFen).toBe(500n);
        expect(view.operatorName).toBe('运营');
        const balances = await stage.walletAdmin.balances(userId);
        expect(balances.points.balanceFen).toBe(500n);
        const ledger = await stage.walletAdmin.ledger(userId, 'points', 1, 20);
        const entry = ledger.items.find((item) => item.bizType === 'admin_adjust');
        expect(entry).toBeDefined();
        expect(entry?.bizId).toBe(view.id.toString());
        expect(entry?.direction).toBe('credit');
        const cashRow = stage.db.cashLedgerEntry.rows.find((row) => row.bizType === 'wallet_adjust' && row.bizId === view.id.toString());
        expect(cashRow).toBeDefined();
        expect(cashRow?.direction).toBe('inflow');
        expect(cashRow?.amountFen).toBe(500n);
        const list = await stage.walletAdmin.adjustments({ userId, page: 1, pageSize: 20 });
        expect(list.items).toEqual([
            expect.objectContaining({
                userId,
                walletType: 'points',
                direction: 'credit',
                amountFen: 500n,
                remark: '收到用户线下现金转账，补录积分',
                cashDirection: 'inflow',
                operatorName: '运营',
            }),
        ]);
    });
    it('debits consumption without cash and rejects overdraft', async () => {
        const stage = (0, stage4_harness_1.buildStage4)();
        const { userId, operator } = await boot(stage);
        await stage.walletAdmin.adjust(operator, userId, {
            walletType: 'consumption',
            direction: 'credit',
            amountFen: '300',
            remark: '线下补偿',
            cashDirection: 'none',
        });
        await stage.walletAdmin.adjust(operator, userId, {
            walletType: 'consumption',
            direction: 'debit',
            amountFen: '200',
            remark: '误充扣回',
            cashDirection: 'none',
        });
        const balances = await stage.walletAdmin.balances(userId);
        expect(balances.consumption.balanceFen).toBe(100n);
        await expect(stage.walletAdmin.adjust(operator, userId, {
            walletType: 'consumption',
            direction: 'debit',
            amountFen: '999999',
            remark: '超额扣减',
            cashDirection: 'none',
        })).rejects.toThrow(common_1.ConflictException);
        expect(stage.db.cashLedgerEntry.rows.filter((row) => row.bizType === 'wallet_adjust')).toHaveLength(0);
    });
    it('rejects withdrawable wallet, empty remark and bad cash direction', async () => {
        const stage = (0, stage4_harness_1.buildStage4)();
        const { userId, operator } = await boot(stage);
        await expect(stage.walletAdmin.adjust(operator, userId, {
            walletType: 'withdrawable',
            direction: 'credit',
            amountFen: '100',
            remark: 'x',
            cashDirection: 'none',
        })).rejects.toThrow(common_1.BadRequestException);
        await expect(stage.walletAdmin.adjust(operator, userId, {
            walletType: 'points',
            direction: 'credit',
            amountFen: '100',
            remark: '  ',
            cashDirection: 'none',
        })).rejects.toThrow(common_1.BadRequestException);
        await expect(stage.walletAdmin.adjust(operator, userId, {
            walletType: 'points',
            direction: 'credit',
            amountFen: '100',
            remark: '备注',
            cashDirection: 'sideways',
        })).rejects.toThrow(common_1.BadRequestException);
    });
});
//# sourceMappingURL=wallet-adjustments.spec.js.map