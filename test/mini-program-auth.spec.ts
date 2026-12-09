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

/** 两阶段注册的辅助：一键登录拿到注册凭证，再用有效邀请码完成注册。 */
async function registerInvited(
  users: Awaited<ReturnType<typeof buildStage1>>['users'],
  code: string,
  phoneCode: string,
  nickname?: string,
  inviteCode = ROOT_INVITE_CODE,
) {
  const login = await users.loginOrRegisterWithPhone(code, phoneCode, nickname);
  if (login.status !== 'need_register') {
    throw new Error('expected need_register for a new openid');
  }
  return users.registerWithTicket(login.registerTicket, inviteCode);
}

describe('mini program login and preview auth', () => {
  it('keeps the later login providers reserved and does not use them as the mini-program key', () => {
    expect(RESERVED_LOGIN_PROVIDERS).toEqual(['wechat_oa', 'wechat_web', 'sms_phone']);
    expect(IDENTITY_PROVIDERS.wechatMini).toBe('wechat_mini');
    expect(RESERVED_LOGIN_PROVIDERS).not.toContain(IDENTITY_PROVIDERS.wechatMini);
  });

  it('logs in by openid after invited registration and does not merge on unionid', async () => {
    const { db, users, wechat, tokens } = buildStage1();
    await users.onModuleInit();
    wechat.logins.set('code-a', { openid: 'openid-a', unionid: 'union-1' });
    wechat.logins.set('code-b', { openid: 'openid-b', unionid: 'union-1' });
    wechat.phones.set('phone-a', '13800138000');
    wechat.phones.set('phone-b', '13800138001');
    const first = await registerInvited(users, 'code-a', 'phone-a');
    const second = await registerInvited(users, 'code-b', 'phone-b');

    // 旧版仅 wx.login 的接口只认已注册用户，不再自动建号。
    const again = await users.loginWithMiniProgram(' code-a ');
    expect(again.user.id).toBe(first.user.id);
    expect(again.user.member).toBe(false);
    expect(again.user.inviteCode).toBeNull();
    expect(again.tokenType).toBe('Bearer');
    await expect(tokens.verify(again.token)).resolves.toEqual({ sub: first.user.id });
    const wire = JSON.stringify(toJsonSafe(again.user));
    expect(wire).toContain(`"id":"${first.user.id.toString()}"`);

    expect(second.user.id).not.toBe(first.user.id);
    expect(db.userIdentity.rows.filter((row) => row.unionId === 'union-1')).toHaveLength(2);
    // 市场树仍只有根账户一个节点，注册不产生市场树节点。
    expect(db.marketTreeNode.rows).toHaveLength(1);
    expect(db.userIdentity.rows.some((row) => row.provider === IDENTITY_PROVIDERS.smsPhone)).toBe(
      false,
    );

    wechat.logins.set('code-x', { openid: 'openid-x', unionid: null });
    await expect(users.loginWithMiniProgram('code-x')).rejects.toThrow('账号尚未注册');
    expect(db.userIdentity.rows.filter((row) => row.identifier === 'openid-x')).toHaveLength(0);
  });

  it('refreshes a real session with the existing token', async () => {
    const { db, users, wechat, tokens } = buildStage1();
    await users.onModuleInit();
    wechat.logins.set('code-session', { openid: 'openid-session', unionid: null });
    wechat.phones.set('phone-session', '13800138009');
    const created = await registerInvited(users, 'code-session', 'phone-session');

    const refreshed = await users.refreshSession(created.user.id);
    expect(refreshed.user.id).toBe(created.user.id);
    expect(refreshed.user.member).toBe(false);
    await expect(tokens.verify(refreshed.token)).resolves.toEqual({ sub: created.user.id });
    await expect(users.refreshSession(999999n)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(db.user.rows).toHaveLength(2);
  });

  it('rejects a disabled user and does not issue a token', async () => {
    const { db, users, wechat, tokens, adminUsers } = buildStage1();
    await users.onModuleInit();
    wechat.logins.set('code-a', { openid: 'openid-a', unionid: null });
    wechat.phones.set('phone-a', '13800138000');
    const created = await registerInvited(users, 'code-a', 'phone-a');
    const guard = new MiniProgramTokenGuard(tokens, db as unknown as PrismaService);
    const allowed = context(`Bearer ${created.token}`);
    await expect(guard.canActivate(allowed.execution)).resolves.toBe(true);

    await adminUsers.disable(created.user.id);
    await expect(users.loginWithMiniProgram('code-a')).rejects.toThrow('账号已停用');
    expect(db.user.rows).toHaveLength(2); // 根账户 + 这个注册用户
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
    await users.onModuleInit();
    wechat.logins.set('code-a', { openid: 'openid-a', unionid: null });
    wechat.logins.set('code-b', { openid: 'openid-b', unionid: null });
    wechat.phones.set('phone-a', '13800138000');
    wechat.phones.set('phone-b', '13800138001');
    const first = await registerInvited(users, 'code-a', 'phone-a');
    const bound = await users.bindWechatPhone(first.user.id, 'phone-a');
    expect(bound.phone).toBe('13800138000');
    const second = await registerInvited(users, 'code-b', 'phone-b');
    await users.bindWechatPhone(second.user.id, 'phone-b');
    expect(second.user.id).not.toBe(first.user.id);
    expect(db.user.rows.filter((row) => row.phone === '13800138001')).toHaveLength(1);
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
    wechat.phones.set('phone-a', '13800138002');
    const buyer = await registerInvited(users, 'code-a', 'phone-a');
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

describe('two-phase one-tap login and register', () => {
  it('returns need_register for a new openid, then registers with the invite code and reuses the account on later logins', async () => {
    const { db, users, wechat } = buildStage1();
    await users.onModuleInit();
    const root = db.user.rows.find((row) => row.inviteCode === ROOT_INVITE_CODE);
    if (!root) {
      throw new Error('missing root');
    }
    wechat.logins.set('code-a', { openid: 'openid-a', unionid: null });
    wechat.phones.set('phone-a', '13800000001');

    // 阶段一：全新用户不建号，返回注册凭证与打码手机号。
    const firstLogin = await users.loginOrRegisterWithPhone('code-a', 'phone-a', '张三');
    expect(firstLogin.status).toBe('need_register');
    if (firstLogin.status !== 'need_register') {
      throw new Error('expected need_register');
    }
    expect(firstLogin.phoneMasked).toBe('138****0001');
    expect(firstLogin.nickname).toBe('张三');
    expect(db.user.rows.filter((row) => row.phone === '13800000001')).toHaveLength(0);
    expect(db.userIdentity.rows.filter((row) => row.identifier === 'openid-a')).toHaveLength(0);

    // 阶段二：凭证 + 邀请码完成注册，建号与邀请绑定同事务。
    const first = await users.registerWithTicket(firstLogin.registerTicket, ROOT_INVITE_CODE);
    expect(first.user.phone).toBe('13800000001');
    expect(first.user.nickname).toBe('张三');
    expect(db.user.rows.find((row) => row.id === first.user.id)?.phone).toBe('13800000001');
    const invite = db.inviteTreeNode.rows.find((row) => row.userId === first.user.id);
    expect(invite?.parentUserId).toBe(root.id);

    // 再次登录：已有用户直接返回会话，号码变化跟随更新，自定义昵称不被覆盖。
    wechat.phones.set('phone-b', '13900000002');
    const second = await users.loginOrRegisterWithPhone('code-a', 'phone-b', '李四');
    expect(second.status).toBe('ok');
    if (second.status !== 'ok') {
      throw new Error('expected ok for an existing user');
    }
    expect(second.user.id).toBe(first.user.id);
    expect(second.user.phone).toBe('13900000002');
    expect(second.user.nickname).toBe('张三');
    expect(db.inviteTreeNode.rows.filter((row) => row.userId === first.user.id)).toHaveLength(1);

    // 阶段二凭证重复使用：用户已存在，等价于登录，不会建第二个号。
    const replay = await users.registerWithTicket(firstLogin.registerTicket, ROOT_INVITE_CODE);
    expect(replay.user.id).toBe(first.user.id);
    expect(db.user.rows.filter((row) => row.id === first.user.id)).toHaveLength(1);
  });

  it('keeps the default nickname from stage one and adopts the quick-fill nickname on later login', async () => {
    const { users, wechat } = buildStage1();
    await users.onModuleInit();
    wechat.logins.set('code-c', { openid: 'openid-c', unionid: null });
    wechat.phones.set('phone-c', '13700000003');
    const registered = await registerInvited(users, 'code-c', 'phone-c');
    expect(registered.user.nickname).toBe('微信用户');

    const fourth = await users.loginOrRegisterWithPhone('code-c', 'phone-c', '王五');
    expect(fourth.status).toBe('ok');
    if (fourth.status !== 'ok') {
      throw new Error('expected ok');
    }
    expect(fourth.user.id).toBe(registered.user.id);
    expect(fourth.user.nickname).toBe('王五');
  });

  it('requires a valid invite code at the register stage and leaves no half account', async () => {
    const { db, users, wechat } = buildStage1();
    await users.onModuleInit();
    wechat.logins.set('code-a', { openid: 'openid-a', unionid: null });
    wechat.phones.set('phone-a', '13800000001');
    const login = await users.loginOrRegisterWithPhone('code-a', 'phone-a', '张三');
    if (login.status !== 'need_register') {
      throw new Error('expected need_register');
    }

    await expect(users.registerWithTicket(login.registerTicket, '999999')).rejects.toThrow(
      '邀请码不正确',
    );
    await expect(users.registerWithTicket(login.registerTicket, '12345')).rejects.toThrow(
      '请填写 6 位数字邀请码完成注册',
    );
    // 失败后不留任何半成品账号。
    expect(db.user.rows.filter((row) => row.phone === '13800000001')).toHaveLength(0);
    expect(db.userIdentity.rows).toHaveLength(1); // 仅根账户（无微信身份）

    // 有效邀请码可正常注册。
    const session = await users.registerWithTicket(login.registerTicket, ROOT_INVITE_CODE);
    expect(db.user.rows.find((row) => row.id === session.user.id)?.phone).toBe('13800000001');
  });

  it('rejects invalid, tampered or malformed register tickets', async () => {
    const { users, wechat } = buildStage1();
    await users.onModuleInit();
    wechat.logins.set('code-a', { openid: 'openid-a', unionid: null });
    wechat.phones.set('phone-a', '13800000001');
    const login = await users.loginOrRegisterWithPhone('code-a', 'phone-a', '张三');
    if (login.status !== 'need_register') {
      throw new Error('expected need_register');
    }
    const ticket = login.registerTicket;

    await expect(users.registerWithTicket('short', ROOT_INVITE_CODE)).rejects.toThrow(
      '注册凭证无效',
    );
    // 篡改签名：末位字符替换后必须被拒。
    const tampered = ticket.endsWith('A') ? `${ticket.slice(0, -1)}B` : `${ticket.slice(0, -1)}A`;
    await expect(users.registerWithTicket(tampered, ROOT_INVITE_CODE)).rejects.toThrow(
      '注册凭证无效',
    );
    await expect(users.registerWithTicket(`${ticket}.extra`, ROOT_INVITE_CODE)).rejects.toThrow(
      '注册凭证无效',
    );
  });

  it('requires a valid phone code and rejects unknown login codes', async () => {
    const { users, wechat } = buildStage1();
    await users.onModuleInit();
    wechat.logins.set('code-a', { openid: 'openid-a', unionid: null });
    await expect(users.loginOrRegisterWithPhone('code-a', 'missing-phone')).rejects.toThrow(
      '微信手机号获取失败',
    );
    await expect(users.loginOrRegisterWithPhone('unknown', 'phone-x')).rejects.toThrow(
      '微信登录失败',
    );
    await expect(users.loginOrRegisterWithPhone('', '')).rejects.toThrow('登录码不正确');
  });
});

describe('mini program account claim (new openid + registered phone)', () => {
  it('requires the SMS code to claim a registered phone onto a new openid, then logs into the same account', async () => {
    const { db, users, wechat, smsCodes } = buildStage1();
    await users.onModuleInit();
    // 既有账号：用微信 A + 手机号 13800138000 注册。
    wechat.logins.set('code-a', { openid: 'openid-a', unionid: null });
    wechat.phones.set('phone-a', '13800138000');
    const owner = await registerInvited(users, 'code-a', 'phone-a');

    // 新微信授权到同一个已注册手机号：不能直接建号，也不能凭号码放行。
    wechat.logins.set('code-b', { openid: 'openid-b', unionid: 'union-b' });
    const first = await users.loginOrRegisterWithPhone('code-b', 'phone-a');
    expect(first.status).toBe('need_verify');
    if (first.status !== 'need_verify') {
      throw new Error('expected need_verify');
    }
    expect(first.phoneMasked).toBe('138****8000');
    expect(db.user.rows).toHaveLength(2); // 根账户 + 既有账号，没有多建号
    expect(db.userIdentity.rows.filter((row) => row.identifier === 'openid-b')).toHaveLength(0);

    // 认领凭证可用于向该号码发验证码，前端无需拿到完整号码。
    const sent = await users.sendMiniClaimCode(first.claimTicket);
    expect(sent.expiresInSeconds).toBe(300);
    expect(smsCodes.sent).toEqual(['13800138000']);

    // 错误验证码被拒，且不绑定 openid。
    smsCodes.failVerify = true;
    await expect(users.claimMiniAccount(first.claimTicket, '000000')).rejects.toThrow(
      '验证码不正确',
    );
    expect(db.userIdentity.rows.filter((row) => row.identifier === 'openid-b')).toHaveLength(0);
    smsCodes.failVerify = false;

    // 正确验证码：openid 绑到既有账号，登录同一账号，验证码被消费。
    const claimed = await users.claimMiniAccount(first.claimTicket, '123456');
    expect(claimed.user.id).toBe(owner.user.id);
    expect(smsCodes.consumed).toContain('13800138000');
    const bound = db.userIdentity.rows.find((row) => row.identifier === 'openid-b');
    expect(bound?.userId).toBe(owner.user.id);
    expect(bound?.provider).toBe(IDENTITY_PROVIDERS.wechatMini);
    expect(bound?.unionId).toBe('union-b');
    expect(db.user.rows).toHaveLength(2);

    // 认领后再登录：openid 已命中，直接登录。
    const again = await users.loginOrRegisterWithPhone('code-b', 'phone-a');
    expect(again.status).toBe('ok');
    if (again.status === 'ok') {
      expect(again.user.id).toBe(owner.user.id);
    }

    // 凭证重放：openid 已存在，等价登录，不会重复绑身份、不会多建号。
    const replay = await users.claimMiniAccount(first.claimTicket, '123456');
    expect(replay.user.id).toBe(owner.user.id);
    expect(db.userIdentity.rows.filter((row) => row.identifier === 'openid-b')).toHaveLength(1);
  });

  it('rejects tampered, wrong-type and expired-shaped claim tickets', async () => {
    const { db, users, wechat } = buildStage1();
    await users.onModuleInit();
    wechat.logins.set('code-a', { openid: 'openid-a', unionid: null });
    wechat.phones.set('phone-a', '13800138000');
    await registerInvited(users, 'code-a', 'phone-a');

    wechat.logins.set('code-b', { openid: 'openid-b', unionid: null });
    const claim = await users.loginOrRegisterWithPhone('code-b', 'phone-a');
    if (claim.status !== 'need_verify') {
      throw new Error('expected need_verify');
    }
    const tampered = claim.claimTicket.endsWith('A')
      ? `${claim.claimTicket.slice(0, -1)}B`
      : `${claim.claimTicket.slice(0, -1)}A`;
    await expect(users.claimMiniAccount('short', '123456')).rejects.toThrow(/凭证无效/);
    await expect(users.claimMiniAccount(tampered, '123456')).rejects.toThrow(/凭证无效/);

    // 注册凭证不能当认领凭证用（类型混淆防护）。
    wechat.phones.set('phone-c', '13800138002');
    wechat.logins.set('code-c', { openid: 'openid-c', unionid: null });
    const reg = await users.loginOrRegisterWithPhone('code-c', 'phone-c');
    if (reg.status !== 'need_register') {
      throw new Error('expected need_register');
    }
    await expect(users.claimMiniAccount(reg.registerTicket, '123456')).rejects.toThrow(
      '认领凭证无效',
    );
    await expect(users.sendMiniClaimCode(reg.registerTicket)).rejects.toThrow('认领凭证无效');
    expect(db.userIdentity.rows.filter((row) => row.identifier === 'openid-b')).toHaveLength(0);
  });

  it('opens a brand-new phone straight to registration without SMS claiming', async () => {
    const { users, wechat } = buildStage1();
    await users.onModuleInit();
    wechat.logins.set('code-new', { openid: 'openid-new', unionid: null });
    wechat.phones.set('phone-new', '13800138009');
    const first = await users.loginOrRegisterWithPhone('code-new', 'phone-new');
    expect(first.status).toBe('need_register');
  });
});
