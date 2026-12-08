"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const mini_program_token_guard_1 = require("../src/common/auth/mini-program-token.guard");
const api_response_1 = require("../src/common/http/api-response");
const identity_constants_1 = require("../src/modules/users/identity.constants");
const stage1_harness_1 = require("./support/stage1-harness");
function context(authorization) {
    const request = {
        header: (name) => (name === 'authorization' ? authorization : undefined),
    };
    return {
        request,
        execution: {
            switchToHttp: () => ({ getRequest: () => request }),
        },
    };
}
async function registerInvited(users, code, phoneCode, nickname, inviteCode = identity_constants_1.ROOT_INVITE_CODE) {
    const login = await users.loginOrRegisterWithPhone(code, phoneCode, nickname);
    if (login.status !== 'need_register') {
        throw new Error('expected need_register for a new openid');
    }
    return users.registerWithTicket(login.registerTicket, inviteCode);
}
describe('mini program login and preview auth', () => {
    it('keeps the later login providers reserved and does not use them as the mini-program key', () => {
        expect(identity_constants_1.RESERVED_LOGIN_PROVIDERS).toEqual(['wechat_oa', 'wechat_web', 'sms_phone']);
        expect(identity_constants_1.IDENTITY_PROVIDERS.wechatMini).toBe('wechat_mini');
        expect(identity_constants_1.RESERVED_LOGIN_PROVIDERS).not.toContain(identity_constants_1.IDENTITY_PROVIDERS.wechatMini);
    });
    it('logs in by openid after invited registration and does not merge on unionid', async () => {
        const { db, users, wechat, tokens } = (0, stage1_harness_1.buildStage1)();
        await users.onModuleInit();
        wechat.logins.set('code-a', { openid: 'openid-a', unionid: 'union-1' });
        wechat.logins.set('code-b', { openid: 'openid-b', unionid: 'union-1' });
        wechat.phones.set('phone-a', '13800138000');
        wechat.phones.set('phone-b', '13800138001');
        const first = await registerInvited(users, 'code-a', 'phone-a');
        const second = await registerInvited(users, 'code-b', 'phone-b');
        const again = await users.loginWithMiniProgram(' code-a ');
        expect(again.user.id).toBe(first.user.id);
        expect(again.user.member).toBe(false);
        expect(again.user.inviteCode).toBeNull();
        expect(again.tokenType).toBe('Bearer');
        await expect(tokens.verify(again.token)).resolves.toEqual({ sub: first.user.id });
        const wire = JSON.stringify((0, api_response_1.toJsonSafe)(again.user));
        expect(wire).toContain(`"id":"${first.user.id.toString()}"`);
        expect(second.user.id).not.toBe(first.user.id);
        expect(db.userIdentity.rows.filter((row) => row.unionId === 'union-1')).toHaveLength(2);
        expect(db.marketTreeNode.rows).toHaveLength(1);
        expect(db.userIdentity.rows.some((row) => row.provider === identity_constants_1.IDENTITY_PROVIDERS.smsPhone)).toBe(false);
        wechat.logins.set('code-x', { openid: 'openid-x', unionid: null });
        await expect(users.loginWithMiniProgram('code-x')).rejects.toThrow('账号尚未注册');
        expect(db.userIdentity.rows.filter((row) => row.identifier === 'openid-x')).toHaveLength(0);
    });
    it('rejects a disabled user and does not issue a token', async () => {
        const { db, users, wechat, tokens, adminUsers } = (0, stage1_harness_1.buildStage1)();
        await users.onModuleInit();
        wechat.logins.set('code-a', { openid: 'openid-a', unionid: null });
        wechat.phones.set('phone-a', '13800138000');
        const created = await registerInvited(users, 'code-a', 'phone-a');
        const guard = new mini_program_token_guard_1.MiniProgramTokenGuard(tokens, db);
        const allowed = context(`Bearer ${created.token}`);
        await expect(guard.canActivate(allowed.execution)).resolves.toBe(true);
        await adminUsers.disable(created.user.id);
        await expect(users.loginWithMiniProgram('code-a')).rejects.toThrow('账号已停用');
        expect(db.user.rows).toHaveLength(2);
        await expect(guard.canActivate(context(`Bearer ${created.token}`).execution)).rejects.toBeInstanceOf(common_1.UnauthorizedException);
        await adminUsers.enable(created.user.id);
        const restored = await users.loginWithMiniProgram('code-a');
        expect(restored.user.id).toBe(created.user.id);
        expect(restored.user.status).toBe('active');
    });
    it('ignores preview login unless ALLOW_PREVIEW_AUTH is on', async () => {
        const env = (0, stage1_harness_1.stage1Env)();
        const { db, users, wechat } = (0, stage1_harness_1.buildStage1)(env);
        await expect(users.loginPreview('alice')).rejects.toBeInstanceOf(common_1.ForbiddenException);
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
        expect(db.userIdentity.rows.every((row) => row.provider === identity_constants_1.IDENTITY_PROVIDERS.preview)).toBe(true);
    });
    it('binds a wechat phone onto the current user without merging accounts', async () => {
        const { db, users, wechat } = (0, stage1_harness_1.buildStage1)();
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
        expect(db.userIdentity.rows.some((row) => row.provider === identity_constants_1.IDENTITY_PROVIDERS.smsPhone)).toBe(false);
    });
    it('bootstraps only the root member, with both tree roots and the root invite code', async () => {
        const { db, users, wechat } = (0, stage1_harness_1.buildStage1)();
        await users.onModuleInit();
        await users.onModuleInit();
        const roots = db.user.rows.filter((row) => row.inviteCode === identity_constants_1.ROOT_INVITE_CODE);
        expect(roots).toHaveLength(1);
        const root = roots[0];
        if (!root) {
            throw new Error('missing root');
        }
        expect(root.nickname).toBe(identity_constants_1.ROOT_NICKNAME);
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
        expect(db.user.rows.filter((row) => row.inviteCode === identity_constants_1.ROOT_INVITE_CODE)).toHaveLength(1);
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
        const { db, users, wechat } = (0, stage1_harness_1.buildStage1)();
        await users.onModuleInit();
        const root = db.user.rows.find((row) => row.inviteCode === identity_constants_1.ROOT_INVITE_CODE);
        if (!root) {
            throw new Error('missing root');
        }
        wechat.logins.set('code-a', { openid: 'openid-a', unionid: null });
        wechat.phones.set('phone-a', '13800000001');
        const firstLogin = await users.loginOrRegisterWithPhone('code-a', 'phone-a', '张三');
        expect(firstLogin.status).toBe('need_register');
        if (firstLogin.status !== 'need_register') {
            throw new Error('expected need_register');
        }
        expect(firstLogin.phoneMasked).toBe('138****0001');
        expect(firstLogin.nickname).toBe('张三');
        expect(db.user.rows.filter((row) => row.phone === '13800000001')).toHaveLength(0);
        expect(db.userIdentity.rows.filter((row) => row.identifier === 'openid-a')).toHaveLength(0);
        const first = await users.registerWithTicket(firstLogin.registerTicket, identity_constants_1.ROOT_INVITE_CODE);
        expect(first.user.phone).toBe('13800000001');
        expect(first.user.nickname).toBe('张三');
        expect(db.user.rows.find((row) => row.id === first.user.id)?.phone).toBe('13800000001');
        const invite = db.inviteTreeNode.rows.find((row) => row.userId === first.user.id);
        expect(invite?.parentUserId).toBe(root.id);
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
        const replay = await users.registerWithTicket(firstLogin.registerTicket, identity_constants_1.ROOT_INVITE_CODE);
        expect(replay.user.id).toBe(first.user.id);
        expect(db.user.rows.filter((row) => row.id === first.user.id)).toHaveLength(1);
    });
    it('keeps the default nickname from stage one and adopts the quick-fill nickname on later login', async () => {
        const { users, wechat } = (0, stage1_harness_1.buildStage1)();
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
        const { db, users, wechat } = (0, stage1_harness_1.buildStage1)();
        await users.onModuleInit();
        wechat.logins.set('code-a', { openid: 'openid-a', unionid: null });
        wechat.phones.set('phone-a', '13800000001');
        const login = await users.loginOrRegisterWithPhone('code-a', 'phone-a', '张三');
        if (login.status !== 'need_register') {
            throw new Error('expected need_register');
        }
        await expect(users.registerWithTicket(login.registerTicket, '999999')).rejects.toThrow('邀请码不正确');
        await expect(users.registerWithTicket(login.registerTicket, '12345')).rejects.toThrow('请填写 6 位数字邀请码完成注册');
        expect(db.user.rows.filter((row) => row.phone === '13800000001')).toHaveLength(0);
        expect(db.userIdentity.rows).toHaveLength(1);
        const session = await users.registerWithTicket(login.registerTicket, identity_constants_1.ROOT_INVITE_CODE);
        expect(db.user.rows.find((row) => row.id === session.user.id)?.phone).toBe('13800000001');
    });
    it('rejects invalid, tampered or malformed register tickets', async () => {
        const { users, wechat } = (0, stage1_harness_1.buildStage1)();
        await users.onModuleInit();
        wechat.logins.set('code-a', { openid: 'openid-a', unionid: null });
        wechat.phones.set('phone-a', '13800000001');
        const login = await users.loginOrRegisterWithPhone('code-a', 'phone-a', '张三');
        if (login.status !== 'need_register') {
            throw new Error('expected need_register');
        }
        const ticket = login.registerTicket;
        await expect(users.registerWithTicket('short', identity_constants_1.ROOT_INVITE_CODE)).rejects.toThrow('注册凭证无效');
        const tampered = ticket.endsWith('A') ? `${ticket.slice(0, -1)}B` : `${ticket.slice(0, -1)}A`;
        await expect(users.registerWithTicket(tampered, identity_constants_1.ROOT_INVITE_CODE)).rejects.toThrow('注册凭证无效');
        await expect(users.registerWithTicket(`${ticket}.extra`, identity_constants_1.ROOT_INVITE_CODE)).rejects.toThrow('注册凭证无效');
    });
    it('requires a valid phone code and rejects unknown login codes', async () => {
        const { users, wechat } = (0, stage1_harness_1.buildStage1)();
        await users.onModuleInit();
        wechat.logins.set('code-a', { openid: 'openid-a', unionid: null });
        await expect(users.loginOrRegisterWithPhone('code-a', 'missing-phone')).rejects.toThrow('微信手机号获取失败');
        await expect(users.loginOrRegisterWithPhone('unknown', 'phone-x')).rejects.toThrow('微信登录失败');
        await expect(users.loginOrRegisterWithPhone('', '')).rejects.toThrow('登录码不正确');
    });
});
//# sourceMappingURL=mini-program-auth.spec.js.map