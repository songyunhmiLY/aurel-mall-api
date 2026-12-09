import { ConflictException } from '@nestjs/common';
import { ROOT_INVITE_CODE } from '../src/modules/users/identity.constants';
import { buildStage1 } from './support/stage1-harness';

const PHONE_A = '13800138000';
const PHONE_B = '13800138001';
const PHONE_C = '13800138002';
const CODE = '123456';
const PASSWORD = 'Test123456';
const NICKNAME = '张三';

async function stage() {
  const built = buildStage1();
  await built.users.onModuleInit();
  return built;
}

type Users = Awaited<ReturnType<typeof buildStage1>>['users'];

function completeProfile(
  users: Users,
  ticket: string,
  invite: string,
  nickname: string,
  password: string,
  confirm: string = password,
) {
  return users.registerWithSmsTicket(ticket, invite, nickname, password, confirm);
}

/** 从未注册的号码拿到短信注册凭证。 */
async function newPhoneTicket(
  users: Awaited<ReturnType<typeof buildStage1>>['users'],
  phone: string,
): Promise<string> {
  const outcome = await users.loginWithSmsCode(phone, CODE);
  if (outcome.status !== 'need_profile') {
    throw new Error('expected need_profile for a phone that is not registered');
  }
  return outcome.registerTicket;
}

