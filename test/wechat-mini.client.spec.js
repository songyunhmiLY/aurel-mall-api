"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const wechat_mini_client_1 = require("../src/modules/users/wechat-mini.client");
const stage1_harness_1 = require("./support/stage1-harness");
describe('wechat mini program client', () => {
    const fetchMock = jest.spyOn(global, 'fetch');
    afterEach(() => {
        fetchMock.mockReset();
    });
    it('exchanges a login code with the configured app id and secret', async () => {
        fetchMock.mockResolvedValue(json({ openid: 'openid-1', unionid: 'union-1' }));
        const client = new wechat_mini_client_1.WechatMiniClient((0, stage1_harness_1.stage1Env)());
        await expect(client.exchangeLoginCode('js-code')).resolves.toEqual({
            openid: 'openid-1',
            unionid: 'union-1',
        });
        const url = requestedUrl(0);
        expect(url.origin + url.pathname).toBe('https://api.weixin.qq.com/sns/jscode2session');
        expect(url.searchParams.get('appid')).toBe('wx-test-app');
        expect(url.searchParams.get('secret')).toBe('test-mini-secret');
        expect(url.searchParams.get('js_code')).toBe('js-code');
        expect(url.searchParams.get('grant_type')).toBe('authorization_code');
    });
    it('rejects an invalid code without echoing the app secret', async () => {
        fetchMock.mockResolvedValue(json({ errcode: 40029, errmsg: 'invalid code' }));
        const client = new wechat_mini_client_1.WechatMiniClient((0, stage1_harness_1.stage1Env)());
        try {
            await client.exchangeLoginCode('bad');
            throw new Error('expected wechat login to fail');
        }
        catch (error) {
            expect(error).toBeInstanceOf(common_1.UnauthorizedException);
            expect(error instanceof Error ? error.message : String(error)).not.toContain('test-mini-secret');
        }
    });
    it('does not call WeChat when the mini program is not configured', async () => {
        const client = new wechat_mini_client_1.WechatMiniClient((0, stage1_harness_1.stage1Env)({ wechatMiniAppId: null, wechatMiniAppSecret: null }));
        await expect(client.exchangeLoginCode('js-code')).rejects.toBeInstanceOf(common_1.ServiceUnavailableException);
        expect(fetchMock).not.toHaveBeenCalled();
    });
    it('exchanges a phone-number code and returns the pure phone number', async () => {
        fetchMock
            .mockResolvedValueOnce(json({ access_token: 'token-1', expires_in: 7200 }))
            .mockResolvedValueOnce(json({
            errcode: 0,
            phone_info: { purePhoneNumber: '13800138000', phoneNumber: '+8613800138000' },
        }));
        const client = new wechat_mini_client_1.WechatMiniClient((0, stage1_harness_1.stage1Env)());
        await expect(client.exchangePhoneCode('phone-code')).resolves.toBe('13800138000');
        const tokenUrl = requestedUrl(0);
        expect(tokenUrl.pathname).toBe('/cgi-bin/token');
        expect(tokenUrl.searchParams.get('appid')).toBe('wx-test-app');
        const phoneUrl = requestedUrl(1);
        expect(phoneUrl.pathname).toBe('/wxa/business/getuserphonenumber');
        expect(phoneUrl.searchParams.get('access_token')).toBe('token-1');
        const init = fetchMock.mock.calls[1]?.[1];
        expect(init?.body).toBe(JSON.stringify({ code: 'phone-code' }));
    });
    it('normalizes a country-code number when purePhoneNumber is absent', async () => {
        fetchMock
            .mockResolvedValueOnce(json({ access_token: 'token-1', expires_in: 7200 }))
            .mockResolvedValueOnce(json({ errcode: 0, phone_info: { phoneNumber: '+86 138-0013-8000' } }));
        const client = new wechat_mini_client_1.WechatMiniClient((0, stage1_harness_1.stage1Env)());
        await expect(client.exchangePhoneCode('phone-code')).resolves.toBe('13800138000');
    });
    it('rejects a number that is not a mainland mobile number', async () => {
        fetchMock
            .mockResolvedValueOnce(json({ access_token: 'token-1', expires_in: 7200 }))
            .mockResolvedValueOnce(json({ errcode: 0, phone_info: { purePhoneNumber: '12345' } }));
        const client = new wechat_mini_client_1.WechatMiniClient((0, stage1_harness_1.stage1Env)());
        await expect(client.exchangePhoneCode('phone-code')).rejects.toThrow('微信手机号获取失败');
    });
});
function json(body) {
    return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
    });
}
function requestedUrl(index) {
    const raw = fetchMockCallUrl(index);
    return new URL(raw);
}
function fetchMockCallUrl(index) {
    const call = global.fetch.mock.calls[index];
    const url = call?.[0];
    if (url instanceof URL) {
        return url.toString();
    }
    if (typeof url === 'string') {
        return url;
    }
    throw new Error('missing fetch url');
}
//# sourceMappingURL=wechat-mini.client.spec.js.map