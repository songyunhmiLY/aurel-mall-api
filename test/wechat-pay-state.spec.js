"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const wechat_pay_state_1 = require("../src/modules/payments/wechat-pay-state");
describe('wechat payment state', () => {
    it('moves a pending payment to success or failed', () => {
        expect((0, wechat_pay_state_1.nextPaymentStatus)('pending', 'SUCCESS')).toBe('success');
        expect((0, wechat_pay_state_1.nextPaymentStatus)('pending', 'PAYERROR')).toBe('failed');
        expect((0, wechat_pay_state_1.nextPaymentStatus)('pending', 'CLOSED')).toBe('failed');
        expect((0, wechat_pay_state_1.nextPaymentStatus)('pending', 'REVOKED')).toBe('failed');
        expect((0, wechat_pay_state_1.nextPaymentStatus)('pending', 'NOTPAY')).toBe('pending');
        expect((0, wechat_pay_state_1.nextPaymentStatus)('pending', 'USERPAYING')).toBe('pending');
        expect((0, wechat_pay_state_1.nextPaymentStatus)('pending', 'REFUND')).toBe('pending');
    });
    it('keeps success terminal and lets a later SUCCESS recover a failed payment', () => {
        expect((0, wechat_pay_state_1.nextPaymentStatus)('success', 'PAYERROR')).toBe('success');
        expect((0, wechat_pay_state_1.nextPaymentStatus)('success', 'CLOSED')).toBe('success');
        expect((0, wechat_pay_state_1.nextPaymentStatus)('failed', 'SUCCESS')).toBe('success');
        expect((0, wechat_pay_state_1.nextPaymentStatus)('failed', 'CLOSED')).toBe('failed');
    });
});
//# sourceMappingURL=wechat-pay-state.spec.js.map