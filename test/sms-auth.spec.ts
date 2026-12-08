import { ConflictException } from '@nestjs/common';
import { ROOT_INVITE_CODE } from '../src/modules/users/identity.constants';
import { buildStage1 } from './support/stage1-harness';

const PHONE_A = '13800138000';
const PHONE_B = '13800138001';
const PHONE_C = '13800138002';
const CODE = '123456';

async function stage() {
  const built = buildStage1();
  await built.users.onModuleInit();
  return built;
}

/** 从未注册的号码拿到短信注册凭证。 */
async function newPhoneTicket(
  users: Awaited<ReturnType<typeof buildStage1>>['users'],
  phone: string,
  nickname = '新用户',
): Promise<string> {
  const outcome = await users.loginWithSmsCode(phone, CODE, nickname);
  if (outcome.status !== 'need_register') {
    throw new Error('expected need_register for a phone that is not registered');
  }
  return outcome.registerTicket;
}

describe('H5 sms login and register', () => {
  it('returns need_register for an unknown phone without creating a user', async () => {
    const { db, users, smsCodes } = await stage();
    const outcome = await users.loginWithSmsCode(PHONE_A, CODE, '张三');
    expect(outcome.status).toBe('need_register');
    if (outcome.status !== 'need_register') return;
    expect(outcome.phoneMasked).toBe('138****8000');
    expect(db.user.count()).toBe(1); // 只有系统根账户
    expect(smsCodes.consumed).toEqual([]); // 注册还没完成，验证码留着给同页注册用
  });

  it('completes registration in the same page with a ticket and an invite code', async () => {
    const { db, users, smsCodes } = await stage();
    const ticket = await newPhoneTicket(users, PHONE_A, '张三');
    const session = await users.registerWithSmsTicket(ticket, ROOT_INVITE_CODE);

    expect(session.user.phone).toBe(PHONE_A);
    expect(session.user.nickname).toBe('张三');
    expect(session.user.member).toBe(false);
    expect(smsCodes.consumed).toEqual([PHONE_A]);

    const node = db.inviteTreeNode.findFirst({ where: { userId: session.user.id } });
    expect(node?.parentUserId).toBe(1n); // 根账户
    // 手机号本身就是登录键，不额外写 user_identities 行。
    expect(db.userIdentity.count()).toBe(1);
  });

  it('logs an already registered phone in directly and does not overwrite its nickname', async () => {
    const { users, smsCodes } = await stage();
    const ticket = await newPhoneTicket(users, PHONE_A, '张三');
    const created = await users.registerWithSmsTicket(ticket, ROOT_INVITE_CODE);
    smsCodes.consumed.length = 0;

    const again = await users.loginWithSmsCode(PHONE_A, CODE, '随便填的昵称');
    expect(again.status).toBe('ok');
    if (again.status !== 'ok') return;
    expect(again.user.id).toBe(created.user.id);
    expect(again.user.nickname).toBe('张三');
    expect(smsCodes.consumed).toEqual([PHONE_A]);
  });

  it('rejects a wrong verification code before touching users', async () => {
    const { db, users } = await stage();
    await expect(users.loginWithSmsCode(PHONE_A, '000000', '张三')).rejects.toThrow(
      '验证码不正确',
    );
    expect(db.user.count()).toBe(1);
  });

  it('rolls back user creation when the invite code is invalid', async () => {
    const { db, users } = await stage();
    const ticket = await newPhoneTicket(users, PHONE_A);
    await expect(users.registerWithSmsTicket(ticket, '999999')).rejects.toThrow('邀请码不正确');
    expect(db.user.count()).toBe(1);
    expect(db.inviteTreeNode.count()).toBe(1); // 只有根账户节点
  });

  it('rejects malformed or tampered tickets', async () => {
    const { users } = await stage();
    const ticket = await newPhoneTicket(users, PHONE_A);
    await expect(users.registerWithSmsTicket('short', ROOT_INVITE_CODE)).rejects.toThrow(
      '注册凭证无效',
    );
    await expect(
      users.registerWithSmsTicket(`${ticket}tampered`, ROOT_INVITE_CODE),
    ).rejects.toThrow('注册凭证无效');
  });

  it('keeps mini and sms tickets on separate endpoints', async () => {
    const { users, wechat } = await stage();
    wechat.logins.set('code-m', { openid: 'openid-m', unionid: null });
    wechat.phones.set('phone-m', PHONE_B);
    const mini = await users.loginOrRegisterWithPhone('code-m', 'phone-m');
    if (mini.status !== 'need_register') throw new Error('expected mini need_register');
    await expect(users.registerWithSmsTicket(mini.registerTicket, ROOT_INVITE_CODE)).rejects.toThrow(
      '注册凭证无效',
    );

    const smsTicket = await newPhoneTicket(users, PHONE_C);
    await expect(users.registerWithTicket(smsTicket, ROOT_INVITE_CODE)).rejects.toThrow(
      '注册凭证无效',
    );
    // mini 凭证在它自己的接口上仍然可用。
    await expect(users.registerWithTicket(mini.registerTicket, ROOT_INVITE_CODE)).resolves.toBeTruthy();
  });

  it('treats a replayed or concurrent registration as a login', async () => {
    const { db, users } = await stage();
    const ticket = await newPhoneTicket(users, PHONE_A);
    const first = await users.registerWithSmsTicket(ticket, ROOT_INVITE_CODE);
    const replay = await users.registerWithSmsTicket(ticket, ROOT_INVITE_CODE);
    expect(replay.user.id).toBe(first.user.id);
    expect(db.user.count()).toBe(2);
  });

  it('refuses a mini registration whose phone is already the H5 login key', async () => {
    const { users, wechat } = await stage();
    const ticket = await newPhoneTicket(users, PHONE_A);
    await users.registerWithSmsTicket(ticket, ROOT_INVITE_CODE);

    wechat.logins.set('code-x', { openid: 'openid-x', unionid: null });
    wechat.phones.set('phone-x', PHONE_A);
    const mini = await users.loginOrRegisterWithPhone('code-x', 'phone-x');
    expect(mini.status).toBe('need_register');
    if (mini.status !== 'need_register') return;
    await expect(users.registerWithTicket(mini.registerTicket, ROOT_INVITE_CODE)).rejects.toThrow(
      '该手机号已注册，请直接登录',
    );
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
    const smsUser = await users.registerWithSmsTicket(ticket, ROOT_INVITE_CODE);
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
    await expect(users.loginWithSmsCode('+8613800138000', CODE, '张三')).rejects.toThrow(
      '请填写正确的 11 位手机号',
    );
  });
});
