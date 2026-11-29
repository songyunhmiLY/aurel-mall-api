import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { buildStage2, graftMarket, marketNode, loginBuyer } from './support/stage2-harness';
import type { Stage1Db } from './support/stage1-db';

describe('admin blank user creation', () => {
  function at(seconds: number): Date {
    return new Date(Date.UTC(2020, 0, 1, 0, 0, seconds));
  }

  async function rootId(stage: ReturnType<typeof buildStage2>): Promise<bigint> {
    await stage.users.onModuleInit();
    const root = stage.db.user.rows.find((row) => row.inviteCode === '000000');
    if (!root) {
      throw new Error('missing root');
    }
    return root.id;
  }

  function credentialOf(db: Stage1Db, userId: bigint) {
    return db.userPasswordCredential.rows.find((row) => row.userId === userId);
  }

  it('creates a blank user with default nickname, invite relation and working credential', async () => {
    const stage = buildStage2();
    const root = await rootId(stage);
    const inviter = await loginBuyer(stage, 'user-a', root);
    const inviterRow = stage.db.user.rows.find((row) => row.id === inviter)!;

    const view = await stage.adminUsers.createBlank(1n, { inviterId: inviter.toString() });
    expect(view.seated).toBe(false);
    expect(view.nickname).toBe(`${String(inviterRow.nickname)}占座`);
    expect(view.account).toBe(`u${view.userId}`);

    const invite = stage.db.inviteTreeNode.rows.find((row) => String(row.userId) === view.userId);
    expect(invite?.parentUserId).toBe(inviter);
    const inviterInvite = stage.db.inviteTreeNode.rows.find((row) => row.userId === inviter)!;
    expect(invite?.path).toBe(`${String(inviterInvite.path)}${view.userId}/`);
    expect(invite?.depth).toBe(Number(inviterInvite.depth) + 1);

    const userRow = stage.db.user.rows.find((row) => String(row.id) === view.userId)!;
    expect(userRow.member).toBe(false);
    expect(userRow.seated).toBe(false);
    expect(marketNode(stage.db, BigInt(view.userId))).toBeNull();

    const credential = credentialOf(stage.db, BigInt(view.userId))!;
    expect(credential?.account).toBe(view.account);

    const session = await stage.users.loginWithPassword(view.account, '123456');
    expect(session.user.id.toString()).toBe(view.userId);
    await expect(stage.users.loginWithPassword(view.account, 'wrong-password')).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('honors custom account, nickname and password', async () => {
    const stage = buildStage2();
    const root = await rootId(stage);
    const inviter = await loginBuyer(stage, 'user-a', root);

    const view = await stage.adminUsers.createBlank(1n, {
      inviterId: inviter.toString(),
      account: 'custom.1',
      nickname: '张三占位',
      password: 'abcdef88',
    });
    expect(view.account).toBe('custom.1');
    expect(view.nickname).toBe('张三占位');
    const session = await stage.users.loginWithPassword('custom.1', 'abcdef88');
    expect(session.user.id.toString()).toBe(view.userId);
  });

  it('rejects a duplicate account without leaving partial rows', async () => {
    const stage = buildStage2();
    const root = await rootId(stage);
    const inviter = await loginBuyer(stage, 'user-a', root);
    await stage.adminUsers.createBlank(1n, {
      inviterId: inviter.toString(),
      account: 'dup.1',
    });
    const before = stage.db.user.rows.length;
    await expect(
      stage.adminUsers.createBlank(1n, { inviterId: inviter.toString(), account: 'dup.1' }),
    ).rejects.toThrow(BadRequestException);
    expect(stage.db.user.rows.length).toBe(before);
    expect(stage.db.inviteTreeNode.rows.filter((row) => row.parentUserId === inviter)).toHaveLength(
      1,
    );
  });

  it('seats the new user under a chosen node inside the inviter market subtree', async () => {
    const stage = buildStage2();
    const root = await rootId(stage);
    const a = await loginBuyer(stage, 'user-a', root);
    graftMarket(stage.db, a, root, at(1));
    // 目标=邀请者本人的市场节点，属于「邀请者或其子树内」的合法目标。
    const view = await stage.adminUsers.createBlank(1n, {
      inviterId: a.toString(),
      seatTargetUserId: a.toString(),
    });
    expect(view.seated).toBe(true);
    expect(view.seat?.targetUserId).toBe(a.toString());

    const node = marketNode(stage.db, BigInt(view.userId))!;
    expect(node?.parentUserId).toBe(a);
    expect(node?.slot).toBe(1);
    expect(node?.depth).toBe(2);
    const userRow = stage.db.user.rows.find((row) => String(row.id) === view.userId)!;
    expect(userRow.member).toBe(true);
    expect(userRow.seated).toBe(true);
    expect(typeof userRow.inviteCode).toBe('string');
    const audit = stage.db.marketTreeOperation.rows[0]!;
    expect(audit.opType).toBe('seat');
    expect(JSON.parse(String(audit.snapshot)).createdBy).toBe('blank-user');
  });

  it('rejects a seat target outside the inviter market subtree', async () => {
    const stage = buildStage2();
    const root = await rootId(stage);
    const a = await loginBuyer(stage, 'user-a', root);
    graftMarket(stage.db, a, root, at(1));
    const b = await loginBuyer(stage, 'user-b', root);
    graftMarket(stage.db, b, root, at(2));

    const before = stage.db.user.rows.length;
    await expect(
      stage.adminUsers.createBlank(1n, {
        inviterId: a.toString(),
        seatTargetUserId: b.toString(),
      }),
    ).rejects.toThrow(BadRequestException);
    expect(stage.db.user.rows.length).toBe(before);
    expect(stage.db.marketTreeOperation.rows).toHaveLength(0);
  });

  it('rejects a full seat target', async () => {
    const stage = buildStage2();
    const root = await rootId(stage);
    const a = await loginBuyer(stage, 'user-a', root);
    graftMarket(stage.db, a, root, at(1));
    for (const name of ['fill-1', 'fill-2', 'fill-3']) {
      const child = await loginBuyer(stage, name, a);
      graftMarket(stage.db, child, a, at(10));
    }

    await expect(
      stage.adminUsers.createBlank(1n, {
        inviterId: a.toString(),
        seatTargetUserId: a.toString(),
      }),
    ).rejects.toThrow(/已满 3 个下级/);
  });
});