describe('H5 sms login and register', () => {
  it('returns need_profile for an unknown phone without creating a user', async () => {
    const { db, users, smsCodes } = await stage();
    const outcome = await users.loginWithSmsCode(PHONE_A, CODE);
    expect(outcome.status).toBe('need_profile');
    if (outcome.status !== 'need_profile') return;
    expect(outcome.existing).toBe(false);
    expect(outcome.nickname).toBeNull();
    expect(outcome.inviteCode).toBeNull();
    expect(outcome.passwordSet).toBe(false);
    expect(outcome.phoneMasked).toBe('138****8000');
    expect(db.user.count()).toBe(1); // 只有系统根账户
    expect(smsCodes.consumed).toEqual([]); // 注册还没完成，验证码留着给同页注册用
  });

  it('completes registration with nickname and password in the same page', async () => {
    const { db, users, smsCodes } = await stage();
    const ticket = await newPhoneTicket(users, PHONE_A);
    const session = await completeProfile(users,
      ticket,
      ROOT_INVITE_CODE,
      NICKNAME,
      PASSWORD,
    );

    expect(session.user.phone).toBe(PHONE_A);
    expect(session.user.nickname).toBe(NICKNAME);
    expect(session.user.member).toBe(false);
    expect(session.passwordSet).toBe(true);
    expect(smsCodes.consumed).toEqual([PHONE_A]);
    expect(db.userPasswordCredential.count()).toBe(1);
    expect(db.userPasswordCredential.findFirst({ where: { userId: session.user.id } })?.account).toBe(
      PHONE_A,
    );

    const byPassword = await users.loginWithPassword(PHONE_A, PASSWORD);
    expect(byPassword.user.id).toBe(session.user.id);

    const node = db.inviteTreeNode.findFirst({ where: { userId: session.user.id } });
    expect(node?.parentUserId).toBe(1n); // 根账户
    // 手机号本身就是登录键，不额外写 user_identities 行。
    expect(db.userIdentity.count()).toBe(1);
  });

  it('rejects an empty nickname or a password outside 6–64 non-space characters', async () => {
    const { db, users } = await stage();
    const ticket = await newPhoneTicket(users, PHONE_A);
    await expect(
      completeProfile(users,ticket, ROOT_INVITE_CODE, '   ', PASSWORD),
    ).rejects.toThrow('昵称长度需在 1~32 个字符之间');
    await expect(
      completeProfile(users,ticket, ROOT_INVITE_CODE, NICKNAME, '12345'),
    ).rejects.toThrow('密码需为 6–64 位且不含空格');
    await expect(
      completeProfile(users,ticket, ROOT_INVITE_CODE, NICKNAME, 'abc defg'),
    ).rejects.toThrow('密码需为 6–64 位且不含空格');
    expect(db.user.count()).toBe(1);
    expect(db.userPasswordCredential.count()).toBe(0);
  });

  it('logs an already registered phone in directly without asking for a nickname', async () => {
    const { users, smsCodes } = await stage();
    const ticket = await newPhoneTicket(users, PHONE_A);
    const created = await completeProfile(users,
      ticket,
      ROOT_INVITE_CODE,
      NICKNAME,
      PASSWORD,
    );
    smsCodes.consumed.length = 0;

    const again = await users.loginWithSmsCode(PHONE_A, CODE);
    expect(again.status).toBe('ok');
    if (again.status !== 'ok') return;
    expect(again.user.id).toBe(created.user.id);
    expect(again.user.nickname).toBe(NICKNAME);
    expect(again.passwordSet).toBe(true);
    expect(smsCodes.consumed).toEqual([PHONE_A]);
  });

  it('rejects a wrong verification code before touching users', async () => {
    const { db, users } = await stage();
    await expect(users.loginWithSmsCode(PHONE_A, '000000')).rejects.toThrow('验证码不正确');
    expect(db.user.count()).toBe(1);
  });

  it('rolls back user creation when the invite code is invalid', async () => {
    const { db, users } = await stage();
    const ticket = await newPhoneTicket(users, PHONE_A);
    await expect(
      completeProfile(users,ticket, '999999', NICKNAME, PASSWORD),
    ).rejects.toThrow('邀请码不正确');
    expect(db.user.count()).toBe(1);
    expect(db.inviteTreeNode.count()).toBe(1); // 只有根账户节点
    expect(db.userPasswordCredential.count()).toBe(0);
  });

  it('rejects malformed or tampered tickets', async () => {
    const { users } = await stage();
    const ticket = await newPhoneTicket(users, PHONE_A);
    await expect(
      completeProfile(users,'short', ROOT_INVITE_CODE, NICKNAME, PASSWORD),
    ).rejects.toThrow('注册凭证无效');
    await expect(
      completeProfile(users,`${ticket}tampered`, ROOT_INVITE_CODE, NICKNAME, PASSWORD),
    ).rejects.toThrow('注册凭证无效');
  });

  it('keeps mini and sms tickets on separate endpoints', async () => {
    const { users, wechat } = await stage();
    wechat.logins.set('code-m', { openid: 'openid-m', unionid: null });
    wechat.phones.set('phone-m', PHONE_B);
    const mini = await users.loginOrRegisterWithPhone('code-m', 'phone-m');
    if (mini.status !== 'need_register') throw new Error('expected mini need_register');
    await expect(
      completeProfile(users,mini.registerTicket, ROOT_INVITE_CODE, NICKNAME, PASSWORD),
    ).rejects.toThrow('注册凭证无效');

    const smsTicket = await newPhoneTicket(users, PHONE_C);
    await expect(users.registerWithTicket(smsTicket, ROOT_INVITE_CODE)).rejects.toThrow(
      '注册凭证无效',
    );
    // mini 凭证在它自己的接口上仍然可用。
    await expect(
      users.registerWithTicket(mini.registerTicket, ROOT_INVITE_CODE),
    ).resolves.toBeTruthy();
  });

  it('treats a replayed or concurrent registration as a login', async () => {
    const { db, users } = await stage();
    const ticket = await newPhoneTicket(users, PHONE_A);
    const first = await completeProfile(users,
      ticket,
      ROOT_INVITE_CODE,
      NICKNAME,
      PASSWORD,
    );
    const replay = await completeProfile(users,
      ticket,
      ROOT_INVITE_CODE,
      NICKNAME,
      PASSWORD,
    );
    expect(replay.user.id).toBe(first.user.id);
    expect(db.user.count()).toBe(2);
  });

  it('offers SMS claim (not a dead-end) when a mini phone is already the H5 login key', async () => {
    const { db, users, wechat } = await stage();
    const ticket = await newPhoneTicket(users, PHONE_A);
    const owner = await completeProfile(users,ticket, ROOT_INVITE_CODE, NICKNAME, PASSWORD);

    wechat.logins.set('code-x', { openid: 'openid-x', unionid: null });
    wechat.phones.set('phone-x', PHONE_A);
    const mini = await users.loginOrRegisterWithPhone('code-x', 'phone-x');
    // 新微信 + 已注册手机号：走认领（短信验证码证明本人），不再报死胡同错误。
    expect(mini.status).toBe('need_verify');
    if (mini.status !== 'need_verify') return;
    expect(db.user.count()).toBe(2);
    expect(
      db.userIdentity.rows.filter((row) => row.identifier === 'openid-x'),
    ).toHaveLength(0);
    await expect(users.claimMiniAccount(mini.claimTicket, '000000')).rejects.toThrow(
      '验证码不正确',
    );
    const claimed = await users.claimMiniAccount(mini.claimTicket, '123456');
    expect(claimed.user.id).toBe(owner.user.id);
    expect(
      db.userIdentity.rows.filter((row) => row.identifier === 'openid-x'),
    ).toHaveLength(1);
  });

  it('never overwrites a mini users phone when another account owns that number', async () => {
    const { users, wechat } = await stage();
    wechat.logins.set('code-a', { openid: 'openid-a', unionid: null });
    wechat.logins.set('code-b', { openid: 'openid-b', unionid: null });
    wechat.phones.set('phone-a', PHONE_A);
    wechat.phones.set('phone-b', PHONE_B);
    const a = await users.loginOrRegisterWithPhone('code-a', 'phone-a');
    const b = await users.loginOrRegisterWithPhone('code-b', 'phone-b');
    if (a.status !== 'need_register' || b.status !== 'need_register') {
      throw new Error('expected need_register for both');
    }
    await users.registerWithTicket(a.registerTicket, ROOT_INVITE_CODE);
    await users.registerWithTicket(b.registerTicket, ROOT_INVITE_CODE);

    // A 换了一个微信授权号码，但那个号码属于 B：保留 A 的原号码，不合并。
    wechat.phones.set('phone-a2', PHONE_B);
    const again = await users.loginOrRegisterWithPhone('code-a', 'phone-a2');
    expect(again.status).toBe('ok');
    if (again.status !== 'ok') return;
    expect(again.user.phone).toBe(PHONE_A);
  });

  it('rejects binding a phone that belongs to another account', async () => {
    const { users, wechat } = await stage();
    const ticket = await newPhoneTicket(users, PHONE_A);
    const smsUser = await completeProfile(users,
      ticket,
      ROOT_INVITE_CODE,
      NICKNAME,
      PASSWORD,
    );
    wechat.logins.set('code-b', { openid: 'openid-b', unionid: null });
    wechat.phones.set('phone-b', PHONE_B);
    const b = await users.loginOrRegisterWithPhone('code-b', 'phone-b');
    if (b.status !== 'need_register') throw new Error('expected need_register');
    await users.registerWithTicket(b.registerTicket, ROOT_INVITE_CODE);

    // B 的号码 PHONE_B 已被占用，smsUser 不能把它绑到自己身上。
    wechat.phones.set('phone-taken', PHONE_B);
    await expect(users.bindWechatPhone(smsUser.user.id, 'phone-taken')).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('rejects a phone number that is not a mainland mobile number', async () => {
    const { users } = await stage();
    await expect(users.loginWithSmsCode('+8613800138000', CODE)).rejects.toThrow(
      '请填写正确的 11 位手机号',
    );
  });
});

describe('H5 login password setup and reset', () => {
  it('sets a password after sms verification for a user who has none', async () => {
    const { db, users, wechat } = await stage();
    wechat.logins.set('code-p', { openid: 'openid-p', unionid: null });
    wechat.phones.set('phone-p', PHONE_B);
    const mini = await users.loginOrRegisterWithPhone('code-p', 'phone-p');
    if (mini.status !== 'need_register') throw new Error('expected mini need_register');
    const session = await users.registerWithTicket(mini.registerTicket, ROOT_INVITE_CODE);
    expect(session.passwordSet).toBe(false);
    expect(await users.hasLoginPassword(session.user.id)).toBe(false);

    const updated = await users.setLoginPassword(session.user.id, CODE, PASSWORD);
    expect(updated.passwordSet).toBe(true);
    expect(await users.hasLoginPassword(session.user.id)).toBe(true);
    expect(db.userPasswordCredential.findFirst({ where: { userId: session.user.id } })?.account).toBe(
      PHONE_B,
    );
    expect((await users.loginWithPassword(PHONE_B, PASSWORD)).user.id).toBe(session.user.id);
  });

  it('resets an existing password and invalidates the old one', async () => {
    const { users } = await stage();
    const ticket = await newPhoneTicket(users, PHONE_A);
    const session = await completeProfile(users,
      ticket,
      ROOT_INVITE_CODE,
      NICKNAME,
      PASSWORD,
    );

    const next = 'NewPass123456';
    await users.setLoginPassword(session.user.id, CODE, next);
    await expect(users.loginWithPassword(PHONE_A, PASSWORD)).rejects.toThrow('账号或密码不正确');
    expect((await users.loginWithPassword(PHONE_A, next)).user.id).toBe(session.user.id);
  });

  it('rejects a wrong code and a weak password without changing the credential', async () => {
    const { users } = await stage();
    const ticket = await newPhoneTicket(users, PHONE_A);
    const session = await completeProfile(users,
      ticket,
      ROOT_INVITE_CODE,
      NICKNAME,
      PASSWORD,
    );

    await expect(users.setLoginPassword(session.user.id, '000000', 'Another123')).rejects.toThrow(
      '验证码不正确',
    );
    await expect(users.setLoginPassword(session.user.id, CODE, '12345')).rejects.toThrow(
      '密码需为 6–64 位且不含空格',
    );
    expect((await users.loginWithPassword(PHONE_A, PASSWORD)).user.id).toBe(session.user.id);
  });
});

describe('H5 sms profile completion for already registered users', () => {
  /** 小程序注册出的老用户：有昵称、有邀请关系，但没有登录密码。 */
  async function legacyUser(users: Users, wechat: ReturnType<typeof buildStage1>['wechat']) {
    wechat.logins.set('code-legacy', { openid: 'openid-legacy', unionid: null });
    wechat.phones.set('phone-legacy', PHONE_B);
    const mini = await users.loginOrRegisterWithPhone('code-legacy', 'phone-legacy');
    if (mini.status !== 'need_register') throw new Error('expected mini need_register');
    return users.registerWithTicket(mini.registerTicket, ROOT_INVITE_CODE);
  }

  it('keeps a complete old user on the direct-login path without asking for a nickname', async () => {
    const { users, smsCodes } = await stage();
    const ticket = await newPhoneTicket(users, PHONE_A);
    const created = await completeProfile(users, ticket, ROOT_INVITE_CODE, NICKNAME, PASSWORD);
    smsCodes.consumed.length = 0;

    const outcome = await users.loginWithSmsCode(PHONE_A, CODE);
    expect(outcome.status).toBe('ok');
    if (outcome.status !== 'ok') return;
    expect(outcome.user.id).toBe(created.user.id);
    expect(outcome.user.nickname).toBe(NICKNAME);
    expect(smsCodes.consumed).toEqual([PHONE_A]);
  });

  it('asks a password-less old user to complete three fields with saved values prefilled', async () => {
    const { users, wechat, smsCodes, db } = await stage();
    const legacy = await legacyUser(users, wechat);
    smsCodes.consumed.length = 0;

    const outcome = await users.loginWithSmsCode(PHONE_B, CODE);
    expect(outcome.status).toBe('need_profile');
    if (outcome.status !== 'need_profile') return;
    expect(outcome.existing).toBe(true);
    expect(outcome.nickname).toBe(legacy.user.nickname);
    expect(outcome.inviteCode).toBe(ROOT_INVITE_CODE);
    expect(outcome.passwordSet).toBe(false);
    expect(smsCodes.consumed).toEqual([]); // 补全前不消费验证码

    const session = await completeProfile(
      users,
      outcome.registerTicket,
      ROOT_INVITE_CODE,
      legacy.user.nickname,
      PASSWORD,
    );
    expect(session.user.id).toBe(legacy.user.id);
    expect(session.passwordSet).toBe(true);
    expect(db.user.count()).toBe(2); // 不重复建号
    expect(db.inviteTreeNode.count()).toBe(2); // 不重复绑定邀请
    expect((await users.loginWithPassword(PHONE_B, PASSWORD)).user.id).toBe(legacy.user.id);
    expect(smsCodes.consumed).toEqual([PHONE_B]);
  });

  it('shows all three fields when only the nickname is missing and keeps password/invite', async () => {
    const { users, wechat, db } = await stage();
    const legacy = await legacyUser(users, wechat);
    await users.setLoginPassword(legacy.user.id, CODE, PASSWORD);
    db.user.update({ where: { id: legacy.user.id }, data: { nickname: '' } });

    const outcome = await users.loginWithSmsCode(PHONE_B, CODE);
    expect(outcome.status).toBe('need_profile');
    if (outcome.status !== 'need_profile') return;
    expect(outcome.nickname).toBeNull();
    expect(outcome.inviteCode).toBe(ROOT_INVITE_CODE);
    expect(outcome.passwordSet).toBe(true);

    const session = await completeProfile(
      users,
      outcome.registerTicket,
      ROOT_INVITE_CODE,
      NICKNAME,
      PASSWORD,
    );
    expect(session.user.nickname).toBe(NICKNAME);
    expect((await users.loginWithPassword(PHONE_B, PASSWORD)).user.id).toBe(legacy.user.id);
  });

  it('refuses to change an already bound invite code and a mismatched password confirmation', async () => {
    const { users, wechat } = await stage();
    const legacy = await legacyUser(users, wechat);
    const outcome = await users.loginWithSmsCode(PHONE_B, CODE);
    if (outcome.status !== 'need_profile') throw new Error('expected need_profile');

    await expect(
      completeProfile(
        users,
        outcome.registerTicket,
        '888888',
        legacy.user.nickname,
        PASSWORD,
      ),
    ).rejects.toThrow('邀请码已设置，不能更改');
    await expect(
      completeProfile(
        users,
        outcome.registerTicket,
        ROOT_INVITE_CODE,
        legacy.user.nickname,
        PASSWORD,
        'Different123',
      ),
    ).rejects.toThrow('两次输入的密码不一致');
    expect(await users.hasLoginPassword(legacy.user.id)).toBe(false);
  });

  it('still rejects a wrong code for an incomplete old user before issuing a ticket', async () => {
    const { users, wechat } = await stage();
    await legacyUser(users, wechat);
    await expect(users.loginWithSmsCode(PHONE_B, '000000')).rejects.toThrow('验证码不正确');
  });
});
