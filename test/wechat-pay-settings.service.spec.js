"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const wechat_pay_settings_service_1 = require("../src/modules/payments/wechat-pay-settings.service");
const wechat_pay_constants_1 = require("../src/modules/payments/wechat-pay.constants");
const test_merchant_certificate_1 = require("./support/test-merchant-certificate");
const API_V3_KEY = '0123456789abcdef0123456789abcdef';
function memorySettings() {
    const rows = new Map();
    const api = {
        adminSetting: {
            findMany: async ({ where }) => [...rows.values()].filter((row) => where.settingKey.in.includes(row.settingKey)),
            upsert: async ({ where, create, update, }) => {
                const existing = rows.get(where.settingKey);
                if (!existing) {
                    rows.set(where.settingKey, create);
                    return create;
                }
                const next = { ...existing, ...update };
                rows.set(where.settingKey, next);
                return next;
            },
            deleteMany: async ({ where }) => {
                let count = 0;
                for (const key of where.settingKey.in) {
                    if (rows.delete(key)) {
                        count += 1;
                    }
                }
                return { count };
            },
        },
        async $transaction(fn) {
            return fn(api);
        },
        rows,
    };
    return api;
}
describe('wechat pay settings', () => {
    const certificate = (0, test_merchant_certificate_1.generateMerchantCertificate)();
    const now = new Date('2026-11-13T02:00:00.000Z');
    const clock = { now: async () => now, instant: (ms) => new Date(ms) };
    it('masks secrets and stays unconfigured until merchant, certificate, and key are all valid', async () => {
        const db = memorySettings();
        const service = new wechat_pay_settings_service_1.WechatPaySettingsService(db, clock);
        const partial = await service.update({ merchantId: '1900000109' }, 3n);
        expect(partial.configured).toBe(false);
        expect(partial.merchantId).toBe('1900000109');
        expect(partial.certificateConfigured).toBe(false);
        expect(partial.apiV3KeyMasked).toBeNull();
        await expect(service.update({ apiCertificate: 'not-a-certificate' }, 3n)).rejects.toBeInstanceOf(common_1.BadRequestException);
        expect(db.rows.has(wechat_pay_constants_1.WECHAT_PAY_API_CERTIFICATE_KEY)).toBe(false);
        const saved = await service.update({ apiCertificate: certificate.bundle, apiV3Key: API_V3_KEY }, 3n);
        expect(saved.configured).toBe(true);
        expect(saved.certificateConfigured).toBe(true);
        expect(saved.apiV3KeyMasked).toBe(`${'*'.repeat(28)}cdef`);
        const body = JSON.stringify(saved);
        expect(body).not.toContain(API_V3_KEY);
        expect(body).not.toContain('PRIVATE KEY');
        expect(body).not.toContain('BEGIN CERTIFICATE');
        expect(db.rows.get(wechat_pay_constants_1.WECHAT_PAY_API_V3_KEY_KEY)?.settingValue).toBe(API_V3_KEY);
        expect(db.rows.get(wechat_pay_constants_1.WECHAT_PAY_MCH_ID_KEY)?.updatedByAdminId).toBe(3n);
        const credentials = await service.readCredentials();
        expect(credentials?.merchantId).toBe('1900000109');
        expect(credentials?.serialNumber).toMatch(/^[0-9A-F]+$/);
        const cleared = await service.clear();
        expect(cleared.configured).toBe(false);
        expect(cleared.merchantId).toBeNull();
        expect(await service.readCredentials()).toBeNull();
    });
});
//# sourceMappingURL=wechat-pay-settings.service.spec.js.map