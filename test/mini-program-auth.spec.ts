import { ForbiddenException, UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import { MiniProgramTokenGuard } from '../src/common/auth/mini-program-token.guard';
import { toJsonSafe } from '../src/common/http/api-response';
import type { PrismaService } from '../src/common/prisma/prisma.service';
import {
  IDENTITY_PROVIDERS,
  RESERVED_LOGIN_PROVIDERS,
  ROOT_INVITE_CODE,
  ROOT_NICKNAME,
} from '../src/modules/users/identity.constants';
import { buildStage1, stage1Env } from './support/stage1-harness';

function context(authorization?: string) {
  const request: { header: (name: string) => string | undefined; user?: { id: bigint } } = {
    header: (name: string) => (name === 'authorization' ? authorization : undefined),
  };
  return {
    request,
    execution: {
      switchToHttp: () => ({ getRequest: () => request }),
    } as ExecutionContext,
  };
}

describe('mini program login and preview auth', () => {
  it('keeps the later login providers reserved and does not use them as the mini-program key', () => {
    expect(RESERVED_LOGIN_PROVIDERS).toEqual(['wechat_oa', 'wechat_web', 'sms_phone']);
    expect(IDENTITY_PROVIDERS.wechatMini).toBe('wechat_mini');
    expect(RESERVED_LOGIN_PROVIDERS).not.toContain(IDENTITY_PROVIDERS.wechatMini);
  });

  it('finds or creates a user by mini-program openid and does not merge on unionid', async () => {
    const { db, users, wechat, tokens } = buildStage1();
    wechat.logins.set('code-a', { openid: 'openid-a', unionid: 'union-1' });
    wechat.logins.set('code-b', { openid: 'openid-b', unionid: 'union-1' });

    const first = await users.loginWithMiniProgram('code-a');
    const again = await users.loginWithMiniProgram(' code-a ');
    expect(again.user.id).toBe(first.user.id);
    expect(again.user.member).toBe(false);
    expect(again.user.inviteCode).toBeNull();
    expect(again.tokenType).toBe('Bearer');
    await expect(tokens.verify(again.token)).resolves.toEqual({ sub: first.user.id });
    const wire = JSON.stringify(toJsonSafe(again.user));
    expect(wire).toContain(`"id":"${first.user.id.toString()}"`);

    const second = await users.loginWithMiniProgram('code-b');
    expect(second.user.id).not.toBe(first.user.id);
    expect(db.userIdentity.rows.filter((row) => row.unionId === 'union-1')).toHaveLength(2);
    expect(db.marketTreeNode.rows).toHaveLength(0);
    expect(db.userIdentity.rows.some((row) => row.provider === IDENTITY_PROVIDERS.smsPhone)).toBe(
      false,
    );
  });

  it('rejects a disabled user and does not issue a token', async () => {
    const { db, users, wechat, tokens, adminUsers } = buildStage1();
    wechat.logins.set('code-a', { openid: 'openid-a', unionid: null });
    const created = await users.loginWithMiniProgram('code-a');
    const guard = new MiniProgramTokenGuard(tokens, db as unknown as PrismaService);
    const allowed = context(`Bearer ${created.token}`);
    await expect(guard.canActivate(allowed.execution)).resolves.toBe(true);

    await adminUsers.disable(created.user.id);
    await expect(users.loginWithMiniProgram('code-a')).rejects.toThrow('账号已停用');
    expect(db.user.rows).toHaveLength(1);
    await expect(
      guard.canActivate(context(`Bearer ${created.token}`).execution),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    await adminUsers.enable(created.user.id);
    const restored = await users.loginWithMiniProgram('code-a');
    expect(restored.user.id).toBe(created.user.id);
    expect(restored.user.status).toBe('active');
  });

  it('ignores preview login unless ALLOW_PREVIEW_AUTH is on', async () => {
    const env = stage1Env();
    const { db, users, wechat } = buildStage1(env);
    await expect(users.loginPreview('alice')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(users.loginPreview('not a valid subject')).rejects.toThrow('预览登录未启用');
    expect(db.user.rows).toHaveLength(0);
    expect(wechat.calls).toBe(0);

    env.allowPreviewAuth = true;
    const alice = await users.loginPreview('alice');
    const aliceAgain = await users.loginPreview('alice');
    const bob = await users.loginPreview('bob');
    expect(aliceAgain.user.id).toBe(alice.user.id);
    expect(bob.user.id).not.toBe(alice.user.id);
    expect(alice.user.member).toBe(false);
    expect(db.marketTreeNode.rows).toHaveLength(0);
    expect(db.userIdentity.rows.every((row) => row.provider === IDENTITY_PROVIDERS.preview)).toBe(
      true,
    );
  });

  it('binds a wechat phone onto the current user without merging accounts', async () => {
    const { db, users, wechat } = buildStage1();
    wechat.logins.set('code-a', { openid: 'openid-a', unionid: null });
    wechat.logins.set('code-b', { openid: 'openid-b', unionid: null });
    wechat.phones.set('phone-a', '13800138000');
    wechat.phones.set('phone-b', '13800138000');
    const first = await users.loginWithMiniProgram('code-a');
    const bound = await users.bindWechatPhone(first.user.id, 'phone-a');
    expect(bound.phone).toBe('13800138000');
    const second = await users.loginWithMiniProgram('code-b');
    await users.bindWechatPhone(second.user.id, 'phone-b');
    expect(second.user.id).not.toBe(first.user.id);
    expect(db.user.rows.filter((row) => row.phone === '13800138000')).toHaveLength(2);
    expect(db.userIdentity.rows.some((row) => row.provider === IDENTITY_PROVIDERS.smsPhone)).toBe(
      false,
    );
  });

  it('bootstraps only the root member, with both tree roots and the root invite code', async () => {
    const { db, users, wechat } = buildStage1();
    await users.onModuleInit();
    await users.onModuleInit();
    const roots = db.user.rows.filter((row) => row.inviteCode === ROOT_INVITE_CODE);
    expect(roots).toHaveLength(1);
    const root = roots[0];
    if (!root) {
      throw new Error('missing root');
    }
    expect(root.nickname).toBe(ROOT_NICKNAME);
    expect(root.status).toBe('active');
    expect(await users.isMember(root.id)).toBe(true);
    expect(db.inviteTreeNode.rows).toEqual([
      expect.objectContaining({
        userId: root.id,
        parentUserId: null,
        depth: 0,
        path: `/${root.id.toString()}/`,
      }),
    ]);
    expect(db.marketTreeNode.rows).toEqual([
      expect.objectContaining({
        userId: root.id,
        parentUserId: null,
        depth: 0,
      }),
    ]);

    wechat.logins.set('code-a', { openid: 'openid-a', unionid: null });
    const buyer = await users.loginWithMiniProgram('code-a');
    expect(buyer.user.member).toBe(false);
    expect(db.marketTreeNode.rows).toHaveLength(1);
    expect(db.user.rows.filter((row) => row.inviteCode === ROOT_INVITE_CODE)).toHaveLength(1);

    await db.user.update({
      where: { id: root.id },
      data: { inviteCode: 'ROOT' },
    });
    await users.onModuleInit();
    expect(db.user.rows.find((row) => row.id === root.id)?.inviteCode).toBe('000000');
    expect(db.user.rows.filter((row) => row.inviteCode === 'ROOT')).toHaveLength(0);
  });
});

describe('one-tap login with phone', () => {
  it('creates a user with phone, nickname and inviter, then reuses the account and updates phone on later logins', async () => {
    const { db, users, wechat } = buildStage1();
    await users.onModuleInit();
    const root = db.user.rows.find((row) => row.inviteCode === ROOT_INVITE_CODE);
    if (!root) {
      throw new Error('missing root');
    }
    wechat.logins.set('code-a', { openid: 'openid-a', unionid: null });
    wechat.phones.set('phone-a', '13800000001');

    const first = await users.loginOrRegisterWithPhone('code-a', 'phone-a', '张三', ROOT_INVITE_CODE);
    expect(first.user.phone).toBe('13800000001');
    expect(first.user.nickname).toBe('张三');
    const created = db.user.rows.find((row) => row.id === first.user.id);
    expect(created?.phone).toBe('13800000001');
    // 注册即绑定邀请关系。
    const invite = db.inviteTreeNode.rows.find((row) => row.userId === first.user.id);
    expect(invite?.parentUserId).toBe(root.id);

    // 再次登录：同一账号，号码变化则跟随更新，自定义昵称不被覆盖，邀请码被忽略。
    wechat.phones.set('phone-b', '13900000002');
    const second = await users.loginOrRegisterWithPhone('code-a', 'phone-b', '李四');
    expect(second.user.id).toBe(first.user.id);
    expect(second.user.phone).toBe('13900000002');
    expect(second.user.nickname).toBe('张三');
    expect(db.inviteTreeNode.rows.filter((row) => row.userId === first.user.id)).toHaveLength(1);

    // 默认昵称用户会在一键登录时采纳快速填入的昵称。
    wechat.logins.set('code-c', { openid: 'openid-c', unionid: null });
    wechat.phones.set('phone-c', '13700000003');
    const third = await users.loginOrRegisterWithPhone('code-c', 'phone-c', undefined, ROOT_INVITE_CODE);
    expect(third.user.nickname).toBe('微信用户');
    const fourth = await users.loginOrRegisterWithPhone('code-c', 'phone-c', '王五');
    expect(fourth.user.id).toBe(third.user.id);
    expect(fourth.user.nickname).toBe('王五');
  });

  it('requires a valid invite code to register a new user', async () => {
    const { db, users, wechat } = buildStage1();
    await users.onModuleInit();
    wechat.logins.set('code-a', { openid: 'openid-a', unionid: null });
    wechat.phones.set('phone-a', '13800000001');

    await expect(users.loginOrRegisterWithPhone('code-a', 'phone-a', '张三')).rejects.toThrow(
      '请填写 6 位数字邀请码完成注册',
    );
    await expect(users.loginOrRegisterWithPhone('code-a', 'phone-a', '张三', '999999')).rejects.toThrow(
      '邀请码不正确',
    );
    // 失败后不留任何半成品账号。
    expect(db.user.rows.filter((row) => row.phone === '13800000001')).toHaveLength(0);
    expect(db.userIdentity.rows).toHaveLength(1); // 仅根账户（无微信身份）

    // 有效邀请码可正常注册。
    const session = await users.loginOrRegisterWithPhone('code-a', 'phone-a', '张三', ROOT_INVITE_CODE);
    expect(db.user.rows.find((row) => row.id === session.user.id)?.phone).toBe('13800000001');
  });

  it('requires a valid phone code and rejects unknown login codes', async () => {
    const { users, wechat } = buildStage1();
    await users.onModuleInit();
    wechat.logins.set('code-a', { openid: 'openid-a', unionid: null });
    await expect(users.loginOrRegisterWithPhone('code-a', 'missing-phone', undefined, ROOT_INVITE_CODE)).rejects.toThrow(
      '微信手机号获取失败',
    );
    await expect(users.loginOrRegisterWithPhone('unknown', 'phone-x', undefined, ROOT_INVITE_CODE)).rejects.toThrow(
      '微信登录失败',
    );
    await expect(users.loginOrRegisterWithPhone('', '', undefined, ROOT_INVITE_CODE)).rejects.toThrow(
      '登录码不正确',
    );
  });
});
