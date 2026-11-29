import { BadRequestException } from '@nestjs/common';
import { NetworkAdminService } from '../src/modules/rewards/admin/network-admin.service';
import { MarketPerformanceService } from '../src/modules/rewards/market-performance.service';
import { buildStage2, graftMarket, loginBuyer } from './support/stage2-harness';

describe('network admin market subtree', () => {
  function at(seconds: number): Date {
    return new Date(Date.UTC(2020, 0, 1, 0, 0, seconds));
  }

  function service(stage: ReturnType<typeof buildStage2>): NetworkAdminService {
    return new NetworkAdminService(
      stage.db as never,
      new MarketPerformanceService(stage.db as never),
    );
  }

  async function rootId(stage: ReturnType<typeof buildStage2>): Promise<bigint> {
    await stage.users.onModuleInit();
    const root = stage.db.user.rows.find((row) => row.inviteCode === '000000');
    if (!root) throw new Error('missing root');
    return root.id;
  }

  it('returns the subtree rooted at the queried user with relative depths', async () => {
    const stage = buildStage2();
    const root = await rootId(stage);
    const a = await loginBuyer(stage, 'user-a', root);
    graftMarket(stage.db, a, root, at(1));
    const b = await loginBuyer(stage, 'user-b', root);
    graftMarket(stage.db, b, root, at(2));
    const x = await loginBuyer(stage, 'user-x', a);
    graftMarket(stage.db, x, a, at(3));

    const result = await service(stage).marketSubtree(a, 5);
    expect(result.seated).toBe(true);
    expect(result.items.map((item) => [item.userId.toString(), item.depth])).toEqual([
      [a.toString(), 0],
      [x.toString(), 1],
    ]);
    expect(result.items[1]!.parentUserId).toBe(a);
    expect(result.items[1]!.slot).toBe(1);
    expect(result.items[1]!.childCount).toBe(0);
  });

  it('honors the depth limit', async () => {
    const stage = buildStage2();
    const root = await rootId(stage);
    const a = await loginBuyer(stage, 'user-a', root);
    graftMarket(stage.db, a, root, at(1));
    const x = await loginBuyer(stage, 'user-x', a);
    graftMarket(stage.db, x, a, at(2));
    const y = await loginBuyer(stage, 'user-y', x);
    graftMarket(stage.db, y, x, at(3));

    const result = await service(stage).marketSubtree(a, 1);
    expect(result.items.map((item) => item.userId.toString())).toEqual([
      a.toString(),
      x.toString(),
    ]);
  });

  it('rejects invalid depth and unseated users', async () => {
    const stage = buildStage2();
    const root = await rootId(stage);
    const a = await loginBuyer(stage, 'user-a', root);

    await expect(service(stage).marketSubtree(a, 0)).rejects.toThrow(BadRequestException);
    await expect(service(stage).marketSubtree(a, 21)).rejects.toThrow(BadRequestException);

    const stranger = await loginBuyer(stage, 'user-stranger', root);
    const result = await service(stage).marketSubtree(stranger, 5);
    expect(result.seated).toBe(false);
    expect(result.items).toEqual([]);
  });
});
