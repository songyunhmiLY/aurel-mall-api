import { BadRequestException, ConflictException } from '@nestjs/common';
import { buildStage4 } from './support/stage4-harness';
import type { AdminPrincipal } from '../src/common/auth/admin-principal';

/** 引导系统根账户与操作员账号，调账目标用根账户。 */
async function boot(stage: ReturnType<typeof buildStage4>): Promise<{
  userId: bigint;
  operator: AdminPrincipal;
}> {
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
    const stage = buildStage4();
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

    // 钱包流水：bizType=admin_adjust、bizId=调账单号
    const ledger = await stage.walletAdmin.ledger(userId, 'points', 1, 20);
    const entry = ledger.items.find((item) => item.bizType === 'admin_adjust');
    expect(entry).toBeDefined();
    expect(entry?.bizId).toBe(view.id.toString());
    expect(entry?.direction).toBe('credit');

    // 现金流水：线下收现凭证，bizType=wallet_adjust、bizId=调账单号
    const cashRow = stage.db.cashLedgerEntry.rows.find(
      (row) => row.bizType === 'wallet_adjust' && row.bizId === view.id.toString(),
    );
    expect(cashRow).toBeDefined();
    expect(cashRow?.direction).toBe('inflow');
    expect(cashRow?.amountFen).toBe(500n);

    // 划转记录列表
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
    const stage = buildStage4();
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

    await expect(
      stage.walletAdmin.adjust(operator, userId, {
        walletType: 'consumption',
        direction: 'debit',
        amountFen: '999999',
        remark: '超额扣减',
        cashDirection: 'none',
      }),
    ).rejects.toThrow(ConflictException);

    // 无现金联动时不应产生现金流水
    expect(stage.db.cashLedgerEntry.rows.filter((row) => row.bizType === 'wallet_adjust')).toHaveLength(0);
  });

  it('rejects withdrawable wallet, empty remark and bad cash direction', async () => {
    const stage = buildStage4();
    const { userId, operator } = await boot(stage);

    await expect(
      stage.walletAdmin.adjust(operator, userId, {
        walletType: 'withdrawable',
        direction: 'credit',
        amountFen: '100',
        remark: 'x',
        cashDirection: 'none',
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      stage.walletAdmin.adjust(operator, userId, {
        walletType: 'points',
        direction: 'credit',
        amountFen: '100',
        remark: '  ',
        cashDirection: 'none',
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      stage.walletAdmin.adjust(operator, userId, {
        walletType: 'points',
        direction: 'credit',
        amountFen: '100',
        remark: '备注',
        cashDirection: 'sideways',
      }),
    ).rejects.toThrow(BadRequestException);
  });
});
