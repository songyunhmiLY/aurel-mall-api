"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const rxjs_1 = require("rxjs");
const response_interceptor_1 = require("../src/common/http/response.interceptor");
const raw_http_body_1 = require("../src/common/http/raw-http-body");
describe('ResponseInterceptor', () => {
    it('wraps a normal payload', async () => {
        const interceptor = new response_interceptor_1.ResponseInterceptor();
        const result = await (0, rxjs_1.lastValueFrom)(interceptor.intercept({}, { handle: () => (0, rxjs_1.of)({ ok: true }) }));
        expect(result).toEqual({ code: 0, message: 'ok', data: { ok: true } });
    });
    it('returns a raw HTTP body without the api envelope', async () => {
        const status = jest.fn();
        const interceptor = new response_interceptor_1.ResponseInterceptor();
        const result = await (0, rxjs_1.lastValueFrom)(interceptor.intercept({ switchToHttp: () => ({ getResponse: () => ({ status }) }) }, { handle: () => (0, rxjs_1.of)(new raw_http_body_1.RawHttpBody(200, { code: 'SUCCESS', message: '成功' })) }));
        expect(status).toHaveBeenCalledWith(200);
        expect(result).toEqual({ code: 'SUCCESS', message: '成功' });
    });
});
//# sourceMappingURL=raw-response.interceptor.spec.js.map