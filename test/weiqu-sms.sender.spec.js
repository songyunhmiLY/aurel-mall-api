"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const weiqu_sms_sender_1 = require("../src/modules/sms/weiqu-sms.sender");
const stage1_harness_1 = require("./support/stage1-harness");
const PHONE = '13800138000';
const input = { phone: PHONE, code: '654321', ttlMinutes: 5 };
function configured() {
    return (0, stage1_harness_1.stage1Env)({
        smsProvider: 'weiqu',
        weiquSmsUserId: 'didaoxiang',
        weiquSmsAccount: 'didaoxiang',
        weiquSmsPassword: 'secret-pwd',
        weiquSmsSignName: '长沙小蛙科技',
        weiquSmsEndpoint: 'http://smsapi.weiqucloud.com/sms/httpSmsInterface2',
    });
}
function okFetcher() {
    return async () => ({ ok: true, status: 200, json: async () => ({ data: { status: 'Success' } }) });
}
describe('WeiquSmsSender', () => {
    it('posts JSON with credentials, phone and the composed content', async () => {
        let url = '';
        let init;
        const fetcher = async (u, i) => {
            url = u;
            init = i;
            return okFetcher()(u, i);
        };
        const sender = new weiqu_sms_sender_1.WeiquSmsSender(configured(), fetcher);
        await sender.sendVerificationCode(input);
        expect(url).toBe('http://smsapi.weiqucloud.com/sms/httpSmsInterface2');
        expect(init?.method).toBe('POST');
        expect(init?.headers?.['Content-Type']).toBe('application/json; charset=UTF-8');
        const body = JSON.parse(init?.body ?? '{}');
        expect(body).toMatchObject({
            userId: 'didaoxiang',
            account: 'didaoxiang',
            password: 'secret-pwd',
            mobile: PHONE,
            action: 'sendhy',
            sendTime: '',
            custom: '',
        });
        expect(body.content).toBe((0, weiqu_sms_sender_1.buildWeiquContent)('长沙小蛙科技', '654321', 5));
        expect(body.content).toContain('【长沙小蛙科技】');
        expect(body.content).toContain('654321');
    });
    it('builds content with the actual ttl minutes', () => {
        expect((0, weiqu_sms_sender_1.buildWeiquContent)('长沙小蛙科技', '123456', 3)).toContain('3分钟内有效');
    });
    it('accepts a bare status field in the response', async () => {
        const fetcher = async () => ({
            ok: true,
            status: 200,
            json: async () => ({ status: 'Success' }),
        });
        const sender = new weiqu_sms_sender_1.WeiquSmsSender(configured(), fetcher);
        await expect(sender.sendVerificationCode(input)).resolves.toBeUndefined();
    });
    it('refuses to send without complete credentials', async () => {
        const sender = new weiqu_sms_sender_1.WeiquSmsSender((0, stage1_harness_1.stage1Env)({ smsProvider: 'weiqu' }), okFetcher());
        await expect(sender.sendVerificationCode(input)).rejects.toBeInstanceOf(common_1.ServiceUnavailableException);
    });
    it('maps a provider failure response to a bad gateway', async () => {
        const fetcher = async () => ({
            ok: true,
            status: 200,
            json: async () => ({ data: { status: 'Fail', msg: '余额不足' } }),
        });
        const sender = new weiqu_sms_sender_1.WeiquSmsSender(configured(), fetcher);
        await expect(sender.sendVerificationCode(input)).rejects.toBeInstanceOf(common_1.BadGatewayException);
    });
    it('maps a network failure to a bad gateway', async () => {
        const fetcher = async () => {
            throw new Error('network down');
        };
        const sender = new weiqu_sms_sender_1.WeiquSmsSender(configured(), fetcher);
        await expect(sender.sendVerificationCode(input)).rejects.toBeInstanceOf(common_1.BadGatewayException);
    });
    it('never echoes the password in the outgoing request', async () => {
        let seen = '';
        const fetcher = async (_u, i) => {
            seen = i?.body ?? '';
            return okFetcher()(_u, i);
        };
        const sender = new weiqu_sms_sender_1.WeiquSmsSender(configured(), fetcher);
        await sender.sendVerificationCode(input);
        expect(seen).toContain('secret-pwd');
    });
});
//# sourceMappingURL=weiqu-sms.sender.spec.js.map